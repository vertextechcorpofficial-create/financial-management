import { randomUUID, createHash } from "node:crypto";
import { draftProblems, draftTotals, draftCheckType, isCheckPayment } from "./draft-rules.js";

// Collection Posting server logic. Mirrors the Collection Entries access
// pattern with its own leaf module. Posting is sequential writes with an
// idempotency ledger (ar_collection_receipts) and reverse compensation on
// failure — see ar-collections-implementation-plan.md decision record.

export function check(ok, message, status = 409) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const flag = (v) => Number(v?.data?.[0] ?? v) === 1;
const cents = (v) => {
  const n = Number(v) * 100;
  return v != null &&
    Number.isSafeInteger(Math.round(n)) &&
    Math.abs(Math.round(n) - n) < 0.00001
    ? Math.round(n)
    : null;
};
const parse = (x) => (typeof x === "string" ? JSON.parse(x) : x);
const prefix = "ar_collection_";
const ids = (field, values) => ({ [field]: { _in: values } });
const pesos = (c) => `${Math.trunc(c / 100)}.${String(Math.abs(c % 100)).padStart(2, "0")}`;

export async function execute(request, actor, path, method, query, body) {
  const read = async (table, fields, filter = {}, options = {}) => {
    const params = new URLSearchParams({
      fields,
      filter: JSON.stringify(filter),
      limit: "-1",
      ...options,
    });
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
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Manila",
  }).format(new Date());
  check(
    user &&
      !flag(user.is_deleted) &&
      !flag(user.is_blocked) &&
      (!user.separation_date ||
        String(user.separation_date).slice(0, 10) > date),
    "Inactive session.",
    401,
  );
  const admin = user.role === "ADMIN" || flag(user.isAdmin);
  const base = "/fm/collection-and-receivables";
  const system = await single("subsystems", "id", {
    slug: "fm",
    status: "active",
  });
  check(system, "Subsystem unavailable.", 403);
  const modules = await read("modules", "id,parent_module_id,base_path", {
    subsystem_id: system.id,
    status: "active",
    ...ids("base_path", [base, base + "/collection-posting"]),
  });
  const parent = modules.find((m) => m.base_path === base);
  const leaf = modules.find(
    (m) =>
      m.base_path === base + "/collection-posting" &&
      m.parent_module_id === parent?.id,
  );
  check(
    parent &&
      leaf &&
      (admin ||
        (await single("user_access_modules", "module_id", {
          module_id: leaf.id,
          user_id: actor,
        }))),
    "Collection Posting access required.",
    403,
  );
  const settings = await single(prefix + "settings", "pilot_company,enabled", {
    id: "pilot",
  });
  const company = settings?.pilot_company;
  check(
    company &&
      (Number(user.company_id) === company || (admin && !user.company_id)),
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

  // --- customer / source helpers copied from collection-entries (silo rule) ---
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
      ids(
        "id",
        policies.map((p) => p.customer_id),
      ),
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
        ? [
            {
              id: row.id,
              label: row.memo_number,
              kind: type === 1 ? "memo" : "debit",
              available: total - used,
            },
          ]
        : [];
    });
  }
  async function credits(c) {
    const result = await memos(c, 1);
    if (c.sources.returns?.length) {
      const rows = await read(
        "sales_return",
        "return_id,return_number,total_amount,isPosted,isReceived",
        {
          customer_code: c.code,
          status: "Approved",
          deleted_at: { _null: true },
          ...ids("return_id", c.sources.returns),
        },
      );
      const used = await read(
        "sales_invoice_sales_return",
        "return_no,amount",
        ids("return_no", c.sources.returns),
      );
      for (const row of rows) {
        const amounts = used
          .filter((x) => x.return_no === row.return_id)
          .map((x) => cents(x.amount));
        const total = cents(row.total_amount);
        if (
          !flag(row.isPosted) ||
          !flag(row.isReceived) ||
          total === null ||
          amounts.includes(null)
        )
          continue;
        const available = total - amounts.reduce((a, b) => a + b, 0);
        if (available > 0)
          result.push({
            id: row.return_id,
            label: row.return_number,
            kind: "return",
            available,
          });
      }
    }
    return result.map((item) => ({ ...item, customerId: c.id, customerCode: c.code }));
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
      read(
        "sales_invoice_sales_return",
        "invoice_no,amount",
        ids("invoice_no", invoices),
      ),
      read("customer_memo_invoices", "invoice_id,amount", filter),
    ]);
    const blocked = new Set(
      reserved.filter((r) => r.draft_id !== draftId).map((r) => r.invoice_id),
    );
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
            (/^(CP|PP)-/i.test(p.docNo) ||
              (!flag(p.isCancelled) && Number(line.amount) > 0)))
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
        !["unpaid", "partial", "partially paid"].includes(
          String(row.payment_status).toLowerCase(),
        ) ||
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
          vatIncluded: cents(row.vat_amount || 0) || 0,
          date: row.invoice_date,
          held: heldByOther,
          paymentStatus: row.payment_status,
        });
    }
    return result;
  }
  const methods = () =>
    read("payment_methods", "method_id,method_name,coa_id", { isActive: 1 });

  const DRAFT_FIELDS =
    "id,revision,status,pouch_id,customer_id,remarks,excess_cents,shortage_cents,disposition,treatment,reason," +
    "draft_items.kind,draft_items.source_id,draft_items.amount_cents,draft_items.position," +
    "draft_credits.kind,draft_credits.source_id,draft_credits.amount_cents," +
    "draft_payments.method_id,draft_payments.amount_cents,draft_payments.reference,draft_payments.bank,draft_payments.check_date," +
    "draft_withholdings.amount_cents,draft_withholdings.certificate,draft_withholdings.atc," +
    "invoice_reservations.id,invoice_reservations.invoice_id";

  async function draftObject(row) {
    const history = await single(prefix + "draft_history", "snapshot", {
      id: `${row.id}:${row.revision}`,
    });
    const snapshot = history ? parse(history.snapshot) : null;
    const items = (row.draft_items || [])
      .slice()
      .sort((a, b) => (a.position || 0) - (b.position || 0))
      .map((x) => ({ kind: x.kind, id: x.source_id, amount: Number(x.amount_cents) || 0 }));
    const creditsList = (row.draft_credits || []).map((x) => ({
      kind: x.kind,
      id: x.source_id,
      amount: Number(x.amount_cents) || 0,
    }));
    const pay = (row.draft_payments || [])[0] || {};
    const wh = (row.draft_withholdings || [])[0] || {};
    return {
      id: row.id,
      revision: row.revision,
      customerId: row.customer_id,
      remarks: row.remarks || "",
      items,
      credits: creditsList,
      payment: {
        methodId: pay.method_id ?? null,
        amount: Number(pay.amount_cents) || 0,
        reference: pay.reference || "",
        bank: pay.bank || "",
        checkDate: pay.check_date ? String(pay.check_date).slice(0, 10) : null,
      },
      withholding: {
        amount: Number(wh.amount_cents) || 0,
        certificate: wh.certificate || "",
      },
      excess:
        Number(row.excess_cents) > 0
          ? { amount: Number(row.excess_cents), disposition: row.disposition || null }
          : null,
      shortage:
        Number(row.shortage_cents) > 0
          ? {
              amount: Number(row.shortage_cents),
              reason: row.reason || null,
              treatment: row.treatment || "open",
              remarks: snapshot?.shortage?.remarks || "",
            }
          : null,
      shortageCr: snapshot?.shortageCr || null,
    };
  }

  async function periodClosed() {
    const monthStart = date.slice(0, 7) + "-01";
    const rows = await read("cgl_periods", "month_start,closed_at", {
      month_start: { _eq: monthStart },
    });
    return rows.some((r) => r.closed_at);
  }
  const closed = await periodClosed();
  const closedProblem = closed
    ? `Posting period ${date.slice(0, 7)} is closed.`
    : null;

  async function ownedDrafts(status) {
    return read(
      prefix + "drafts",
      DRAFT_FIELDS,
      {
        status,
        pouch_id: { company_id: company, collector_id: actor },
      },
      { sort: "-updated_at" },
    );
  }

  async function postingAccounts() {
    return single(
      prefix + "posting_settings",
      "ar_coa_id,cwt_coa_id,advances_coa_id,refunds_payable_coa_id,other_income_coa_id,shortage_absorbed_coa_id",
      { id: "pilot" },
    );
  }

  // ---------- queue ----------
  if (path === "queue" && method === "GET") {
    const rows = await ownedDrafts("Draft");
    const allMethods = await methods();
    const byCustomer = new Map();
    const queue = [];
    for (const row of rows) {
      const draft = await draftObject(row);
      let entry = byCustomer.get(row.customer_id);
      if (!entry) {
        entry = { customer: await customer(row.customer_id) };
        byCustomer.set(row.customer_id, entry);
      }
      if (!entry.open) entry.open = await open(entry.customer, draft.id).catch(() => []);
      if (!entry.credits) entry.credits = await credits(entry.customer).catch(() => []);
      const paymentMethod =
        allMethods.find((x) => x.method_id === draft.payment.methodId) || null;
      const problems = draftProblems(draft, {
        customer: entry.customer,
        openItems: entry.open,
        heldItems: new Set(
          entry.open.filter((x) => x.held).map((x) => `${x.kind}:${x.id}`),
        ),
        credits: entry.credits,
        paymentMethod,
      });
      if (closedProblem) problems.push(closedProblem);
      const t = draftTotals(draft);
      queue.push({
        id: row.id,
        revision: row.revision,
        customerId: entry.customer.id,
        customerName: entry.customer.name,
        customerCode: entry.customer.code,
        pouchId: row.pouch_id && typeof row.pouch_id === "object" ? row.pouch_id.id : row.pouch_id,
        date: (() => {
          const pouch = row.pouch_id && typeof row.pouch_id === "object" ? row.pouch_id.id : row.pouch_id;
          const tail = typeof pouch === "string" ? pouch.slice(-10) : "";
          return /^\d{4}-\d{2}-\d{2}$/.test(tail) ? tail : date;
        })(),
        mode: paymentMethod?.method_name || null,
        checkType: draftCheckType(draft, date),
        reference: draft.payment.reference || "",
        bank: draft.payment.bank || "",
        checkDate: draft.payment.checkDate || null,
        itemLabels: draft.items.map((x) => {
          const item = entry.open.find((o) => o.kind === x.kind && o.id === x.id);
          return item?.label || String(x.id);
        }),
        shortageReason: row.reason || null,
        amounts: {
          payment: draft.payment.amount,
          withholding: draft.withholding.amount,
          credits: t.credits,
          items: t.items,
          excess: t.excess,
          shortage: t.shortage,
        },
        problems,
        ready: problems.length === 0,
        remarks: row.remarks || "",
      });
    }
    return queue;
  }

  if (path.startsWith("drafts/") && path.endsWith("/history") && method === "GET") {
    const draftId = path.split("/")[1];
    check(/^CRD-\d{4}-\d{5}$/.test(draftId), "Invalid draft.", 422);
    const owned = await read(prefix + "drafts", "id", {
      id: { _eq: draftId },
      pouch_id: { company_id: company, collector_id: actor },
    });
    check(owned.length === 1, "Draft unavailable.", 404);
    const hist = await read(prefix + "draft_history", "actor_id,action,created_at,snapshot", {
      draft_id: { _eq: draftId },
    }, { sort: "created_at" });
    const uids = [...new Set(hist.map((h) => h.actor_id).filter(Boolean))];
    const users = uids.length
      ? await read("user", "user_id,user_fname,user_lname", ids("user_id", uids))
      : [];
    const uMap = new Map(
      users.map((u) => [u.user_id, [u.user_fname, u.user_lname].filter(Boolean).join(" ") || String(u.user_id)]),
    );
    return hist.map((h) => ({
      actorName: uMap.get(h.actor_id) || String(h.actor_id),
      action: h.action,
      at: h.created_at,
      snapshot: parse(h.snapshot),
    }));
  }

  if (path === "recent" && method === "GET") {
    const rows = await read(
      prefix + "receipts",
      "cr_no,draft_id,business_date,cash_cents,cwt_cents,credit_cents,posted_at,customer_id",
      { collector_id: { _eq: actor }, status: { _eq: "Posted" } },
      { sort: "-posted_at", limit: "8" },
    );
    const custIds = [...new Set(rows.map((r) => r.customer_id).filter(Boolean))];
    const custs = custIds.length
      ? await read("customer", "id,customer_name,customer_code", ids("id", custIds))
      : [];
    const cMap = new Map(custs.map((c) => [c.id, c]));
    return rows.map((r) => ({
      crNo: r.cr_no,
      draftId: r.draft_id,
      date: r.business_date,
      customerName: cMap.get(r.customer_id)?.customer_name || null,
      customerCode: cMap.get(r.customer_id)?.customer_code || null,
      totalCents:
        (Number(r.cash_cents) || 0) + (Number(r.cwt_cents) || 0) + (Number(r.credit_cents) || 0),
      postedAt: r.posted_at || null,
    }));
  }

  // ---------- post one draft ----------
  if (path === "post" && method === "POST") {
    const draftId = body?.draftId;
    check(typeof draftId === "string" && /^CRD-\d{4}-\d{5}$/.test(draftId), "Invalid draft.", 422);
    const rows = await read(prefix + "drafts", DRAFT_FIELDS, {
      id: { _eq: draftId },
      pouch_id: { company_id: company, collector_id: actor },
    });
    check(rows.length === 1, "Draft unavailable.", 404);
    const row = rows[0];
    const existingReceipts = await read(prefix + "receipts", "*", {
      draft_id: { _eq: draftId },
    });
    const existing = existingReceipts[0] || null;
    if (existing?.status === "Posted") {
      const existingHandoff = await single(
        prefix + "handoffs",
        "kind,instrument",
        { receipt_id: { _eq: existing.id } },
      );
      return {
        id: existing.id,
        crNo: existing.cr_no,
        draftId,
        status: "Posted",
        jeNo: existing.je_no,
        absorbJeNo: existing.absorb_je_no,
        handoffKind: existingHandoff?.kind || null,
        handoffInstrument: existingHandoff?.instrument || null,
        duplicate: true,
      };
    }
    check(row.status === "Draft", `Draft is ${row.status} and cannot be posted.`);
    if (body.revision != null)
      check(row.revision === body.revision, "Draft changed. Reload before posting.");
    check(
      !existing || existing.status === "Failed",
      "Posting is already in progress for this draft. Verify there are no partial effects before retrying.",
    );

    const draft = await draftObject(row);
    const c = await customer(draft.customerId);
    const allMethods = await methods();
    const paymentMethod =
      allMethods.find((x) => x.method_id === draft.payment.methodId) || null;
    const openItems = await open(c, draft.id);
    const creditOptions = await credits(c);
    const problems = draftProblems(draft, {
      customer: c,
      openItems,
      heldItems: new Set(openItems.filter((x) => x.held).map((x) => `${x.kind}:${x.id}`)),
      credits: creditOptions,
      paymentMethod,
    });
    if (closedProblem) problems.push(closedProblem);

    const totals = draftTotals(draft);
    const excessAmt = draft.excess?.amount || 0;
    const shortageAmt = draft.shortage?.amount || 0;
    const disposition = draft.excess?.disposition || null;
    const treatment = draft.shortage?.treatment || null;
    const accounts = await postingAccounts();

    // Allocations: penalty first per invoice; shortage cuts principal from the last item backwards.
    const openMap = new Map(openItems.map((x) => [`${x.kind}:${x.id}`, x]));
    const allocations = draft.items.map((x, position) => {
      const item = openMap.get(`${x.kind}:${x.id}`) || null;
      const penalty = x.kind === "invoice" ? Math.min(item?.penaltyOpen || 0, x.amount) : 0;
      return {
        kind: x.kind,
        id: x.id,
        label: item?.label || String(x.id),
        amount: x.amount,
        penalty,
        principal: x.amount - penalty,
        appliedPenalty: 0,
        appliedPrincipal: 0,
        position,
        openItem: item,
      };
    });
    for (const a of allocations) {
      a.appliedPenalty = a.penalty;
      a.appliedPrincipal = a.principal;
    }
    let cutLeft = shortageAmt;
    for (let i = allocations.length - 1; i >= 0 && cutLeft > 0; i--) {
      const a = allocations[i];
      const cut = Math.min(a.appliedPrincipal, cutLeft);
      a.appliedPrincipal -= cut;
      cutLeft -= cut;
    }
    if (cutLeft > 0) problems.push("Shortage is larger than the principal portions selected.");

    // JE balance sanity (pre-write): cash + CWT + credits = applied items + excess
    const appliedSum = allocations.reduce((s, a) => s + a.appliedPenalty + a.appliedPrincipal, 0);
    const cashAmt = draft.payment.amount || 0;
    const cwtAmt = draft.withholding.amount || 0;
    if (problems.length === 0 && cashAmt + cwtAmt + totals.credits !== appliedSum + excessAmt)
      problems.push("Receipt does not balance against the selected items.");
    // Prototype splitCwt: sequential fill of withholding across allocations'
    // applied principal, in draft order.
    let cwtLeft = cwtAmt;
    for (const a of allocations) {
      a.cwtCents = Math.min(cwtLeft, a.appliedPrincipal);
      cwtLeft -= a.cwtCents;
    }
    if (cwtLeft > 0) problems.push("CWT withheld exceeds the principal being settled.");

    // GL account mapping checks (pre-write)
    const acct = {
      ar: accounts?.ar_coa_id || null,
      cwt: accounts?.cwt_coa_id || null,
      advances: accounts?.advances_coa_id || null,
      refunds: accounts?.refunds_payable_coa_id || null,
      income: accounts?.other_income_coa_id || null,
      shortage: accounts?.shortage_absorbed_coa_id || null,
      payment: paymentMethod?.coa_id || null,
    };
    const needed = [];
    if (allocations.length) needed.push(acct.ar);
    if (cwtAmt > 0) needed.push(acct.cwt);
    if (totals.credits > 0) needed.push(acct.advances);
    if (excessAmt > 0 && disposition === "customer_credit") needed.push(acct.advances);
    if (excessAmt > 0 && disposition === "refund_request") needed.push(acct.refunds);
    if (excessAmt > 0 && disposition === "other_income") needed.push(acct.income);
    if (treatment === "absorb" && shortageAmt > 0) needed.push(acct.shortage);
    if (cashAmt > 0) needed.push(acct.payment);
    if (needed.includes(null) || needed.some((v) => !Number.isInteger(v)))
      problems.push("Collection Posting GL account mapping is incomplete. Configure ar_collection_posting_settings.");
    else {
      const found = await read(
        "chart_of_accounts",
        "coa_id",
        ids("coa_id", [...new Set(needed)]),
      );
      if (found.length !== new Set(needed).size)
        problems.push("A mapped GL account no longer exists. Check ar_collection_posting_settings.");
    }
    check(problems.length === 0, problems[0] || "Draft is not ready to post.");

    const totalPenalty = allocations.reduce((s, a) => s + a.appliedPenalty, 0);
    const now = new Date().toISOString();
    const undo = [];
    let step = "create receipt";
    let receipt = existing;
    let crNo = existing?.cr_no || null;
    try {
      if (!crNo) {
        const yr = date.slice(0, 4);
        const key = `CR-${yr}-`;
        const [latest] = await read(
          prefix + "receipts",
          "cr_no",
          { cr_no: { _starts_with: key } },
          { sort: "-cr_no", limit: "1" },
        );
        const seq = latest?.cr_no ? Number(latest.cr_no.slice(key.length)) + 1 : 1;
        check(seq <= 99999, "Receipt number range exhausted.");
        crNo = key + String(seq).padStart(5, "0");
      }
      const idemKey = `${draft.id}:${draft.revision}`;
      const receiptBody = {
        draft_id: draft.id,
        cr_no: crNo,
        customer_id: c.id,
        pouch_id: row.pouch_id && typeof row.pouch_id === "object" ? row.pouch_id.id : row.pouch_id,
        collector_id: actor,
        business_date: date,
        method_id: draft.payment.methodId ?? null,
        cash_cents: cashAmt,
        cwt_cents: cwtAmt,
        credit_cents: totals.credits,
        excess_cents: excessAmt,
        disposition,
        shortage_cents: shortageAmt,
        shortage_treatment: treatment,
        shortage_reason: draft.shortage?.reason || null,
        penalty_cents: totalPenalty,
        status: "Posting",
        idempotency_key: idemKey,
        withholding_certificate: draft.withholding?.certificate || null,
        atc: c.atc || null,
        cert_status: cwtAmt > 0 ? "Received" : null,
        failure_reason: null,
        created_by: actor,
        posted_at: null,
        je_id: null,
        je_no: null,
        absorb_je_id: null,
        absorb_je_no: null,
      };
      if (receipt) {
        await patchOne(prefix + "receipts", receipt.id, receiptBody);
      } else {
        receipt = await write("items/" + prefix + "receipts", { ...receiptBody, id: randomUUID() });
        check(receipt?.id, "Receipt could not be created.");
      }

      step = "record allocations";
      const allocRows = [];
      for (const a of allocations) {
        const created = await write("items/" + prefix + "receipt_allocations", {
          id: randomUUID(),
          receipt_id: receipt.id,
          kind: a.kind,
          source_id: a.id,
          amount_cents: a.amount,
          penalty_cents: a.appliedPenalty,
          principal_cents: a.appliedPrincipal,
          cwt_cents: a.cwtCents || 0,
          position: a.position,
        });
        allocRows.push(created.id);
      }
      for (const cr of draft.credits) {
        const created = await write("items/" + prefix + "receipt_allocations", {
          id: randomUUID(),
          receipt_id: receipt.id,
          kind: cr.kind,
          source_id: cr.id,
          amount_cents: cr.amount,
          penalty_cents: 0,
          principal_cents: 0,
          position: allocRows.length,
        });
        allocRows.push(created.id);
      }
      undo.push(async () => {
        for (const id of allocRows) await deleteOne(prefix + "receipt_allocations", id);
      });

      step = "settle penalties";
      const invoiceIds = allocations.filter((a) => a.kind === "invoice" && a.appliedPenalty > 0).map((a) => a.id);
      if (invoiceIds.length) {
        const penaltyRows = await read(
          prefix + "invoice_penalties",
          "id,invoice_id,assessed_cents,paid_cents,assessment_period",
          ids("invoice_id", invoiceIds),
          { sort: "assessment_period" },
        );
        for (const a of allocations) {
          if (a.kind !== "invoice" || a.appliedPenalty <= 0) continue;
          let left = a.appliedPenalty;
          for (const pr of penaltyRows.filter((x) => x.invoice_id === a.id)) {
            if (left <= 0) break;
            const openAmt = Math.max(0, Number(pr.assessed_cents) - Number(pr.paid_cents));
            const take = Math.min(openAmt, left);
            if (take <= 0) continue;
            const before = Number(pr.paid_cents);
            await patchOne(prefix + "invoice_penalties", pr.id, { paid_cents: before + take });
            const rowId = pr.id;
            undo.push(async () => patchOne(prefix + "invoice_penalties", rowId, { paid_cents: before }));
            left -= take;
          }
          check(left === 0, `Penalty balance for ${a.label} changed. Reload and retry.`);
        }
      }

      step = "record invoice payments";
      const firstInvoiceId = allocations.find((a) => a.kind === "invoice")?.id ?? null;
      for (const a of allocations) {
        if (a.kind !== "invoice") continue;
        const appliedTotal = a.appliedPenalty + a.appliedPrincipal;
        if (a.appliedPrincipal > 0) {
          const payRow = await write("items/sales_invoice_payments", {
            invoice_id: a.id,
            paid_amount: a.appliedPrincipal / 100,
            coa_id: acct.payment || acct.cwt || acct.ar,
            reference_no: crNo,
            order_id: "N/A",
            date_paid: now,
            date_encoded: now,
          });
          const payId = payRow.id;
          undo.push(async () => deleteOne("sales_invoice_payments", payId));
        }
        if (appliedTotal > 0 && a.openItem) {
          const before = a.openItem.paymentStatus;
          const remainingPrincipal = Math.max(0, (a.openItem.available || 0) - a.appliedPrincipal);
          const remainingPenalty = Math.max(0, (a.openItem.penaltyOpen || 0) - a.appliedPenalty);
          const next =
            remainingPrincipal === 0 && remainingPenalty === 0
              ? "Paid"
              : "Partially Paid";
          if (next !== before) {
            await patchOne("sales_invoice", a.id, { payment_status: next });
            undo.push(async () => patchOne("sales_invoice", a.id, { payment_status: before }));
          }
        }
      }

      step = "apply debit memos";
      for (const a of allocations) {
        if (a.kind !== "debit") continue;
        const applied = a.appliedPenalty + a.appliedPrincipal;
        if (applied <= 0) continue;
        const memoRows = await read("customers_memo", "id,applied_amount", { id: { _eq: a.id } });
        check(memoRows.length === 1, `Debit memo ${a.label} is unavailable.`);
        const before = cents(memoRows[0].applied_amount || 0);
        check(before !== null, `Debit memo ${a.label} has an invalid applied amount.`);
        await patchOne("customers_memo", a.id, { applied_amount: (before + applied) / 100 });
        undo.push(async () => patchOne("customers_memo", a.id, { applied_amount: before / 100 }));
      }

      step = "consume credits";
      for (const cr of draft.credits) {
        if (cr.kind === "memo") {
          const memoRows = await read("customers_memo", "id,applied_amount", { id: { _eq: cr.id } });
          check(memoRows.length === 1, `Credit ${cr.id} is unavailable.`);
          const before = cents(memoRows[0].applied_amount || 0);
          check(before !== null, `Credit ${cr.id} has an invalid applied amount.`);
          await patchOne("customers_memo", cr.id, { applied_amount: (before + cr.amount) / 100 });
          undo.push(async () => patchOne("customers_memo", cr.id, { applied_amount: before / 100 }));
        } else if (cr.kind === "return") {
          const link = await write("items/sales_invoice_sales_return", {
            return_no: cr.id,
            invoice_no: firstInvoiceId,
            amount: cr.amount / 100,
            linked_by: actor,
          });
          const linkId = link.id;
          undo.push(async () => deleteOne("sales_invoice_sales_return", linkId));
        }
      }

      async function createJe(lines, suffix, description) {
        const hash = createHash("sha256")
          .update(JSON.stringify({ reference: crNo, suffix, lines, date }))
          .digest("hex");
        const header = await write("items/adjusting_entries", {
          je_no: null,
          transaction_date: date,
          description,
          reference: crNo,
          status: "Posted",
          entry_origin: "MANUAL",
          entry_kind: "ADJUSTMENT",
          source_module: "Collection Posting",
          source_transaction_ref: crNo,
          source_transaction_date: date,
          creator: actor,
          prepared_by: actor,
          posted_by: actor,
          date_posted: now,
          version: 0,
          creation_request_key: `${crNo}:${suffix}`,
          creation_request_hash: hash,
        });
        const jeId = header.id;
        check(jeId, "Journal could not be created.");
        const jeNo = `AJE-${String(jeId).padStart(5, "0")}`;
        const detailIds = [];
        try {
          await patchOne("adjusting_entries", jeId, { je_no: jeNo });
          for (const line of lines) {
            const det = await write("items/adjusting_entry_details", {
              aje_id: jeId,
              coa_id: line.coa_id,
              debit: pesos(line.debit),
              credit: pesos(line.credit),
              department_id: null,
              line_description: line.description || null,
            });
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
        return { id: jeId, jeNo };
      }

      step = "create journal";
      const lines = [];
      if (cashAmt > 0) lines.push({ coa_id: acct.payment, debit: cashAmt, credit: 0, description: `${crNo} payment` });
      if (cwtAmt > 0) lines.push({ coa_id: acct.cwt, debit: cwtAmt, credit: 0, description: `${crNo} CWT` });
      if (totals.credits > 0) lines.push({ coa_id: acct.advances, debit: totals.credits, credit: 0, description: `${crNo} credit applied` });
      for (const a of allocations) {
        if (a.appliedPenalty > 0)
          lines.push({ coa_id: acct.ar, debit: 0, credit: a.appliedPenalty, description: `${a.label} penalty` });
        if (a.appliedPrincipal > 0)
          lines.push({ coa_id: acct.ar, debit: 0, credit: a.appliedPrincipal, description: a.label });
      }
      if (excessAmt > 0) {
        const coa =
          disposition === "refund_request" ? acct.refunds :
          disposition === "other_income" ? acct.income : acct.advances;
        lines.push({ coa_id: coa, debit: 0, credit: excessAmt, description: `${crNo} overpayment` });
      }
      const mainJe = await createJe(lines, "main", `Collection ${crNo} – ${c.name} (${paymentMethod?.method_name || "payment"})`);

      let absorbJe = null;
      if (treatment === "absorb" && shortageAmt > 0) {
        step = "create absorption journal";
        absorbJe = await createJe(
          [
            { coa_id: acct.shortage, debit: shortageAmt, credit: 0, description: `${crNo} absorbed shortage` },
            { coa_id: acct.ar, debit: 0, credit: shortageAmt, description: `${crNo} absorbed shortage` },
          ],
          "absorb",
          `Absorbed shortage ${crNo} – ${c.name}`,
        );
      }

      // Excess disposition materialization: retained customer credit becomes
      // a spendable approved credit memo; a refund-request excess becomes a
      // Pending Refunds & Credits request (its reservation is this posting
      // journal's Cr Refunds Payable) plus its Approvals decision row.
      step = "record excess disposition";
      if (excessAmt > 0 && disposition === "customer_credit") {
        const memo = await write("items/customers_memo", {
          customer_id: c.id,
          type: 1,
          status: "APPROVED",
          // Existing dummy FKs (see Short Payments fee precedent); the memo
          // path stays fail-closed if they are ever invalid.
          salesman_id: 67,
          supplier_id: 13,
          chart_of_account: acct.advances,
          reason: `Retained overpayment on ${crNo}`,
          memo_number: `CM-${crNo}`,
          amount: excessAmt / 100,
          applied_amount: 0,
          deleted_at: null,
        });
        const mid = memo.id;
        undo.push(async () => deleteOne("customers_memo", mid));
        // Make the retained credit spendable: pilot-source lists drive CE/RC
        // credit reads, so append the memo to the customer's source list.
        const policyRows = await read(prefix + "customer_policies", "id,pilot_sources", {
          company_id: company,
          customer_id: { _eq: c.id },
        });
        check(policyRows.length === 1, "Customer policy unavailable for retained credit.");
        const policyBefore = parse(policyRows[0].pilot_sources);
        if (!(policyBefore?.memos || []).includes(mid)) {
          const policyAfter = {
            ...policyBefore,
            memos: [...(policyBefore?.memos || []), mid],
          };
          await patchOne(prefix + "customer_policies", policyRows[0].id, { pilot_sources: policyAfter });
          undo.push(async () =>
            patchOne(prefix + "customer_policies", policyRows[0].id, { pilot_sources: policyBefore }),
          );
        }
      } else if (excessAmt > 0 && disposition === "refund_request") {
        const req = await write("items/" + prefix + "credit_requests", {
          id: randomUUID(),
          kind: "refund",
          customer_id: c.id,
          amount_cents: excessAmt,
          source_kind: "excess_receipt",
          source_id: null,
          receipt_id: receipt.id,
          cr_no: crNo,
          reason: `Overpayment refund request on ${crNo}`,
          status: "Pending",
          requested_by: actor,
          requested_at: now,
          reserve_je_id: mainJe.id,
          reserve_je_no: mainJe.jeNo,
          idempotency_key: `excess-refund:${receipt.id}`,
        });
        const rid = req.id;
        undo.push(async () => deleteOne(prefix + "credit_requests", rid));
        const appr = await write("items/" + prefix + "approvals", {
          id: randomUUID(),
          kind: "refund",
          receipt_id: receipt.id,
          cr_no: crNo,
          customer_id: c.id,
          amount_cents: excessAmt,
          reason: `Overpayment refund request on ${crNo}`,
          status: "Pending",
          requested_by: actor,
          requested_at: now,
          idempotency_key: `appr-refund:${receipt.id}`,
          source_request_id: rid,
        });
        const aid = appr.id;
        undo.push(async () => deleteOne(prefix + "approvals", aid));
      }

      // Physical-instrument handoff, exactly once per receipt: cash queues to
      // Deposit, checks (dated or post-dated) to Check Clearing, electronic
      // payments land in the bank directly and CWT/credit-only receipts carry
      // no instrument. Conversion to a deposit slip / bank_checks row happens
      // at deposit time (Receipt Register), when the deposit bank is chosen.
      step = "record handoff";
      const methodName = (paymentMethod?.method_name || "").toLowerCase();
      let handoff = null;
      if (cashAmt > 0) {
        if (isCheckPayment(draft, { paymentMethod }))
          handoff = {
            kind: "CHECK_CLEARING",
            instrument:
              draftCheckType(draft, date) === "postdated" ? "postdated_check" : "dated_check",
          };
        else if (!paymentMethod || methodName === "cash")
          handoff = { kind: "DEPOSIT_CASH", instrument: "cash" };
      }
      if (handoff) {
        const hrow = await write("items/" + prefix + "handoffs", {
          id: randomUUID(),
          receipt_id: receipt.id,
          cr_no: crNo,
          kind: handoff.kind,
          instrument: handoff.instrument,
          amount_cents: cashAmt,
          reference_no: draft.payment.reference || null,
          drawee_bank: draft.payment.bank || null,
          check_date: draft.payment.checkDate || null,
          status: "QUEUED",
          created_at: now,
          created_by: actor,
        });
        const hid = hrow.id;
        undo.push(async () => deleteOne(prefix + "handoffs", hid));
        handoff.id = hid;
      }

      // Short Payments linkage: when this draft was opened from Short
      // Payments (shortageCr in the draft snapshot), record how much of the
      // original open shortage this posting collects (principal applied per
      // invoice segment, capped at the segment remainder).
      step = "record shortage settlement";
      if (draft.shortageCr) {
        const original = await single(prefix + "receipts", "id,cr_no,status,shortage_treatment", {
          cr_no: { _eq: draft.shortageCr },
        });
        check(
          original && original.status === "Posted" && original.shortage_treatment === "open",
          "Linked shortage receipt is unavailable or no longer posted.",
        );
        const origAllocs = await read(
          prefix + "receipt_allocations",
          "kind,source_id,amount_cents,penalty_cents,principal_cents",
          { receipt_id: { _eq: original.id } },
        );
        const existingSettlements = await read(
          prefix + "shortage_settlements",
          "invoice_id,kind,amount_cents",
          { receipt_id: { _eq: original.id } },
        );
        for (const seg of origAllocs) {
          if (seg.kind !== "invoice") continue;
          const cut =
            (Number(seg.amount_cents) || 0) -
            (Number(seg.penalty_cents) || 0) -
            (Number(seg.principal_cents) || 0);
          if (cut <= 0) continue;
          const mine = allocations.find((a) => a.kind === "invoice" && a.id === seg.source_id);
          if (!mine) continue;
          const settledBefore = existingSettlements
            .filter((s) => s.invoice_id === seg.source_id)
            .reduce((s, x) => s + (Number(x.amount_cents) || 0), 0);
          const settleAmt = Math.min(mine.appliedPrincipal, Math.max(0, cut - settledBefore));
          if (settleAmt <= 0) continue;
          const srow = await write("items/" + prefix + "shortage_settlements", {
            id: randomUUID(),
            receipt_id: original.id,
            cr_no: original.cr_no,
            invoice_id: seg.source_id,
            kind: "collected",
            amount_cents: settleAmt,
            collection_cr_no: crNo,
            collection_draft_id: draft.id,
            je_id: null,
            je_no: null,
            reason: null,
            remarks: null,
            actor_id: actor,
            created_at: now,
            idempotency_key: `collect:${crNo}:${original.id}:${seg.source_id}`,
          });
          const sid = srow.id;
          undo.push(async () => deleteOne(prefix + "shortage_settlements", sid));
        }
      }

      step = "finalize receipt";
      await patchOne(prefix + "receipts", receipt.id, {
        status: "Posted",
        je_id: mainJe.id,
        je_no: mainJe.jeNo,
        absorb_je_id: absorbJe?.id ?? null,
        absorb_je_no: absorbJe?.jeNo ?? null,
        posted_at: now,
        failure_reason: null,
      });

      step = "mark draft posted";
      await patchOne(prefix + "drafts", draft.id, { status: "Posted" });
      undo.push(async () => patchOne(prefix + "drafts", draft.id, { status: "Draft" }));

      step = "release reservations";
      const reservations = row.invoice_reservations || [];
      for (const r of reservations) {
        await deleteOne(prefix + "invoice_reservations", r.id);
        const rid = r.id;
        const invId = r.invoice_id;
        undo.push(async () =>
          write("items/" + prefix + "invoice_reservations", {
            id: rid,
            draft_id: draft.id,
            invoice_id: invId,
          }),
        );
      }

      step = "record audit";
      await write("items/" + prefix + "draft_history", {
        id: `${draft.id}:post:${crNo}`,
        draft_id: draft.id,
        actor_id: actor,
        action: "POSTING",
        created_at: now,
        snapshot: { receipt: crNo, je: mainJe.jeNo, absorbJe: absorbJe?.jeNo || null, penalty_cents: totalPenalty },
      });

      return {
        id: receipt.id,
        crNo,
        draftId: draft.id,
        status: "Posted",
        jeNo: mainJe.jeNo,
        absorbJeNo: absorbJe?.jeNo || null,
        handoffKind: handoff?.kind || null,
        handoffInstrument: handoff?.instrument || null,
        duplicate: false,
      };
    } catch (e) {
      const stepMsg = e instanceof Error ? e.message : "Posting failed.";
      const errors = [];
      for (const fn of undo.slice().reverse()) {
        try {
          await fn();
        } catch (err) {
          errors.push(err instanceof Error ? err.message : "compensation failed");
        }
      }
      if (receipt?.id) {
        await patchOne(prefix + "receipts", receipt.id, {
          status: "Failed",
          failure_reason: `${step}: ${stepMsg}`.slice(0, 500),
        }).catch(() => {});
      }
      check(
        false,
        `Posting failed during "${step}" and was rolled back. ${stepMsg}` +
          (errors.length ? ` Compensation incomplete: ${errors.join("; ")}` : ""),
      );
    }
  }

  check(false, "Unknown request.", 404);
}
