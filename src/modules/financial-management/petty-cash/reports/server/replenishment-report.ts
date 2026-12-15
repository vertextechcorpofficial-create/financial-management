import "server-only";

import { z } from "zod";
import type { ReportTable } from "../report-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { reportNow, reportScope } from "./report-filters";

const money = z.union([z.string(), z.number().transform(String)]).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/))
  .transform(countCents);
const person = z.object({ user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const name = (row: z.output<typeof person> | null) => row ? [row.user_fname, row.user_mname, row.user_lname].filter(Boolean).join(" ").trim() : "";
const ReportAmount = z.object({
  id: directusId, state: z.enum(["PENDING", "POSTED", "REJECTED", "VOID"]),
  payout_state: z.enum(["NOT_REQUIRED", "AWAITING", "CONFIRMED"]).nullable(), payout_amount: money.nullable(),
  snapshot_json: z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()])
    .pipe(z.object({ variance: money.nullish(), reimbursement: money.nullish() })),
});
const ReportRow = ReportAmount.extend({
  doc_no: z.string(), submitted_at: z.string(), fund_id: directusId,
  created_by: person.nullable(), approver_id: person.nullable(), decided_by: person.nullable(),
});
const Fund = z.object({ id: directusId, doc_no: z.string() });
const Cash = z.object({ replenishment_id: directusId, sum: z.object({ net_cash: money }) });
const Journal = z.object({ event_id: z.object({ replenishment_id: directusId }), journal_id: z.object({ je_no: z.string().nullable() }) });
const columns: ReportTable["columns"] = [
  { key: "document", label: "No.", kind: "text" }, { key: "date", label: "Date", kind: "text" },
  { key: "fund", label: "Fund", kind: "text" }, { key: "status", label: "Status", kind: "status" },
  { key: "preparedBy", label: "Prepared by", kind: "text" }, { key: "approver", label: "Approved by", kind: "text" },
  { key: "cashPaid", label: "Cash paid", kind: "money" }, { key: "variance", label: "Over/(short)", kind: "money" },
  { key: "requested", label: "Requested reimbursement", kind: "money" }, { key: "reimbursed", label: "Reimbursed", kind: "money" },
  { key: "journal", label: "Entry", kind: "text" },
];

