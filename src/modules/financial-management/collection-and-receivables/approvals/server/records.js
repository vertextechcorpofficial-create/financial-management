import { randomUUID, createHash } from "node:crypto";

// Approvals workspace: decides void and dishonor requests raised by the
// Receipt Register. Execution is gated only by this module's own access
// (all-or-nothing RBAC; the requester may also decide when they hold this
// module). Reversals are sequential writes with reverse compensation,
// mirroring Collection Posting.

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
// Existing dummy FK values for the Option-A debit memo (fee path stays
// dormant while returned_check_fee_cents is 0; fail-closed otherwise).
const FEE_SALESMAN_ID = 67;
const FEE_SUPPLIER_ID = 13;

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
    ...ids("base_path", [base, base + "/approvals"]),
  });
  const parent = modules.find((m) => m.base_path === base);
  const leaf = modules.find(
    (m) => m.base_path === base + "/approvals" && m.parent_module_id === parent?.id,
  );
  check(
    parent && leaf &&
      (admin ||
        (await single("user_access_modules", "module_id", {
          module_id: leaf.id,
          user_id: actor,
        }))),
    "Approvals access required.",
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

  async function periodClosed() {
    const monthStart = date.slice(0, 7) + "-01";
    const rows = await read("cgl_periods", "month_start,closed_at", {
      month_start: { _eq: monthStart },
    });
    return rows.some((r) => r.closed_at);
  }

  async function enrich(approvals) {
    const customerIds = [...new Set(approvals.map((a) => a.customer_id).filter(Boolean))];
    const userIds = [
      ...new Set(approvals.flatMap((a) => [a.requested_by, a.decided_by]).filter(Boolean)),
    ];
    const [customers, users] = await Promise.all([
      customerIds.length
        ? read("customer", "id,customer_name,customer_code", ids("id", customerIds))
        : [],
      userIds.length
        ? read("user", "user_id,user_fname,user_lname", ids("user_id", userIds))
        : [],
    ]);
    const cMap = new Map(customers.map((c) => [c.id, c]));
    const uMap = new Map(
      users.map((u) => [
        u.user_id,
        [u.user_fname, u.user_lname].filter(Boolean).join(" ") || String(u.user_id),
      ]),
    );
    return approvals.map((a) => ({
      id: a.id,
      kind: a.kind,
      crNo: a.cr_no,
      customerId: a.customer_id,
      customerName: cMap.get(a.customer_id)?.customer_name || null,
      customerCode: cMap.get(a.customer_id)?.customer_code || null,
      amountCents: Number(a.amount_cents) || 0,
      reason: a.reason || "",
      status: a.status,
      requestedBy: a.requested_by,
      requestedByName: uMap.get(a.requested_by) || String(a.requested_by),
      requestedAt: a.requested_at,
      decidedBy: a.decided_by || null,
      decidedByName: a.decided_by ? uMap.get(a.decided_by) || String(a.decided_by) : null,
      decidedAt: a.decided_at || null,
      decisionReason: a.decision_reason || "",
      jeNo: a.je_no || null,
      absorbJeNo: a.absorb_je_no || null,
    }));
  }

  if (path === "queue" && method === "GET") {
    const rows = await read(prefix + "approvals", "*", {}, { sort: "requested_at" });
    const enriched = await enrich(rows);
    const rank = (s) => (s === "Pending" ? 0 : 1);
    enriched.sort((a, b) => rank(a.status) - rank(b.status) || String(a.requestedAt).localeCompare(String(b.requestedAt)));
    return enriched;
  }

  if (path === "decide" && method === "POST") {
    const approvalId = body?.approvalId;
    const decision = body?.decision;
    check(typeof approvalId === "string" && approvalId, "Invalid approval.", 422);
    check(["approve", "decline"].includes(decision), "Invalid decision.", 422);
    const approval = await single(prefix + "approvals", "*", { id: { _eq: approvalId } });
    check(approval, "Approval request unavailable.", 404);
    if (approval.status !== "Pending") {
      const [done] = await enrich([approval]);
      return { ...done, duplicate: true };
    }
    const now = new Date().toISOString();
    const decisionReason = (body.reason || "").trim().slice(0, 500);

    async function decideCreditDecision() {
      const req = await single(prefix + "credit_requests", "*", {
        id: { _eq: approval.source_request_id },
      });
      check(req, "Credit request unavailable.", 404);
      if (req.status !== "Pending") {
        const [done] = await enrich([approval]);
        return { ...done, duplicate: true };
      }
      const amount = Number(req.amount_cents) || 0;
      const accounts = await single(
        prefix + "posting_settings",
        "ar_coa_id,advances_coa_id,refunds_payable_coa_id,other_income_coa_id,payout_coa_id",
        { id: "pilot" },
      );
      async function assertAccounts(needed) {
        check(
          accounts && needed.every((v) => Number.isInteger(v)),
          "Collection Posting GL account mapping is incomplete.",
        );
        const found = await read("chart_of_accounts", "coa_id", ids("coa_id", [...new Set(needed)]));
        check(found.length === new Set(needed).size, "A mapped GL account no longer exists.");
      }
      const undo = [];
      async function createJournal(lines, keySuffix, description, reference) {
        const hash = createHash("sha256")
          .update(JSON.stringify({ reference, keySuffix, lines, date }))
          .digest("hex");
        const header = await write("items/adjusting_entries", {
          je_no: null,
          transaction_date: date,
          description,
          reference,
          status: "Posted",
          entry_origin: "MANUAL",
          entry_kind: "ADJUSTMENT",
          source_module: "Collection Approvals",
          source_transaction_ref: reference,
          source_transaction_date: date,
          creator: actor,
          prepared_by: actor,
          posted_by: actor,
          date_posted: now,
          version: 0,
          creation_request_key: keySuffix,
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
      async function sourceAvailable() {
        if (req.source_kind === "memo") {
          const rows = await read("customers_memo", "amount,applied_amount", { id: { _eq: req.source_id } });
          check(rows.length === 1, "Credit memo source unavailable.");
          return (cents(rows[0].amount) || 0) - (cents(rows[0].applied_amount || 0) || 0);
        }
        if (req.source_kind === "return") {
          const rows = await read("sales_return", "total_amount", { return_id: { _eq: req.source_id } });
          check(rows.length === 1, "Return source unavailable.");
          const links = await read("sales_invoice_sales_return", "amount", {
            return_no: { _eq: req.source_id },
          });
          return (cents(rows[0].total_amount) || 0) - links.reduce((s, x) => s + (cents(x.amount) || 0), 0);
        }
        return amount;
      }
      async function consumeSource() {
        if (req.source_kind === "memo") {
          const rows = await read("customers_memo", "applied_amount", { id: { _eq: req.source_id } });
          const before = cents(rows[0].applied_amount || 0) || 0;
          await patchOne("customers_memo", req.source_id, { applied_amount: (before + amount) / 100 });
          undo.push(async () => patchOne("customers_memo", req.source_id, { applied_amount: before / 100 }));
          return null;
        }
        if (req.source_kind === "return") {
          let link = null;
          try {
            link = await write("items/sales_invoice_sales_return", {
              return_no: req.source_id,
              invoice_no: null,
              amount: amount / 100,
              linked_by: actor,
            });
          } catch {
            const custRows = await read("customer", "customer_code", { id: { _eq: req.customer_id } });
            const invRows = custRows.length
              ? await read("sales_invoice", "invoice_id", { customer_code: { _eq: custRows[0].customer_code } }, { sort: "invoice_date", limit: "1" })
              : [];
            link = await write("items/sales_invoice_sales_return", {
              return_no: req.source_id,
              invoice_no: invRows[0]?.invoice_id ?? null,
              amount: amount / 100,
              linked_by: actor,
            });
          }
          const linkId = link.id;
          undo.push(async () => deleteOne("sales_invoice_sales_return", linkId));
          return linkId;
        }
        return null;
      }
      async function unconsumeSource() {
        if (req.source_kind === "memo") {
          const rows = await read("customers_memo", "applied_amount", { id: { _eq: req.source_id } });
          const before = cents(rows[0].applied_amount || 0) || 0;
          await patchOne("customers_memo", req.source_id, { applied_amount: (before - amount) / 100 });
          undo.push(async () => patchOne("customers_memo", req.source_id, { applied_amount: before / 100 }));
        } else if (req.source_kind === "return" && req.reserved_link_id) {
          await deleteOne("sales_invoice_sales_return", req.reserved_link_id);
        }
      }
      async function addCreditHistory(action, snapshot) {
        if (!req.receipt_id) return;
        await write("items/" + prefix + "receipt_history", {
          id: randomUUID(),
          receipt_id: req.receipt_id,
          cr_no: req.cr_no,
          actor_id: actor,
          action,
          created_at: now,
          snapshot: JSON.stringify(snapshot),
        });
      }

      const reference = req.cr_no || req.id;
      let step = "validate credit decision";
      let decisionJe = null;
      let linkId = null;
      try {
        if (approval.kind === "refund" && decision === "approve") {
          const payoutMethod = (body.payoutMethod || "").trim();
          const payoutReference = (body.payoutReference || "").trim();
          check(payoutMethod && payoutReference, "Payout method and reference are required to release a refund.");
          check((await periodClosed()) === false, `Posting period ${date.slice(0, 7)} is closed.`);
          await assertAccounts([accounts.refunds_payable_coa_id, accounts.payout_coa_id]);
          step = "release refund journal";
          decisionJe = await createJournal(
            [
              { coa_id: accounts.refunds_payable_coa_id, debit: amount, credit: 0, description: `Refund release ${req.id}` },
              { coa_id: accounts.payout_coa_id, debit: 0, credit: amount, description: payoutMethod },
            ],
            `RC-RELEASE:${req.id}`,
            `Refund ${req.id} released – ${payoutMethod}${payoutReference ? " " + payoutReference : ""}`,
            reference,
          );
          step = "record decision";
          await patchOne(prefix + "credit_requests", req.id, {
            status: "Released",
            payout_method: payoutMethod,
            payout_reference: payoutReference,
            release_je_id: decisionJe.id,
            release_je_no: decisionJe.jeNo,
            decided_by: actor,
            decided_at: now,
            decision_reason: decisionReason || null,
          });
          await patchOne(prefix + "approvals", approval.id, {
            status: "Approved",
            decided_by: actor,
            decided_at: now,
            decision_reason: decisionReason || null,
            je_id: decisionJe.id,
            je_no: decisionJe.jeNo,
          });
          step = "record history";
          await addCreditHistory("REFUND_RELEASED", { requestId: req.id, je: decisionJe.jeNo, payoutMethod, payoutReference });
        } else if (approval.kind === "refund" && decision === "decline") {
          check((await periodClosed()) === false, `Posting period ${date.slice(0, 7)} is closed.`);
          await assertAccounts([accounts.refunds_payable_coa_id, accounts.advances_coa_id]);
          step = "reverse refund reservation";
          decisionJe = await createJournal(
            [
              { coa_id: accounts.refunds_payable_coa_id, debit: amount, credit: 0, description: `Refund declined ${req.id}` },
              { coa_id: accounts.advances_coa_id, debit: 0, credit: amount, description: "Returned to customer credit" },
            ],
            `RC-DECLINE:${req.id}`,
            `Refund ${req.id} declined – returned to customer credit`,
            reference,
          );
          if (req.source_kind === "excess_receipt") {
            step = "materialize retained credit";
            const memo = await write("items/customers_memo", {
              customer_id: req.customer_id,
              type: 1,
              status: "APPROVED",
              salesman_id: FEE_SALESMAN_ID,
              supplier_id: FEE_SUPPLIER_ID,
              chart_of_account: accounts.advances_coa_id,
              reason: `Retained overpayment on ${req.cr_no}`,
              memo_number: `CM-${req.cr_no}`,
              amount: amount / 100,
              applied_amount: 0,
              deleted_at: null,
            });
            const mid = memo.id;
            undo.push(async () => deleteOne("customers_memo", mid));
            const policyRows = await read(prefix + "customer_policies", "id,pilot_sources", {
              company_id: company,
              customer_id: { _eq: req.customer_id },
            });
            check(policyRows.length === 1, "Customer policy unavailable for retained credit.");
            const policyBefore = parse(policyRows[0].pilot_sources);
            if (!(policyBefore?.memos || []).includes(mid)) {
              await patchOne(prefix + "customer_policies", policyRows[0].id, {
                pilot_sources: { ...policyBefore, memos: [...(policyBefore?.memos || []), mid] },
              });
              undo.push(async () =>
                patchOne(prefix + "customer_policies", policyRows[0].id, { pilot_sources: policyBefore }),
              );
            }
          } else {
            step = "restore reserved credit";
            await unconsumeSource();
          }
          step = "record decision";
          await patchOne(prefix + "credit_requests", req.id, {
            status: "Declined",
            release_je_id: decisionJe.id,
            release_je_no: decisionJe.jeNo,
            decided_by: actor,
            decided_at: now,
            decision_reason: decisionReason || null,
          });
          await patchOne(prefix + "approvals", approval.id, {
            status: "Declined",
            decided_by: actor,
            decided_at: now,
            decision_reason: decisionReason || null,
            je_id: decisionJe.id,
            je_no: decisionJe.jeNo,
          });
          step = "record history";
          await addCreditHistory("REFUND_DECLINED", { requestId: req.id, je: decisionJe.jeNo });
        } else if (approval.kind === "income" && decision === "approve") {
          check((await periodClosed()) === false, `Posting period ${date.slice(0, 7)} is closed.`);
          await assertAccounts([accounts.advances_coa_id, accounts.other_income_coa_id]);
          step = "recheck credit availability";
          const availableNow = await sourceAvailable();
          check(
            availableNow >= amount,
            "The customer credit has since been used; not enough balance left.",
          );
          step = "recognize income journal";
          decisionJe = await createJournal(
            [
              { coa_id: accounts.advances_coa_id, debit: amount, credit: 0, description: `Credit recognized as other income ${req.id}` },
              { coa_id: accounts.other_income_coa_id, debit: 0, credit: amount, description: req.reason || "" },
            ],
            `RC-INCOME:${req.id}`,
            `${req.id} – customer credit recognized as other income (${req.reason || ""})`,
            reference,
          );
          step = "consume credit source";
          linkId = await consumeSource();
          step = "record decision";
          await patchOne(prefix + "credit_requests", req.id, {
            status: "Recognized",
            release_je_id: decisionJe.id,
            release_je_no: decisionJe.jeNo,
            reserved_link_id: linkId,
            decided_by: actor,
            decided_at: now,
            decision_reason: decisionReason || null,
          });
          await patchOne(prefix + "approvals", approval.id, {
            status: "Approved",
            decided_by: actor,
            decided_at: now,
            decision_reason: decisionReason || null,
            je_id: decisionJe.id,
            je_no: decisionJe.jeNo,
          });
          step = "record history";
          await addCreditHistory("INCOME_RECOGNIZED", { requestId: req.id, je: decisionJe.jeNo });
        } else {
          // income decline: no journal, no reservation to restore
          step = "record decision";
          await patchOne(prefix + "credit_requests", req.id, {
            status: "Declined",
            decided_by: actor,
            decided_at: now,
            decision_reason: decisionReason || null,
          });
          await patchOne(prefix + "approvals", approval.id, {
            status: "Declined",
            decided_by: actor,
            decided_at: now,
            decision_reason: decisionReason || null,
          });
          step = "record history";
          await addCreditHistory("INCOME_DECLINED", { requestId: req.id });
        }
      } catch (e) {
        const stepMsg = e instanceof Error ? e.message : "Decision failed.";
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
          `Decision failed during "${step}" and was rolled back. ${stepMsg}` +
            (errors.length ? ` Compensation incomplete: ${errors.join("; ")}` : ""),
        );
      }
      const [done] = await enrich([
        {
          ...approval,
          status: decision === "approve" ? "Approved" : "Declined",
          decided_by: actor,
          decided_at: now,
          decision_reason: decisionReason,
          je_no: decisionJe?.jeNo || null,
        },
      ]);
      return { ...done, duplicate: false };
    }

    if (["refund", "income"].includes(approval.kind)) return decideCreditDecision();
    check(["void", "dishonor"].includes(approval.kind), "This request type cannot be decided yet.");
    const receipt = await single(prefix + "receipts", "*", { id: { _eq: approval.receipt_id } });
    check(receipt, "Receipt unavailable.", 404);

    async function addHistory(action, snapshot) {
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

    if (decision === "decline") {
      const undo = [];
      let step = "decline request";
      try {
        if (approval.kind === "void") {
          check(receipt.status === "Void Pending", "Receipt is no longer Void Pending.");
          await patchOne(prefix + "receipts", receipt.id, {
            status: "Posted",
            void_decided_by: actor,
            void_decided_at: now,
          });
          undo.push(async () =>
            patchOne(prefix + "receipts", receipt.id, { status: "Void Pending" }),
          );
        }
        step = "record decision";
        await patchOne(prefix + "approvals", approval.id, {
          status: "Declined",
          decided_by: actor,
          decided_at: now,
          decision_reason: decisionReason || null,
        });
        step = "record history";
        await addHistory(approval.kind === "void" ? "VOID_DECLINED" : "DISHONOR_DECLINED", {
          approvalId: approval.id,
          reason: decisionReason,
        });
      } catch (e) {
        for (const fn of undo.slice().reverse()) await fn().catch(() => {});
        if (e instanceof Error && "status" in e) throw e;
        check(false, `Decline failed during "${step}" and was rolled back.`);
      }
      const [done] = await enrich([{ ...approval, status: "Declined", decided_by: actor, decided_at: now, decision_reason: decisionReason }]);
      return { ...done, duplicate: false };
    }

    // approve
    check(await periodClosed() === false, `Posting period ${date.slice(0, 7)} is closed.`);
    if (approval.kind === "void")
      check(receipt.status === "Void Pending", "Receipt is no longer Void Pending.");
    else
      check(receipt.status === "Posted", "Only a Posted receipt can be dishonored.");
    const handoff = await single(prefix + "handoffs", "*", { receipt_id: { _eq: receipt.id } });
    check(
      !handoff || handoff.status === "QUEUED",
      "Instrument has already been converted downstream and cannot be reversed here.",
    );
    const blockers = await read(prefix + "approvals", "id,kind", {
      receipt_id: { _eq: receipt.id },
      status: { _eq: "Pending" },
      kind: { _in: ["refund", "income"] },
    });
    check(blockers.length === 0, "A refund or income request is pending for this receipt.");
    const settlements = await read(prefix + "shortage_settlements", "id", {
      receipt_id: { _eq: receipt.id },
    });
    check(
      settlements.length === 0,
      "Shortage settlements exist for this receipt; resolve them before voiding.",
    );

    const undo = [];
    let step = "create reversal journal";
    const crNo = receipt.cr_no;

    async function createReversalJe(origJeId, suffix, description) {
      const details = await read("adjusting_entry_details", "coa_id,debit,credit,line_description", {
        aje_id: { _eq: origJeId },
      });
      check(details.length > 0, "Original journal has no lines to reverse.");
      const lines = details
        .map((d) => ({
          coa_id: d.coa_id,
          debit: cents(d.credit) || 0,
          credit: cents(d.debit) || 0,
          description: d.line_description ? `Reversal: ${d.line_description}` : `Reversal ${crNo}`,
        }))
        .filter((l) => l.debit > 0 || l.credit > 0);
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
        source_module: "Collection Approvals",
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
      check(jeId, "Reversal journal could not be created.");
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
            line_description: line.description,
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

    let reversalJe = null;
    let absorbReversalJe = null;
    let feeMemoId = null;
    try {
      const label = approval.kind === "void" ? "Void reversal" : "Dishonor reversal";
      reversalJe = await createReversalJe(
        receipt.je_id,
        approval.kind === "void" ? "void" : "dishonor",
        `${label} ${crNo}`,
      );
      if (receipt.absorb_je_id) {
        step = "create absorption reversal journal";
        absorbReversalJe = await createReversalJe(
          receipt.absorb_je_id,
          approval.kind === "void" ? "void-absorb" : "dishonor-absorb",
          `${label} (absorption) ${crNo}`,
        );
      }

      step = "restore invoice payments";
      const allocations = await read(
        prefix + "receipt_allocations",
        "kind,source_id,amount_cents,penalty_cents,principal_cents",
        { receipt_id: { _eq: receipt.id } },
        { sort: "position" },
      );
      const affectedInvoices = [
        ...new Set(allocations.filter((a) => a.kind === "invoice").map((a) => a.source_id)),
      ];
      const invoiceBefore = new Map();
      if (affectedInvoices.length) {
        const rows = await read(
          "sales_invoice",
          "invoice_id,payment_status,gross_amount,discount_amount",
          ids("invoice_id", affectedInvoices),
        );
        for (const r of rows) invoiceBefore.set(r.invoice_id, r);
      }
      const paymentRows = await read(
        "sales_invoice_payments",
        "id,invoice_id,paid_amount,coa_id,reference_no,order_id,bank_id,date_paid,date_encoded",
        { reference_no: { _eq: crNo } },
      );
      for (const p of paymentRows) {
        await deleteOne("sales_invoice_payments", p.id);
        const copy = { ...p };
        delete copy.id;
        undo.push(async () => write("items/sales_invoice_payments", copy));
      }

      step = "restore penalties";
      for (const a of allocations) {
        if (a.kind !== "invoice" || !(Number(a.penalty_cents) > 0)) continue;
        let left = Number(a.penalty_cents);
        const rows = await read(
          prefix + "invoice_penalties",
          "id,assessed_cents,paid_cents,assessment_period",
          { invoice_id: { _eq: a.source_id } },
          { sort: "-assessment_period" },
        );
        for (const pr of rows) {
          if (left <= 0) break;
          const before = Number(pr.paid_cents);
          const take = Math.min(before, left);
          if (take <= 0) continue;
          await patchOne(prefix + "invoice_penalties", pr.id, { paid_cents: before - take });
          undo.push(async () => patchOne(prefix + "invoice_penalties", pr.id, { paid_cents: before }));
          left -= take;
        }
      }

      step = "restore credits and debit memos";
      for (const a of allocations) {
        if (a.kind === "memo" || a.kind === "debit") {
          const decrement =
            a.kind === "memo"
              ? Number(a.amount_cents) || 0
              : (Number(a.penalty_cents) || 0) + (Number(a.principal_cents) || 0);
          if (decrement <= 0) continue;
          const memoRows = await read("customers_memo", "id,applied_amount", { id: { _eq: a.source_id } });
          check(memoRows.length === 1, `Memo ${a.source_id} is unavailable.`);
          const before = cents(memoRows[0].applied_amount || 0);
          check(before !== null, `Memo ${a.source_id} has an invalid applied amount.`);
          await patchOne("customers_memo", a.source_id, {
            applied_amount: (before - decrement) / 100,
          });
          undo.push(async () =>
            patchOne("customers_memo", a.source_id, { applied_amount: before / 100 }),
          );
        } else if (a.kind === "return") {
          const amount = Number(a.amount_cents) || 0;
          const links = await read(
            "sales_invoice_sales_return",
            "id,return_no,invoice_no,amount,linked_by",
            { return_no: { _eq: a.source_id } },
          );
          const match = links.find(
            (x) => cents(x.amount) === amount && affectedInvoices.includes(x.invoice_no),
          );
          if (match) {
            await deleteOne("sales_invoice_sales_return", match.id);
            const copy = { return_no: match.return_no, invoice_no: match.invoice_no, amount: match.amount, linked_by: match.linked_by };
            undo.push(async () => write("items/sales_invoice_sales_return", copy));
          }
        }
      }

      step = "recompute invoice statuses";
      for (const invId of affectedInvoices) {
        const before = invoiceBefore.get(invId);
        if (!before) continue;
        const [payments, pens, invRow] = await Promise.all([
          read("sales_invoice_payments", "paid_amount", { invoice_id: { _eq: invId } }),
          read(prefix + "invoice_penalties", "assessed_cents,paid_cents", { invoice_id: { _eq: invId } }),
          read("sales_invoice", "gross_amount,discount_amount", { invoice_id: { _eq: invId } }),
        ]);
        const paidSum = payments.reduce((s, p) => s + (cents(p.paid_amount) || 0), 0);
        const gross = cents(invRow[0]?.gross_amount) || 0;
        const discount = cents(invRow[0]?.discount_amount || 0) || 0;
        const remainingPrincipal = gross - discount - paidSum;
        const remainingPenalty = pens.reduce(
          (s, p) => s + Math.max(0, Number(p.assessed_cents) - Number(p.paid_cents)),
          0,
        );
        const penaltyPaidTotal = pens.reduce((s, p) => s + Number(p.paid_cents), 0);
        const next =
          remainingPrincipal <= 0 && remainingPenalty <= 0
            ? "Paid"
            : paidSum > 0 || penaltyPaidTotal > 0
              ? "Partially Paid"
              : "Unpaid";
        if (next !== before.payment_status) {
          await patchOne("sales_invoice", invId, { payment_status: next });
          const prevStatus = before.payment_status;
          undo.push(async () => patchOne("sales_invoice", invId, { payment_status: prevStatus }));
        }
      }

      if (approval.kind === "dishonor") {
        step = "place customer on credit hold";
        const policies = await read(prefix + "customer_policies", "id,credit_hold", {
          company_id: company,
          customer_id: { _eq: receipt.customer_id },
        });
        check(policies.length === 1, "Customer policy unavailable for credit hold.");
        const beforeHold = policies[0].credit_hold;
        if (!flag(beforeHold)) {
          await patchOne(prefix + "customer_policies", policies[0].id, { credit_hold: 1 });
          undo.push(async () =>
            patchOne(prefix + "customer_policies", policies[0].id, { credit_hold: beforeHold }),
          );
        }
        step = "bill returned-check fee";
        const psettings = await single(
          prefix + "posting_settings",
          "ar_coa_id,returned_check_fee_cents",
          { id: "pilot" },
        );
        const feeCents = Number(psettings?.returned_check_fee_cents) || 0;
        if (feeCents > 0) {
          const memo = await write("items/customers_memo", {
            customer_id: receipt.customer_id,
            type: 2,
            status: "APPROVED",
            salesman_id: FEE_SALESMAN_ID,
            supplier_id: FEE_SUPPLIER_ID,
            chart_of_account: psettings?.ar_coa_id || null,
            reason: `Returned check charge – ${crNo} (${approval.reason || "dishonor"})`,
            memo_number: `DM-${crNo}`,
            amount: feeCents / 100,
            applied_amount: 0,
            deleted_at: null,
          });
          feeMemoId = memo.id;
          undo.push(async () => deleteOne("customers_memo", feeMemoId));
        }
      }

      step = "void instrument handoff";
      if (handoff) {
        await patchOne(prefix + "handoffs", handoff.id, { status: "VOIDED" });
        undo.push(async () => patchOne(prefix + "handoffs", handoff.id, { status: "QUEUED" }));
      }

      step = "mark receipt";
      const receiptPatch =
        approval.kind === "void"
          ? { status: "Voided", void_decided_by: actor, void_decided_at: now }
          : { status: "Dishonored", void_decided_by: actor, void_decided_at: now };
      await patchOne(prefix + "receipts", receipt.id, receiptPatch);
      undo.push(async () =>
        patchOne(
          prefix + "receipts",
          receipt.id,
          approval.kind === "void" ? { status: "Void Pending" } : { status: "Posted" },
        ),
      );

      step = "record decision";
      await patchOne(prefix + "approvals", approval.id, {
        status: "Approved",
        decided_by: actor,
        decided_at: now,
        decision_reason: decisionReason || null,
        je_id: reversalJe.id,
        je_no: reversalJe.jeNo,
        absorb_je_id: absorbReversalJe?.id || null,
        absorb_je_no: absorbReversalJe?.jeNo || null,
      });

      step = "record history";
      await addHistory(approval.kind === "void" ? "VOID_APPROVED" : "DISHONORED", {
        approvalId: approval.id,
        je: reversalJe.jeNo,
        absorbJe: absorbReversalJe?.jeNo || null,
        feeMemoId,
      });
    } catch (e) {
      const stepMsg = e instanceof Error ? e.message : "Decision failed.";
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
        `Decision failed during "${step}" and was rolled back. ${stepMsg}` +
          (errors.length ? ` Compensation incomplete: ${errors.join("; ")}` : ""),
      );
    }

    const [done] = await enrich([
      {
        ...approval,
        status: "Approved",
        decided_by: actor,
        decided_at: now,
        decision_reason: decisionReason,
        je_no: reversalJe.jeNo,
      },
    ]);
    return {
      ...done,
      absorbJeNo: absorbReversalJe?.jeNo || null,
      feeMemoId,
      duplicate: false,
    };
  }

  check(false, "Unknown request.", 404);
}
