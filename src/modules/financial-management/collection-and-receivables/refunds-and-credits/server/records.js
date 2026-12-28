import { randomUUID, createHash } from "node:crypto";

// Refunds & Credits: customer credit balances (approved memos, returns and
// retained overpayments materialized as memos at posting), refund requests
// that reserve credit immediately (Dr Advances / Cr Refunds Payable), and
// income requests that stay unposted until approved in Approvals.

export function check(ok, message, status = 409) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const flag = (v) => Number(v?.data?.[0] ?? v) === 1;
const cents = (v) => {
  const n = Number(v) * 100;
  return v != null && Number.isSafeInteger(Math.round(n)) && Math.abs(Math.round(n) - n) < 0.00001
    ? Math.round(n)
    : null;
};
const parse = (x) => (typeof x === "string" ? JSON.parse(x) : x);
const prefix = "ar_collection_";
const ids = (field, values) => ({ [field]: { _in: values } });
const pesos = (c) => `${Math.trunc(c / 100)}.${String(Math.abs(c % 100)).padStart(2, "0")}`;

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
  const deleteOne = (table, id) => write(`items/${table}/${id}`, undefined, "DELETE");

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
    ...ids("base_path", [base, base + "/refunds-and-credits"]),
  });
  const parent = modules.find((m) => m.base_path === base);
  const leaf = modules.find(
    (m) => m.base_path === base + "/refunds-and-credits" && m.parent_module_id === parent?.id,
  );
  check(
    parent && leaf &&
      (admin ||
        (await single("user_access_modules", "module_id", {
          module_id: leaf.id,
          user_id: actor,
        }))),
    "Refunds & Credits access required.",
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

  // --- customer/invoice helpers copied from short-payments (silo rule) ---
  async function customers(customerId) {
    const policies = await read(
      prefix + "customer_policies",
      "customer_id,full_payment,credit_hold,atc,excess_policy,pilot_sources",
      {
        company_id: company,
        active: true,
        ...(customerId ? { customer_id: customerId } : {}),
      },
    );
    if (!policies.length) return [];
    const rows = await read(
      "customer",
      "id,customer_name,customer_code,customer_tin",
      ids("id", policies.map((p) => p.customer_id)),
    );
    return rows.map((c) => {
      const matches = policies.filter((p) => p.customer_id === c.id);
      check(matches.length === 1, "Ambiguous customer policy.");
      const p = matches[0];
      return {
        id: c.id,
        name: c.customer_name,
        code: c.customer_code,
        tin: c.customer_tin,
        fullPayment: flag(p.full_payment),
        creditHold: flag(p.credit_hold),
        atc: p.atc,
        excessPolicy: p.excess_policy,
        sources: parse(p.pilot_sources),
      };
    });
  }
  async function customer(id) {
    const [row] = await customers(id);
    check(row, "Select an eligible customer.", 422);
    return row;
  }
  async function memos(c, type) {
    if (!c.sources.memos?.length) return [];
    const rows = await read(
      "customers_memo",
      "id,memo_number,amount,applied_amount",
      {
        customer_id: c.id,
        type,
        status: "APPROVED",
        deleted_at: { _null: true },
        ...ids("id", c.sources.memos),
      },
    );
    return rows.flatMap((row) => {
      const total = cents(row.amount),
        used = cents(row.applied_amount || 0);
      return total !== null && used !== null && total > used
        ? [{ id: row.id, label: row.memo_number, kind: type === 1 ? "memo" : "debit", available: total - used }]
        : [];
    });
  }
  async function open(c, draftId) {
    const result = await memos(c, 2);
    const invoices = c.sources.invoices;
    if (!invoices?.length) return result;
    const filter = ids("invoice_id", invoices);
    const [rows, reserved, links, details, penalties, ...deductions] = await Promise.all([
      read(
        "sales_invoice",
        "invoice_id,invoice_no,gross_amount,discount_amount,vat_amount,net_amount,payment_status,transaction_status,isPosted,invoice_date",
        { ...filter, customer_code: c.code },
        { sort: "invoice_date" },
      ),
      read(prefix + "invoice_reservations", "draft_id,invoice_id", filter),
      read("collection_invoices", "invoice_id,collection_id,amount", filter),
      read("collection_details", "invoice_id,collection_id,amount", filter),
      read(prefix + "invoice_penalties", "invoice_id,assessed_cents,paid_cents", filter),
      read("sales_invoice_payments", "invoice_id,paid_amount", filter),
      read("sales_invoice_sales_return", "invoice_no,amount", ids("invoice_no", invoices)),
      read("customer_memo_invoices", "invoice_id,amount", filter),
    ]);
    const blocked = new Set(reserved.filter((r) => r.draft_id !== draftId).map((r) => r.invoice_id));
    const claims = [...links, ...details];
    if (claims.length) {
      const pouches = await read(
        "collection",
        "id,docNo,isPosted,isCancelled",
        ids("id", [...new Set(claims.map((x) => x.collection_id))]),
      );
      for (const line of claims) {
        const p = pouches.find((x) => x.id === line.collection_id);
        if (
          !p ||
          (!flag(p.isPosted) &&
            (/^(CP|PP)-/i.test(p.docNo) || (!flag(p.isCancelled) && Number(line.amount) > 0)))
        )
          blocked.add(line.invoice_id);
      }
    }
    const penaltyOpenByInvoice = new Map();
    for (const row of penalties) {
      const openAmt = Math.max(0, (Number(row.assessed_cents) || 0) - (Number(row.paid_cents) || 0));
      penaltyOpenByInvoice.set(row.invoice_id, (penaltyOpenByInvoice.get(row.invoice_id) || 0) + openAmt);
    }
    for (const row of rows) {
      const id = row.invoice_id,
        gross = cents(row.gross_amount),
        discount = cents(row.discount_amount || 0);
      const used = deductions
        .flat()
        .filter((x) => (x.invoice_id ?? x.invoice_no) === id)
        .map((x) => cents(x.paid_amount ?? x.amount));
      const heldByOther = reserved.some((r) => r.invoice_id === id && r.draft_id !== draftId);
      const legacyClaimed = claims.some((x) => x.invoice_id === id) && blocked.has(id);
      if (
        legacyClaimed ||
        !flag(row.isPosted) ||
        row.transaction_status !== "Posted" ||
        !["unpaid", "partial", "partially paid"].includes(String(row.payment_status).toLowerCase()) ||
        gross === null ||
        discount === null ||
        used.includes(null)
      )
        continue;
      const available = gross - discount - used.reduce((a, b) => a + b, 0);
      const penaltyOpen = penaltyOpenByInvoice.get(id) || 0;
      if ((available > 0 || penaltyOpen > 0) && !legacyClaimed)
        result.push({
          id,
          kind: "invoice",
          label: row.invoice_no,
          available: Math.max(0, available),
          penaltyOpen,
          gross,
          discount,
          date: row.invoice_date,
          held: heldByOther,
        });
    }
    return result;
  }

  async function periodClosed() {
    const monthStart = date.slice(0, 7) + "-01";
    const rows = await read("cgl_periods", "month_start,closed_at", {
      month_start: { _eq: monthStart },
    });
    return rows.some((r) => r.closed_at);
  }

  async function creditSources(c) {
    const sources = [];
    // Approved credit memos in the pilot source list (includes retained
    // overpayments materialized by Collection Posting as CM-<CR>).
    if (c.sources.memos?.length) {
      const rows = await read(
        "customers_memo",
        "id,memo_number,amount,applied_amount,created_at",
        {
          customer_id: c.id,
          type: 1,
          status: "APPROVED",
          deleted_at: { _null: true },
          ...ids("id", c.sources.memos),
        },
      );
      for (const row of rows) {
        const total = cents(row.amount) || 0;
        const applied = cents(row.applied_amount || 0) || 0;
        sources.push({
          kind: "memo",
          sourceId: row.id,
          label: row.memo_number,
          totalCents: total,
          appliedCents: applied,
          availableCents: Math.max(0, total - applied),
          createdAt: row.created_at ? String(row.created_at).slice(0, 10) : null,
        });
      }
    }
    if (c.sources.returns?.length) {
      const rows = await read(
        "sales_return",
        "return_id,return_number,total_amount,isPosted,isReceived,return_date",
        {
          customer_code: c.code,
          status: "Approved",
          deleted_at: { _null: true },
          ...ids("return_id", c.sources.returns),
        },
      );
      const links = await read(
        "sales_invoice_sales_return",
        "return_no,amount",
        ids("return_no", c.sources.returns),
      );
      for (const row of rows) {
        if (!flag(row.isPosted) || !flag(row.isReceived)) continue;
        const total = cents(row.total_amount) || 0;
        const used = links
          .filter((x) => x.return_no === row.return_id)
          .reduce((s, x) => s + (cents(x.amount) || 0), 0);
        sources.push({
          kind: "return",
          sourceId: row.return_id,
          label: row.return_number,
          totalCents: total,
          appliedCents: used,
          availableCents: Math.max(0, total - used),
          createdAt: row.return_date ? String(row.return_date).slice(0, 10) : null,
        });
      }
    }
    return sources;
  }

  async function creditsList() {
    const all = await customers();
    const out = [];
    for (const c of all) {
      const sources = await creditSources(c);
      const available = sources.reduce((s, x) => s + x.availableCents, 0);
      const openItems = await open(c, undefined);
      const openAR = openItems
        .filter((x) => x.kind === "invoice")
        .reduce((s, x) => s + (x.available || 0) + (x.penaltyOpen || 0), 0);
      const movements = [];
      for (const s of sources) {
        if (s.createdAt) movements.push({ at: s.createdAt, kind: "issued", label: `${s.label} issued`, amountCents: s.totalCents });
      }
      const receipts = await read(prefix + "receipts", "id,cr_no,business_date", {
        customer_id: { _eq: c.id },
      });
      if (receipts.length) {
        const allocs = await read(
          prefix + "receipt_allocations",
          "receipt_id,kind,source_id,amount_cents",
          ids("receipt_id", receipts.map((r) => r.id)),
        );
        for (const a of allocs) {
          if (a.kind !== "memo" && a.kind !== "return") continue;
          const rec = receipts.find((r) => r.id === a.receipt_id);
          movements.push({
            at: rec?.business_date ? String(rec.business_date).slice(0, 10) : null,
            kind: "applied",
            label: `${rec?.cr_no || ""} applied`,
            amountCents: Number(a.amount_cents) || 0,
          });
        }
      }
      const requests = await read(
        prefix + "credit_requests",
        "kind,status,amount_cents,requested_at,decided_at,cr_no",
        { customer_id: { _eq: c.id } },
      );
      for (const rq of requests) {
        movements.push({
          at: rq.requested_at ? String(rq.requested_at).slice(0, 10) : null,
          kind: rq.kind === "refund" ? "refund-requested" : "income-requested",
          label: `${rq.cr_no || rq.kind} requested`,
          amountCents: Number(rq.amount_cents) || 0,
        });
        if (rq.decided_at)
          movements.push({
            at: String(rq.decided_at).slice(0, 10),
            kind: rq.status,
            label: `${rq.cr_no || rq.kind} ${rq.status}`,
            amountCents: Number(rq.amount_cents) || 0,
          });
      }
      movements.sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
      const lastMovementAt = movements.length ? movements[movements.length - 1].at : null;
      const ageDays = lastMovementAt
        ? Math.max(0, Math.floor((Date.parse(date) - Date.parse(lastMovementAt)) / 86400000) || 0)
        : 0;
      out.push({
        customerId: c.id,
        customerName: c.name,
        customerCode: c.code,
        policy: c.excessPolicy || null,
        availableCents: available,
        openArCents: openAR,
        sources,
        movements,
        lastMovementAt,
        ageDays,
        highlight: ageDays > 60,
      });
    }
    out.sort((a, b) => b.availableCents - a.availableCents);
    return out;
  }

  async function requestsList() {
    const rows = await read(prefix + "credit_requests", "*", {}, { sort: "-requested_at" });
    if (!rows.length) return [];
    const customerIds = [...new Set(rows.map((r) => r.customer_id).filter(Boolean))];
    const userIds = [...new Set(rows.flatMap((r) => [r.requested_by, r.decided_by]).filter(Boolean))];
    const memoIds = rows.filter((r) => r.source_kind === "memo" && r.source_id).map((r) => r.source_id);
    const returnIds = rows.filter((r) => r.source_kind === "return" && r.source_id).map((r) => r.source_id);
    const [custs, users, memos, returns] = await Promise.all([
      customerIds.length ? read("customer", "id,customer_name,customer_code", ids("id", customerIds)) : [],
      userIds.length ? read("user", "user_id,user_fname,user_lname", ids("user_id", userIds)) : [],
      memoIds.length ? read("customers_memo", "id,memo_number", ids("id", memoIds)) : [],
      returnIds.length ? read("sales_return", "return_id,return_number", ids("return_id", returnIds)) : [],
    ]);
    const cMap = new Map(custs.map((c) => [c.id, c]));
    const uMap = new Map(users.map((u) => [u.user_id, [u.user_fname, u.user_lname].filter(Boolean).join(" ") || String(u.user_id)]));
    const mMap = new Map(memos.map((m) => [m.id, m.memo_number]));
    const rMap = new Map(returns.map((r) => [r.return_id, r.return_number]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      customerId: r.customer_id,
      customerName: cMap.get(r.customer_id)?.customer_name || null,
      customerCode: cMap.get(r.customer_id)?.customer_code || null,
      amountCents: Number(r.amount_cents) || 0,
      sourceKind: r.source_kind,
      sourceLabel:
        r.source_kind === "memo"
          ? mMap.get(r.source_id) || String(r.source_id)
          : r.source_kind === "return"
            ? rMap.get(r.source_id) || String(r.source_id)
            : r.cr_no || "Excess receipt",
      crNo: r.cr_no || null,
      reason: r.reason || "",
      status: r.status,
      requestedByName: uMap.get(r.requested_by) || String(r.requested_by),
      requestedAt: r.requested_at,
      decidedByName: r.decided_by ? uMap.get(r.decided_by) || String(r.decided_by) : null,
      decidedAt: r.decided_at || null,
      payoutMethod: r.payout_method || null,
      payoutReference: r.payout_reference || null,
      reserveJeNo: r.reserve_je_no || null,
      releaseJeNo: r.release_je_no || null,
    }));
  }

  if (path === "credits" && method === "GET") return creditsList();
  if (path === "requests" && method === "GET") return requestsList();

  if (path === "create-request" && method === "POST") {
    const customerId = Number(body?.customerId);
    const kind = body?.kind;
    const sourceKind = body?.sourceKind;
    const sourceId = Number(body?.sourceId);
    const amountCents = Number(body?.amountCents);
    const reason = (body?.reason || "").trim();
    check(["refund", "income"].includes(kind), "Invalid request kind.", 422);
    check(["memo", "return"].includes(sourceKind), "Invalid credit source.", 422);
    check(reason.length > 0, "A reason is required.");
    const c = await customer(customerId);
    const sources = await creditSources(c);
    const source = sources.find((s) => s.kind === sourceKind && s.sourceId === sourceId);
    check(source, "Credit source is not eligible for this customer.");
    check(Number.isSafeInteger(amountCents) && amountCents > 0, "Enter an amount greater than zero.");
    check(
      amountCents <= source.availableCents,
      `Only ${pesos(source.availableCents)} unapplied credit is available from ${source.label}.`,
    );

    const accounts = await single(
      prefix + "posting_settings",
      "advances_coa_id,refunds_payable_coa_id",
      { id: "pilot" },
    );
    if (kind === "refund") {
      check((await periodClosed()) === false, `Posting period ${date.slice(0, 7)} is closed.`);
      check(
        accounts && Number.isInteger(accounts.advances_coa_id) && Number.isInteger(accounts.refunds_payable_coa_id),
        "Collection Posting GL account mapping is incomplete.",
      );
      const found = await read(
        "chart_of_accounts",
        "coa_id",
        ids("coa_id", [accounts.advances_coa_id, accounts.refunds_payable_coa_id]),
      );
      check(found.length === 2, "A mapped GL account no longer exists.");
    }

    const undo = [];
    let step = "create request";
    let reqRow = null;
    try {
      const idemKey =
        kind === "refund"
          ? `refund:${sourceKind}:${sourceId}:${amountCents}:${source.availableCents}`
          : `income:${sourceKind}:${sourceId}:${amountCents}:${source.availableCents}:${randomUUID().slice(0, 8)}`;
      reqRow = await write("items/" + prefix + "credit_requests", {
        id: randomUUID(),
        kind,
        customer_id: c.id,
        amount_cents: amountCents,
        source_kind: sourceKind,
        source_id: sourceId,
        receipt_id: null,
        cr_no: null,
        reason,
        status: "Pending",
        requested_by: actor,
        requested_at: now,
        idempotency_key: idemKey,
      });
      const reqId = reqRow.id;
      undo.push(async () => deleteOne(prefix + "credit_requests", reqId));

      if (kind === "refund") {
        step = "reserve refund journal";
        const hash = createHash("sha256").update(JSON.stringify({ reqId, amountCents })).digest("hex");
        const header = await write("items/adjusting_entries", {
          je_no: null,
          transaction_date: date,
          description: `Refund request ${reqId} – credit balance reserved for refund`,
          reference: reqId,
          status: "Posted",
          entry_origin: "MANUAL",
          entry_kind: "ADJUSTMENT",
          source_module: "Refunds & Credits",
          source_transaction_ref: reqId,
          source_transaction_date: date,
          creator: actor,
          prepared_by: actor,
          posted_by: actor,
          date_posted: now,
          version: 0,
          creation_request_key: `RC-RESERVE:${reqId}`,
          creation_request_hash: hash,
        });
        const jeId = header.id;
        check(jeId, "Reservation journal could not be created.");
        const jeNo = `AJE-${String(jeId).padStart(5, "0")}`;
        const detailIds = [];
        try {
          await patchOne("adjusting_entries", jeId, { je_no: jeNo });
          for (const line of [
            { coa_id: accounts.advances_coa_id, debit: pesos(amountCents), credit: "0.00", line_description: "Refund reserved" },
            { coa_id: accounts.refunds_payable_coa_id, debit: "0.00", credit: pesos(amountCents), line_description: c.name },
          ]) {
            const det = await write("items/adjusting_entry_details", { aje_id: jeId, department_id: null, ...line });
            detailIds.push(det.id);
          }
        } catch (e) {
          for (const did of detailIds) await deleteOne("adjusting_entry_details", did).catch(() => {});
          await deleteOne("adjusting_entries", jeId).catch(() => {});
          throw e;
        }
        undo.push(async () => {
          for (const did of detailIds) await deleteOne("adjusting_entry_details", did);
          await deleteOne("adjusting_entries", jeId);
        });
        await patchOne(prefix + "credit_requests", reqId, { reserve_je_id: jeId, reserve_je_no: jeNo });

        step = "reserve credit source";
        if (sourceKind === "memo") {
          const rows = await read("customers_memo", "applied_amount", { id: { _eq: sourceId } });
          const before = cents(rows[0].applied_amount || 0) || 0;
          await patchOne("customers_memo", sourceId, { applied_amount: (before + amountCents) / 100 });
          undo.push(async () => patchOne("customers_memo", sourceId, { applied_amount: before / 100 }));
        } else {
          let link = null;
          try {
            link = await write("items/sales_invoice_sales_return", {
              return_no: sourceId,
              invoice_no: null,
              amount: amountCents / 100,
              linked_by: actor,
            });
          } catch {
            const openItems = await open(c, undefined);
            const firstInv = openItems.find((x) => x.kind === "invoice");
            const invRows = firstInv
              ? [{ invoice_id: firstInv.id }]
              : await read("sales_invoice", "invoice_id", { customer_code: { _eq: c.code } }, { sort: "invoice_date", limit: "1" });
            link = await write("items/sales_invoice_sales_return", {
              return_no: sourceId,
              invoice_no: invRows[0]?.invoice_id ?? null,
              amount: amountCents / 100,
              linked_by: actor,
            });
          }
          const linkId = link.id;
          undo.push(async () => deleteOne("sales_invoice_sales_return", linkId));
          await patchOne(prefix + "credit_requests", reqId, { reserved_link_id: linkId });
        }
      }

      step = "create approval request";
      const appr = await write("items/" + prefix + "approvals", {
        id: randomUUID(),
        kind,
        receipt_id: null,
        cr_no: null,
        customer_id: c.id,
        amount_cents: amountCents,
        reason,
        status: "Pending",
        requested_by: actor,
        requested_at: now,
        idempotency_key: `appr:${reqId}`,
        source_request_id: reqId,
      });
      const aid = appr.id;
      undo.push(async () => deleteOne(prefix + "approvals", aid));
    } catch (e) {
      const stepMsg = e instanceof Error ? e.message : "Request failed.";
      const errors = [];
      for (const fn of undo.slice().reverse()) {
        try {
          await fn();
        } catch (err) {
          errors.push(err instanceof Error ? err.message : "compensation failed");
        }
      }
      check(
        false,
        `Request failed during "${step}" and was rolled back. ${stepMsg}` +
          (errors.length ? ` Compensation incomplete: ${errors.join("; ")}` : ""),
      );
    }
    return { id: reqRow.id, kind, status: "Pending", amountCents };
  }

  check(false, "Unknown request.", 404);
}
