import { randomUUID } from "node:crypto";

// Receipt Register: company-wide trace of posted receipts, TPL-CR print data,
// Form 2307 verification, void requests (decided in Approvals), and dishonor
// requests. Reversal execution lives in the Approvals silo.

export function check(ok, message, status = 409) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const flag = (v) => Number(v?.data?.[0] ?? v) === 1;
const parse = (x) => (typeof x === "string" ? JSON.parse(x) : x);
const prefix = "ar_collection_";
const ids = (field, values) => ({ [field]: { _in: values } });
const REGISTER_STATUSES = ["Posted", "Void Pending", "Voided", "Dishonored"];
const RECEIPT_FIELDS =
  "id,cr_no,draft_id,customer_id,pouch_id,collector_id,business_date,method_id,cash_cents,cwt_cents,credit_cents,excess_cents,disposition,shortage_cents,shortage_treatment,shortage_reason,penalty_cents,je_id,je_no,absorb_je_id,absorb_je_no,status,posted_at,withholding_certificate,atc,cert_status,void_reason,void_requested_by,void_requested_at,void_decided_by,void_decided_at";

export async function execute(request, actor, path, method, query, body) {
  const read = async (table, fields, filter = {}, options = {}) => {
    const params = new URLSearchParams({ fields, filter: JSON.stringify(filter), limit: "-1", ...options });
    const rows = await request("items/" + table + "?" + params);
    check(Array.isArray(rows), "Directus lookup unavailable.", 503);
    return rows;
  };
  const single = async (...args) => {
    const rows = await read(...args);
    return rows.length === 1 ? rows[0] : null;
  };
  const write = (resource, changes, verb = "POST") => request(resource, changes, verb);
  const patchOne = (table, id, changes) => write(`items/${table}/${id}`, changes, "PATCH");

  const user = await single(
    "user",
    "user_id,role,isAdmin,is_deleted,is_blocked,separation_date,company_id,user_fname,user_lname",
    { user_id: actor },
  );
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila" }).format(new Date());
  check(
    user && !flag(user.is_deleted) && !flag(user.is_blocked) &&
      (!user.separation_date || String(user.separation_date).slice(0, 10) > date),
    "Inactive session.",
    401,
  );
  const admin = user.role === "ADMIN" || flag(user.isAdmin);
  const base = "/fm/collection-and-receivables";
  const system = await single("subsystems", "id", { slug: "fm", status: "active" });
  check(system, "Subsystem unavailable.", 403);
  const modules = await read("modules", "id,parent_module_id,base_path", {
    subsystem_id: system.id,
    status: "active",
    ...ids("base_path", [base, base + "/receipt-register"]),
  });
  const parent = modules.find((m) => m.base_path === base);
  const leaf = modules.find(
    (m) => m.base_path === base + "/receipt-register" && m.parent_module_id === parent?.id,
  );
  check(
    parent && leaf &&
      (admin ||
        (await single("user_access_modules", "module_id", {
          module_id: leaf.id,
          user_id: actor,
        }))),
    "Receipt Register access required.",
    403,
  );
  const settings = await single(prefix + "settings", "pilot_company,enabled", { id: "pilot" });
  const company = settings?.pilot_company;
  check(
    company && (Number(user.company_id) === company || (admin && !user.company_id)),
    "Company unavailable.",
    403,
  );
  const context = {
    actor,
    company,
    date,
    collector: [user.user_fname, user.user_lname].filter(Boolean).join(" "),
    enabled: flag(settings.enabled),
  };
  if (path === "context") return context;
  check(context.enabled, "Pilot disabled.", 503);
  const now = new Date().toISOString();

  async function mapsFor(receipts) {
    const customerIds = [...new Set(receipts.map((r) => r.customer_id).filter(Boolean))];
    const userIds = [
      ...new Set(
        receipts.flatMap((r) => [r.collector_id, r.void_requested_by, r.void_decided_by]).filter(Boolean),
      ),
    ];
    const [customers, users, methods, handoffs, approvals] = await Promise.all([
      customerIds.length
        ? read("customer", "id,customer_name,customer_code,customer_tin", ids("id", customerIds))
        : [],
      userIds.length
        ? read("user", "user_id,user_fname,user_lname", ids("user_id", userIds))
        : [],
      read("payment_methods", "method_id,method_name", {}),
      receipts.length
        ? read(prefix + "handoffs", "*", ids("receipt_id", receipts.map((r) => r.id)))
        : [],
      receipts.length
        ? read(prefix + "approvals", "id,kind,status,receipt_id", ids("receipt_id", receipts.map((r) => r.id)))
        : [],
    ]);
    return {
      customers: new Map(customers.map((c) => [c.id, c])),
      users: new Map(
        users.map((u) => [u.user_id, [u.user_fname, u.user_lname].filter(Boolean).join(" ") || String(u.user_id)]),
      ),
      methods: new Map(methods.map((m) => [m.method_id, m.method_name])),
      handoffs: new Map(handoffs.map((h) => [h.receipt_id, h])),
      approvals: approvals,
    };
  }

  function summarize(r, maps) {
    const methodName = r.method_id ? maps.methods.get(r.method_id) || null : null;
    const handoff = maps.handoffs.get(r.id) || null;
    const isCheck =
      handoff?.instrument === "dated_check" ||
      handoff?.instrument === "postdated_check" ||
      Boolean(methodName && methodName.toLowerCase().includes("check"));
    const checkType =
      handoff?.instrument === "postdated_check"
        ? "Post-dated check"
        : handoff?.instrument === "dated_check"
          ? "Dated check"
          : "";
    const pendingKinds = maps.approvals
      .filter((a) => a.receipt_id === r.id && a.status === "Pending")
      .map((a) => a.kind);
    return {
      crNo: r.cr_no,
      draftId: r.draft_id,
      date: r.business_date,
      customerId: r.customer_id,
      customerName: maps.customers.get(r.customer_id)?.customer_name || null,
      customerCode: maps.customers.get(r.customer_id)?.customer_code || null,
      mode: methodName,
      modeGroup: isCheck ? "Check" : methodName,
      checkType,
      reference: handoff?.reference_no || "",
      bank: handoff?.drawee_bank || "",
      checkDate: handoff?.check_date || null,
      cashCents: Number(r.cash_cents) || 0,
      cwtCents: Number(r.cwt_cents) || 0,
      creditCents: Number(r.credit_cents) || 0,
      excessCents: Number(r.excess_cents) || 0,
      disposition: r.disposition || null,
      shortageCents: Number(r.shortage_cents) || 0,
      shortageTreatment: r.shortage_treatment || null,
      shortageReason: r.shortage_reason || null,
      penaltyCents: Number(r.penalty_cents) || 0,
      collectorId: r.collector_id,
      collectorName: maps.users.get(r.collector_id) || String(r.collector_id),
      pouchId: r.pouch_id && typeof r.pouch_id === "object" ? r.pouch_id.id : r.pouch_id,
      status: r.status,
      certStatus: r.cert_status || null,
      withholdingCertificate: r.withholding_certificate || null,
      atc: r.atc || null,
      jeNo: r.je_no || null,
      absorbJeNo: r.absorb_je_no || null,
      postedAt: r.posted_at || null,
      voidReason: r.void_reason || null,
      voidRequestedByName: r.void_requested_by ? maps.users.get(r.void_requested_by) || null : null,
      voidRequestedAt: r.void_requested_at || null,
      voidDecidedByName: r.void_decided_by ? maps.users.get(r.void_decided_by) || null : null,
      voidDecidedAt: r.void_decided_at || null,
      pendingKinds,
      handoff: handoff
        ? {
            kind: handoff.kind,
            instrument: handoff.instrument,
            status: handoff.status,
            amountCents: Number(handoff.amount_cents) || 0,
            referenceNo: handoff.reference_no || null,
            checkDate: handoff.check_date || null,
          }
        : null,
    };
  }

  async function addHistory(receipt, action, snapshot) {
    await write("items/" + prefix + "receipt_history", {
      id: randomUUID(),
      receipt_id: receipt.id,
      cr_no: receipt.cr_no,
      actor_id: actor,
      action,
      created_at: now,
      snapshot: JSON.stringify(snapshot),
    });
  }

  const [resource, id] = path.split("/");

  if (resource === "receipts" && method === "GET" && !id) {
    const rows = await read(prefix + "receipts", RECEIPT_FIELDS, {
      status: { _in: REGISTER_STATUSES },
    }, { sort: "-business_date" });
    const maps = await mapsFor(rows);
    let list = rows.map((r) => ({ raw: r, view: summarize(r, maps) }));
    const q = (query.q || "").toLowerCase();
    const filters = {
      status: query.status || "",
      customerId: query.customerId ? Number(query.customerId) : null,
      collectorId: query.collectorId ? Number(query.collectorId) : null,
      mode: query.mode || "",
      checkType: query.checkType || "",
      from: query.from || "",
      to: query.to || "",
    };
    list = list.filter(({ view }) => {
      if (filters.status && view.status !== filters.status) return false;
      if (filters.customerId && view.customerId !== filters.customerId) return false;
      if (filters.collectorId && view.collectorId !== filters.collectorId) return false;
      if (filters.mode && view.modeGroup !== filters.mode) return false;
      if (filters.checkType && view.checkType !== filters.checkType) return false;
      if (filters.from && String(view.date) < filters.from) return false;
      if (filters.to && String(view.date) > filters.to) return false;
      if (
        q &&
        !`${view.crNo} ${view.draftId} ${view.reference} ${view.bank} ${view.customerName || ""} ${view.customerCode || ""}`
          .toLowerCase()
          .includes(q)
      )
        return false;
      return true;
    });
    list.sort((a, b) => String(b.view.crNo).localeCompare(String(a.view.crNo)));
    return list.map((x) => x.view);
  }

  if (resource === "receipts" && method === "GET" && id) {
    check(/^CR-\d{4}-\d{5}$/.test(id), "Invalid CR reference.", 422);
    const receipt = await single(prefix + "receipts", RECEIPT_FIELDS, { cr_no: { _eq: id } });
    check(receipt && REGISTER_STATUSES.includes(receipt.status), "Receipt not found in register.", 404);
    const maps = await mapsFor([receipt]);
    const view = summarize(receipt, maps);
    const allocationsRaw = await read(
      prefix + "receipt_allocations",
      "kind,source_id,amount_cents,penalty_cents,principal_cents,cwt_cents,position",
      { receipt_id: { _eq: receipt.id } },
      { sort: "position" },
    );
    const invIds = allocationsRaw.filter((a) => a.kind === "invoice").map((a) => a.source_id);
    const debitIds = allocationsRaw.filter((a) => a.kind === "debit").map((a) => a.source_id);
    const memoIds = allocationsRaw.filter((a) => a.kind === "memo").map((a) => a.source_id);
    const returnIds = allocationsRaw.filter((a) => a.kind === "return").map((a) => a.source_id);
    const [invoices, debitMemos, creditMemos, returns] = await Promise.all([
      invIds.length
        ? read("sales_invoice", "invoice_id,invoice_no,invoice_date", ids("invoice_id", invIds))
        : [],
      debitIds.length
        ? read("customers_memo", "id,memo_number", ids("id", debitIds))
        : [],
      memoIds.length
        ? read("customers_memo", "id,memo_number", ids("id", memoIds))
        : [],
      returnIds.length
        ? read("sales_return", "return_id,return_number", ids("return_id", returnIds))
        : [],
    ]);
    const labelFor = (a) => {
      if (a.kind === "invoice") {
        const inv = invoices.find((x) => x.invoice_id === a.source_id);
        return { label: inv?.invoice_no || String(a.source_id), date: inv?.invoice_date ? String(inv.invoice_date).slice(0, 10) : null };
      }
      if (a.kind === "debit" || a.kind === "memo") {
        const coll = a.kind === "debit" ? debitMemos : creditMemos;
        return { label: coll.find((x) => x.id === a.source_id)?.memo_number || String(a.source_id), date: null };
      }
      if (a.kind === "return")
        return { label: returns.find((x) => x.return_id === a.source_id)?.return_number || String(a.source_id), date: null };
      return { label: String(a.source_id), date: null };
    };
    const allocations = allocationsRaw.map((a) => ({
      kind: a.kind,
      sourceId: a.source_id,
      ...labelFor(a),
      amountCents: Number(a.amount_cents) || 0,
      penaltyCents: Number(a.penalty_cents) || 0,
      principalCents: Number(a.principal_cents) || 0,
      cwtCents: Number(a.cwt_cents) || 0,
    }));
    // Journals: posting JE(s) plus any reversal JE recorded on approvals.
    const approvalRows = await read(prefix + "approvals", "*", { receipt_id: { _eq: receipt.id } }, { sort: "requested_at" });
    const jeIds = [
      ...new Set(
        [
          receipt.je_id,
          receipt.absorb_je_id,
          ...approvalRows.map((a) => a.je_id),
          ...approvalRows.map((a) => a.absorb_je_id),
        ].filter(Boolean),
      ),
    ];
    const journals = [];
    if (jeIds.length) {
      const headers = await read(
        "adjusting_entries",
        "id,je_no,description,status,transaction_date",
        ids("id", jeIds),
      );
      const details = await read(
        "adjusting_entry_details",
        "aje_id,coa_id,debit,credit,line_description",
        ids("aje_id", jeIds),
      );
      const coaIds = [...new Set(details.map((d) => d.coa_id).filter(Boolean))];
      const accounts = coaIds.length
        ? await read("chart_of_accounts", "coa_id,gl_code,account_title", ids("coa_id", coaIds))
        : [];
      const accMap = new Map(accounts.map((a) => [a.coa_id, a]));
      for (const h of headers) {
        journals.push({
          jeNo: h.je_no,
          description: h.description || "",
          status: h.status,
          date: h.transaction_date ? String(h.transaction_date).slice(0, 10) : null,
          lines: details
            .filter((d) => d.aje_id === h.id)
            .map((d) => ({
              coaId: d.coa_id,
              glCode: accMap.get(d.coa_id)?.gl_code || null,
              title: accMap.get(d.coa_id)?.account_title || null,
              debit: Number(d.debit) || 0,
              credit: Number(d.credit) || 0,
              description: d.line_description || "",
            })),
        });
      }
    }
    const [receiptHistory, draftHistory] = await Promise.all([
      read(prefix + "receipt_history", "actor_id,action,created_at,snapshot", {
        receipt_id: { _eq: receipt.id },
      }, { sort: "created_at" }),
      receipt.draft_id
        ? read(prefix + "draft_history", "actor_id,action,created_at,snapshot", {
            draft_id: { _eq: receipt.draft_id },
          }, { sort: "created_at" })
        : [],
    ]);
    const histUsers = [
      ...new Set([...receiptHistory, ...draftHistory].map((h) => h.actor_id).filter(Boolean)),
    ];
    const histNames = histUsers.length
      ? await read("user", "user_id,user_fname,user_lname", ids("user_id", histUsers))
      : [];
    const histMap = new Map(
      histNames.map((u) => [u.user_id, [u.user_fname, u.user_lname].filter(Boolean).join(" ") || String(u.user_id)]),
    );
    const history = [
      ...draftHistory.map((h) => ({
        actorName: histMap.get(h.actor_id) || String(h.actor_id),
        action: h.action,
        at: h.created_at,
        snapshot: parse(h.snapshot),
      })),
      ...receiptHistory.map((h) => ({
        actorName: histMap.get(h.actor_id) || String(h.actor_id),
        action: h.action,
        at: h.created_at,
        snapshot: parse(h.snapshot),
      })),
    ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
    const customer = maps.customers.get(receipt.customer_id) || null;
    return {
      receipt: view,
      customer: customer
        ? { name: customer.customer_name, code: customer.customer_code, tin: customer.customer_tin || null }
        : null,
      allocations,
      journals,
      approvals: approvalRows.map((a) => ({
        id: a.id,
        kind: a.kind,
        status: a.status,
        reason: a.reason || "",
        jeNo: a.je_no || null,
        requestedAt: a.requested_at,
        decidedAt: a.decided_at || null,
      })),
      history,
    };
  }

  if (method === "POST" && ["verify-2307", "request-void", "dishonor"].includes(path)) {
    const crNo = body?.crNo;
    check(typeof crNo === "string" && /^CR-\d{4}-\d{5}$/.test(crNo), "Invalid CR reference.", 422);
    const receipt = await single(prefix + "receipts", RECEIPT_FIELDS, { cr_no: { _eq: crNo } });
    check(receipt, "Receipt unavailable.", 404);
    const nowIso = now;

    if (path === "verify-2307") {
      check(receipt.status === "Posted", "Only a Posted receipt can be marked 2307 verified.");
      check((Number(receipt.cwt_cents) || 0) > 0, "Receipt has no CWT evidence to verify.");
      check(receipt.cert_status === "Received", "Form 2307 evidence is not in Received state.");
      await patchOne(prefix + "receipts", receipt.id, { cert_status: "Verified" });
      try {
        await addHistory(receipt, "2307_VERIFIED", { certificate: receipt.withholding_certificate, atc: receipt.atc });
      } catch (e) {
        await patchOne(prefix + "receipts", receipt.id, { cert_status: "Received" }).catch(() => {});
        throw e;
      }
      return { crNo, certStatus: "Verified" };
    }

    const reason = (body.reason || "").trim();
    check(reason.length > 0, "A reason is required.");
    const pending = await read(prefix + "approvals", "id,kind", {
      receipt_id: { _eq: receipt.id },
      status: { _eq: "Pending" },
    });
    check(pending.length === 0, "A decision request is already pending for this receipt.");

    if (path === "request-void") {
      check(receipt.status === "Posted", "Only a Posted receipt can be void-requested.");
      const undo = [];
      let approvalRow = null;
      try {
        approvalRow = await write("items/" + prefix + "approvals", {
          id: randomUUID(),
          kind: "void",
          receipt_id: receipt.id,
          cr_no: receipt.cr_no,
          customer_id: receipt.customer_id,
          amount_cents: (Number(receipt.cash_cents) || 0) + (Number(receipt.cwt_cents) || 0),
          reason,
          status: "Pending",
          requested_by: actor,
          requested_at: nowIso,
          idempotency_key: `void:${receipt.id}:${randomUUID().slice(0, 8)}`,
        });
        undo.push(async () => {
          const del = await request(`items/${prefix}approvals/${approvalRow.id}`, undefined, "DELETE").catch(() => {});
          return del;
        });
        await patchOne(prefix + "receipts", receipt.id, {
          status: "Void Pending",
          void_reason: reason,
          void_requested_by: actor,
          void_requested_at: nowIso,
          void_decided_by: null,
          void_decided_at: null,
        });
        undo.push(async () =>
          patchOne(prefix + "receipts", receipt.id, { status: "Posted", void_reason: null, void_requested_by: null, void_requested_at: null }),
        );
        await addHistory(receipt, "VOID_REQUESTED", { approvalId: approvalRow.id, reason });
      } catch (e) {
        for (const fn of undo.slice().reverse()) await fn().catch(() => {});
        if (e instanceof Error && "status" in e) throw e;
        check(false, "Void request failed and was rolled back.");
      }
      return { id: approvalRow.id, crNo, kind: "void", status: "Pending" };
    }

    // dishonor request (API-level; no register button per decision record)
    check(receipt.status === "Posted", "Only a Posted receipt can be dishonored.");
    const maps = await mapsFor([receipt]);
    const view = summarize(receipt, maps);
    check(
      view.handoff?.instrument === "dated_check" ||
        view.handoff?.instrument === "postdated_check" ||
        Boolean(view.mode && view.mode.toLowerCase().includes("check")),
      "Only check receipts can be dishonored.",
    );
    const approvalRow = await write("items/" + prefix + "approvals", {
      id: randomUUID(),
      kind: "dishonor",
      receipt_id: receipt.id,
      cr_no: receipt.cr_no,
      customer_id: receipt.customer_id,
      amount_cents: (Number(receipt.cash_cents) || 0) + (Number(receipt.cwt_cents) || 0),
      reason,
      status: "Pending",
      requested_by: actor,
      requested_at: nowIso,
      idempotency_key: `dishonor:${receipt.id}:${randomUUID().slice(0, 8)}`,
    }).catch((e) => {
      check(false, e instanceof Error ? e.message : "Dishonor request failed.");
    });
    await addHistory(receipt, "DISHONOR_REQUESTED", { approvalId: approvalRow.id, reason });
    return { id: approvalRow.id, crNo, kind: "dishonor", status: "Pending" };
  }

  check(false, "Unknown request.", 404);
}
