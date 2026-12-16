import { randomUUID, createHash } from "node:crypto";

// Short Payments: open shortages left on posted receipts, later collected
// through Collection Entries → Collection Posting (which writes the
// collected settlement) or absorbed here with a Dr shortage-absorbed /
// Cr AR journal. Outstanding follows the prototype: the lesser of the
// unabsorbed shortage remainder and the invoice's current open principal,
// floored at zero.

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
export const ABSORB_REASONS = [
  "Bank charges deducted by customer / bank",
  "Rounding difference",
  "Immaterial - not cost-effective to collect",
  "Customer deduction accepted by management",
  "Other",
];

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
    ...ids("base_path", [base, base + "/short-payments"]),
  });
  const parent = modules.find((m) => m.base_path === base);
  const leaf = modules.find(
    (m) => m.base_path === base + "/short-payments" && m.parent_module_id === parent?.id,
  );
  check(
    parent && leaf &&
      (admin ||
        (await single("user_access_modules", "module_id", {
          module_id: leaf.id,
          user_id: actor,
        }))),
    "Short Payments access required.",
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

  // --- customer/invoice helpers copied from collection-posting (silo rule) ---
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
          heldDraftId: reserved.find((r) => r.invoice_id === id && r.draft_id !== draftId)?.draft_id || null,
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

  async function segments() {
    const receipts = await read(
      prefix + "receipts",
      "id,cr_no,draft_id,customer_id,collector_id,business_date,shortage_cents,shortage_reason,status",
      {
        status: { _in: ["Posted", "Void Pending"] },
        shortage_treatment: { _eq: "open" },
        shortage_cents: { _gt: 0 },
      },
    );
    if (!receipts.length) return [];
    const receiptIds = receipts.map((r) => r.id);
    const [allocations, settlements] = await Promise.all([
      read(
        prefix + "receipt_allocations",
        "receipt_id,kind,source_id,amount_cents,penalty_cents,principal_cents",
        ids("receipt_id", receiptIds),
      ),
      read(prefix + "shortage_settlements", "*", ids("receipt_id", receiptIds)),
    ]);
    const segmentInvoiceIds = [
      ...new Set(allocations.filter((a) => a.kind === "invoice").map((a) => a.source_id)),
    ];
    const invoiceRows = segmentInvoiceIds.length
      ? await read("sales_invoice", "invoice_id,invoice_no", ids("invoice_id", segmentInvoiceIds))
      : [];
    const invoiceLabel = new Map(invoiceRows.map((r) => [r.invoice_id, r.invoice_no]));
    const byCustomer = new Map();
    const out = [];
    for (const receipt of receipts) {
      let entry = byCustomer.get(receipt.customer_id);
      if (!entry) {
        entry = { customer: await customer(receipt.customer_id), openItems: null };
        entry.openItems = await open(entry.customer, undefined);
        byCustomer.set(receipt.customer_id, entry);
      }
      const openMap = new Map(entry.openItems.map((x) => [`${x.kind}:${x.id}`, x]));
      let remarks = "";
      if (receipt.draft_id) {
        const hist = await read(prefix + "draft_history", "snapshot", {
          draft_id: { _eq: receipt.draft_id },
        }, { sort: "-created_at", limit: "1" });
        remarks = parse(hist[0]?.snapshot)?.shortage?.remarks || "";
      }
      const ageDays = Math.max(
        0,
        Math.floor((Date.parse(date) - Date.parse(String(receipt.business_date).slice(0, 10))) / 86400000) || 0,
      );
      for (const a of allocations.filter((x) => x.receipt_id === receipt.id && x.kind === "invoice")) {
        const cut =
          (Number(a.amount_cents) || 0) - (Number(a.penalty_cents) || 0) - (Number(a.principal_cents) || 0);
        if (cut <= 0) continue;
        const mine = settlements.filter((s) => s.receipt_id === receipt.id && s.invoice_id === a.source_id);
        const absorbed = mine.filter((s) => s.kind === "absorbed").reduce((s, x) => s + (Number(x.amount_cents) || 0), 0);
        const collectedStored = mine
          .filter((s) => s.kind === "collected")
          .reduce((s, x) => s + (Number(x.amount_cents) || 0), 0);
        const openItem = openMap.get(`invoice:${a.source_id}`) || null;
        const openPrincipal = openItem?.available || 0;
        const unabsorbed = Math.max(0, cut - absorbed - collectedStored);
        const outstanding = Math.max(0, Math.min(unabsorbed, openPrincipal));
        const collected = Math.max(0, cut - absorbed - outstanding);
        const status =
          outstanding === 0
            ? absorbed > 0
              ? absorbed === cut
                ? "Absorbed"
                : "Settled"
              : "Collected"
            : outstanding < cut
              ? "Partly settled"
              : "Open";
        out.push({
          crNo: receipt.cr_no,
          receiptId: receipt.id,
          receiptStatus: receipt.status,
          date: receipt.business_date,
          customerId: entry.customer.id,
          customerName: entry.customer.name,
          customerCode: entry.customer.code,
          invoiceId: a.source_id,
          invoiceLabel: invoiceLabel.get(a.source_id) || openItem?.label || String(a.source_id),
          reason: receipt.shortage_reason || "",
          remarks,
          shortageCents: cut,
          collectedCents: collected,
          collectedStoredCents: collectedStored,
          absorbedCents: absorbed,
          outstandingCents: outstanding,
          openPrincipalCents: openPrincipal,
          status,
          ageDays,
          held: Boolean(openItem?.held),
          heldDraftId: openItem?.heldDraftId || null,
          settlements: mine.map((s) => ({
            id: s.id,
            kind: s.kind,
            amountCents: Number(s.amount_cents) || 0,
            collectionCrNo: s.collection_cr_no || null,
            jeNo: s.je_no || null,
            reason: s.reason || null,
            remarks: s.remarks || null,
            actorId: s.actor_id,
            createdAt: s.created_at,
          })),
        });
      }
    }
    out.sort((a, b) => Number(b.outstandingCents > 0) - Number(a.outstandingCents > 0) || b.ageDays - a.ageDays);
    return out;
  }

  if (path === "register" && method === "GET") {
    return segments();
  }

  if (path === "absorb" && method === "POST") {
    const crNo = body?.crNo;
    const invoiceId = Number(body?.invoiceId);
    const amountCents = Number(body?.amountCents);
    const reason = body?.reason;
    const remarks = (body?.remarks || "").trim();
    check(typeof crNo === "string" && /^CR-\d{4}-\d{5}$/.test(crNo), "Invalid CR reference.", 422);
    check(Number.isSafeInteger(invoiceId) && invoiceId > 0, "Invalid invoice.", 422);
    check(ABSORB_REASONS.includes(reason), "Select the reason for absorbing the shortage.", 422);
    check(
      reason !== "Other" || remarks.length > 0,
      "Explain the reason in the remarks.",
    );
    const all = await segments();
    const seg = all.find((s) => s.crNo === crNo && s.invoiceId === invoiceId);
    check(seg, "Shortage not found.", 404);
    check(seg.receiptStatus === "Posted", "Receipt is not Posted; absorption is blocked.");
    check(Number.isSafeInteger(amountCents) && amountCents > 0, "Enter an amount greater than zero.");
    check(
      amountCents <= seg.outstandingCents,
      `Enter an amount up to the outstanding shortage of ${pesos(seg.outstandingCents)}.`,
    );
    check((await periodClosed()) === false, `Posting period ${date.slice(0, 7)} is closed.`);

    const accounts = await single(
      prefix + "posting_settings",
      "ar_coa_id,shortage_absorbed_coa_id",
      { id: "pilot" },
    );
    check(
      accounts && Number.isInteger(accounts.ar_coa_id) && Number.isInteger(accounts.shortage_absorbed_coa_id),
      "Collection Posting GL account mapping is incomplete. Configure ar_collection_posting_settings.",
    );
    const foundAccounts = await read(
      "chart_of_accounts",
      "coa_id",
      ids("coa_id", [accounts.ar_coa_id, accounts.shortage_absorbed_coa_id]),
    );
    check(foundAccounts.length === 2, "A mapped GL account no longer exists.");

    const beforeTotal = seg.collectedStoredCents + seg.absorbedCents;
    const idemKey = `absorb:${seg.receiptId}:${invoiceId}:${beforeTotal}:${amountCents}`;
    const undo = [];
    let step = "create absorption journal";
    let je = null;
    let paymentRow = null;
    let settlementRow = null;
    try {
      const hash = createHash("sha256")
        .update(JSON.stringify({ crNo, invoiceId, amountCents, beforeTotal }))
        .digest("hex");
      const header = await write("items/adjusting_entries", {
        je_no: null,
        transaction_date: date,
        description: `Shortage on ${crNo} absorbed – ${seg.invoiceLabel}: ${reason}${remarks ? ` (${remarks})` : ""}`,
        reference: crNo,
        status: "Posted",
        entry_origin: "MANUAL",
        entry_kind: "ADJUSTMENT",
        source_module: "Short Payments",
        source_transaction_ref: crNo,
        source_transaction_date: date,
        creator: actor,
        prepared_by: actor,
        posted_by: actor,
        date_posted: now,
        version: 0,
        creation_request_key: `${crNo}:SP-ABSORB:${invoiceId}:${beforeTotal}`,
        creation_request_hash: hash,
      });
      const jeId = header.id;
      check(jeId, "Absorption journal could not be created.");
      const jeNo = `AJE-${String(jeId).padStart(5, "0")}`;
      const detailIds = [];
      try {
        await patchOne("adjusting_entries", jeId, { je_no: jeNo });
        for (const line of [
          { coa_id: accounts.shortage_absorbed_coa_id, debit: pesos(amountCents), credit: "0.00", line_description: `Shortage on ${crNo} absorbed` },
          { coa_id: accounts.ar_coa_id, debit: "0.00", credit: pesos(amountCents), line_description: seg.invoiceLabel },
        ]) {
          const det = await write("items/adjusting_entry_details", { aje_id: jeId, department_id: null, ...line });
          detailIds.push(det.id);
        }
      } catch (e) {
        for (const did of detailIds) await deleteOne("adjusting_entry_details", did).catch(() => {});
        await deleteOne("adjusting_entries", jeId).catch(() => {});
        throw e;
      }
      je = { id: jeId, jeNo };
      undo.push(async () => {
        for (const did of detailIds) await deleteOne("adjusting_entry_details", did);
        await deleteOne("adjusting_entries", jeId);
      });

      step = "record invoice payment";
      paymentRow = await write("items/sales_invoice_payments", {
        invoice_id: invoiceId,
        paid_amount: amountCents / 100,
        coa_id: accounts.shortage_absorbed_coa_id,
        reference_no: crNo,
        order_id: "N/A",
        date_paid: now,
        date_encoded: now,
      });
      const payId = paymentRow.id;
      undo.push(async () => deleteOne("sales_invoice_payments", payId));

      step = "update invoice status";
      {
        const invRows = await read("sales_invoice", "payment_status,gross_amount,discount_amount", {
          invoice_id: { _eq: invoiceId },
        });
        check(invRows.length === 1, "Invoice unavailable for status update.");
        const beforeStatus = invRows[0].payment_status;
        const [payments, pens] = await Promise.all([
          read("sales_invoice_payments", "paid_amount", { invoice_id: { _eq: invoiceId } }),
          read(prefix + "invoice_penalties", "assessed_cents,paid_cents", { invoice_id: { _eq: invoiceId } }),
        ]);
        const paidSum = payments.reduce((s, p) => s + (cents(p.paid_amount) || 0), 0);
        const remainingPrincipal =
          (cents(invRows[0].gross_amount) || 0) - (cents(invRows[0].discount_amount || 0) || 0) - paidSum;
        const remainingPenalty = pens.reduce(
          (s, p) => s + Math.max(0, Number(p.assessed_cents) - Number(p.paid_cents)),
          0,
        );
        const penaltyPaidTotal = pens.reduce((s, p) => s + Number(p.paid_cents), 0);
        const nextStatus =
          remainingPrincipal <= 0 && remainingPenalty <= 0
            ? "Paid"
            : paidSum > 0 || penaltyPaidTotal > 0
              ? "Partially Paid"
              : "Unpaid";
        if (nextStatus !== beforeStatus) {
          await patchOne("sales_invoice", invoiceId, { payment_status: nextStatus });
          undo.push(async () => patchOne("sales_invoice", invoiceId, { payment_status: beforeStatus }));
        }
      }

      step = "record settlement";
      settlementRow = await write("items/" + prefix + "shortage_settlements", {
        id: randomUUID(),
        receipt_id: seg.receiptId,
        cr_no: crNo,
        invoice_id: invoiceId,
        kind: "absorbed",
        amount_cents: amountCents,
        collection_cr_no: null,
        collection_draft_id: null,
        je_id: je.id,
        je_no: je.jeNo,
        reason,
        remarks: remarks || null,
        actor_id: actor,
        created_at: now,
        idempotency_key: idemKey,
      });
      const sid = settlementRow.id;
      undo.push(async () => deleteOne(prefix + "shortage_settlements", sid));

      step = "record history";
      await write("items/" + prefix + "receipt_history", {
        id: randomUUID(),
        receipt_id: seg.receiptId,
        cr_no: crNo,
        actor_id: actor,
        action: "SHORTAGE_ABSORBED",
        created_at: now,
        snapshot: JSON.stringify({
          invoiceId,
          invoiceLabel: seg.invoiceLabel,
          amountCents,
          reason,
          remarks: remarks || null,
          je: je.jeNo,
          settlementId: sid,
        }),
      });
    } catch (e) {
      const stepMsg = e instanceof Error ? e.message : "Absorption failed.";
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
        `Absorption failed during "${step}" and was rolled back. ${stepMsg}` +
          (errors.length ? ` Compensation incomplete: ${errors.join("; ")}` : ""),
      );
    }

    const refreshed = (await segments()).find((s) => s.crNo === crNo && s.invoiceId === invoiceId);
    return {
      crNo,
      invoiceId,
      amountCents,
      jeNo: je.jeNo,
      settlementId: settlementRow.id,
      outstandingCents: refreshed?.outstandingCents ?? 0,
      status: refreshed?.status || null,
    };
  }

  check(false, "Unknown request.", 404);
}