export async function pettyCashReplenishmentReport(query: URLSearchParams, full: boolean, signal: AbortSignal): Promise<{ report: ReportTable; companyId: number | null }> {
  const { page, size, fundId, companyId, fundLabel, labels, dateFilter, hasDates } = await reportScope(query, full, signal);
  // The replenishment fund_id relation in Directus points to counts. Join the raw ID to funds.
  const companyFunds = fundId === null && companyId !== null ? await readAllPettyCashRows("petty_cash_funds", Fund, {
    fields: "id,doc_no", filter: JSON.stringify({ company_id: { _eq: companyId } }), sort: "id",
  }, signal) : null;
  const report: ReportTable = { kind: "reps", title: "Replenishments", columns, items: [], total: 0, page, pageSize: full ? 0 : size,
    totals: { cashPaid: "0.00", variance: "0.00", requested: "0.00", reimbursed: "0.00" },
    appliedFilters: { ...(fundLabel ? { Fund: fundLabel } : {}), ...labels },
    scope: "Fund and submission dates. Requested reimbursement is separate from cash actually reimbursed.", asOf: reportNow() };
  if (companyFunds?.length === 0) return { report, companyId };
  const filter = JSON.stringify({ state: { _in: ["PENDING", "POSTED", "REJECTED", "VOID"] },
    submitted_at: hasDates ? dateFilter : { _nnull: true },
    ...(fundId !== null ? { fund_id: { _eq: fundId } } : companyFunds ? { fund_id: { _in: companyFunds.map(fund => fund.id) } } : {}),
  });
  const amountFields = "id,state,snapshot_json,payout_state,payout_amount";
  const detailFields = amountFields + ",doc_no,submitted_at,fund_id," + ["created_by", "approver_id", "decided_by"]
    .flatMap(field => Object.keys(person.shape).map(key => field + "." + key)).join(",");
  const sort = "-submitted_at,-id";
  const rows = full ? await readAllPettyCashRows("petty_cash_replenishments", ReportRow, { fields: detailFields, filter, sort }, signal)
    : await readPettyCashRows("petty_cash_replenishments", ReportRow, { fields: detailFields, filter, sort, limit: String(size), offset: String((page - 1) * size) }, signal);
  const amounts = full ? rows : await readAllPettyCashRows("petty_cash_replenishments", ReportAmount, { fields: amountFields, filter, sort: "id" }, signal);
  const cash = new Map<number, bigint>();
  for (let offset = 0; offset < amounts.length; offset += 50) {
    const ids = amounts.slice(offset, offset + 50).map(row => row.id);
    const grouped = await readPettyCashRows("petty_cash_replenishment_items", Cash, { groupBy: "replenishment_id", "aggregate[sum]": "net_cash",
      filter: JSON.stringify({ replenishment_id: { _in: ids } }), limit: String(ids.length) }, signal);
    for (const line of grouped) cash.set(line.replenishment_id, line.sum.net_cash);
  }
  const fundLabels = new Map(companyFunds?.map(row => [row.id, row.doc_no]));
  const remainingFunds = [...new Set(rows.map(row => row.fund_id))].filter(id => !fundLabels.has(id));
  const entries = new Map<number, string | null>();
  for (let offset = 0; offset < Math.max(remainingFunds.length, rows.length); offset += 50) {
    const funds = remainingFunds.slice(offset, offset + 50);
    const ids = rows.slice(offset, offset + 50).map(row => row.id);
    const [foundFunds, journals] = await Promise.all([
      funds.length ? readPettyCashRows("petty_cash_funds", Fund, { fields: "id,doc_no", filter: JSON.stringify({ id: { _in: funds } }), limit: String(funds.length) }, signal) : [],
      ids.length ? readAllPettyCashRows("petty_cash_journal_links", Journal, { fields: "event_id.replenishment_id,journal_id.je_no", sort: "id",
        filter: JSON.stringify({ journal_role: { _eq: "ORIGINAL" }, event_id: { replenishment_id: { _in: ids } } }) }, signal) : [],
    ]);
    for (const fund of foundFunds) fundLabels.set(fund.id, fund.doc_no);
    for (const journal of journals) if (!entries.has(journal.event_id.replenishment_id)) entries.set(journal.event_id.replenishment_id, journal.journal_id.je_no);
  }
  const paid = (row: z.output<typeof ReportAmount>) => {
    if (row.state !== "POSTED" || row.payout_state === "AWAITING" || row.payout_state === "NOT_REQUIRED") return 0n;
    return row.payout_state === "CONFIRMED" ? row.payout_amount : row.snapshot_json.reimbursement ?? null;
  };
  const display = (amount: bigint | null | undefined) => amount == null ? null : countMoney(amount);
  report.items = rows.map(row => ({ id: row.id, document: row.doc_no, date: row.submitted_at.slice(0, 10),
    fund: fundLabels.get(row.fund_id) ?? null, status: row.payout_state === "AWAITING" ? "POSTED - AWAITING PAYOUT" : row.state, preparedBy: name(row.created_by), approver: name(row.decided_by ?? row.approver_id),
    cashPaid: countMoney(cash.get(row.id) ?? 0n), variance: display(row.snapshot_json.variance), requested: display(row.snapshot_json.reimbursement),
    reimbursed: display(paid(row)), journal: entries.get(row.id) ?? null }));
  report.total = amounts.length;
  if (full) report.pageSize = rows.length;
  report.totals = {
    cashPaid: countMoney([...cash.values()].reduce((total, amount) => total + amount, 0n)),
    variance: countMoney(amounts.reduce((total, row) => total + (row.snapshot_json.variance ?? 0n), 0n)),
    requested: countMoney(amounts.reduce((total, row) => total + (row.snapshot_json.reimbursement ?? 0n), 0n)),
    reimbursed: countMoney(amounts.reduce((total, row) => total + (paid(row) ?? 0n), 0n)),
  };
  return { report, companyId };
}
