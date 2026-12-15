import "server-only";

import { z } from "zod";
import type { Page } from "../onboarding-types";
import type { VoucherApprovalRow, VoucherDecision } from "../voucher-approval-types";
import type { VoucherOperations } from "../voucher-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { disbursementFunds, VoucherDecisionAudit, voucherDecisionFields, voucherDecisionFromAudit, voucherTimestamp, voucherWorkflow } from "./voucher-reads";
import { pettyCashCompany } from "../../server/company-identity";
import { reportNow } from "./report-filters";

const Count = z.object({ count: z.coerce.number().int().nonnegative() });
const Key = z.object({ id: directusId });
const Money = z.union([z.string(), z.number().transform(String)]).transform(value => countMoney(countCents(value)));
const DateValue = z.iso.date();
const Search = z.object({
  search: z.string().trim().max(200), page: directusId.pipe(z.number().max(2_147_483_647)), pageSize: directusId.pipe(z.number().max(50)),
  fundId: directusId.nullable(), from: DateValue.nullable(), to: DateValue.nullable(),
});
const voucherStates = ["DRAFT", "FOR_APPROVAL", "UNREPLENISHED", "SUBMITTED", "REPLENISHED", "REJECTED", "VOID"] as const;
const invalid = (message: string) => new FundCommandError(400, "INVALID_REQUEST", message);
const contains = (term: string) => ({ _icontains: term.replace(/[\\%_]/g, "\\$&") });

function filters(query: URLSearchParams) {
  const parsed = Search.safeParse({ search: query.get("search") ?? "", page: query.get("page") || "1", pageSize: query.get("pageSize") || "25",
    fundId: query.get("fundId") || null, from: query.get("dateFrom") || null, to: query.get("dateTo") || null });
  if (!parsed.success) throw invalid("Use a valid search and page (at most 50 rows).");
  if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) throw invalid("From must be on or before To.");
  const { page, pageSize, from, to } = parsed.data;
  const date = { ...(from ? { _gte: from } : {}), ...(to ? { _lte: to } : {}) };
  return { ...parsed.data, date, hasDate: Boolean(from || to), limit: String(pageSize), offset: String((page - 1) * pageSize) };
}

function revisionConditions(input: ReturnType<typeof filters>, pending: boolean) {
  return { ...(input.hasDate ? { voucher_date: input.date } : {}), ...(pending ? { revision_state: { _eq: "PENDING" } } : {}) };
}

function voucherFilter(input: ReturnType<typeof filters>, pending: boolean, state = "ALL", matchedReceiptRevisions?: number[]) {
  const conditions = revisionConditions(input, pending);
  const revisionFilter = (value: Record<string, unknown>) => pending
    ? { _or: [{ pending_revision_id: value }, { _and: [{ pending_revision_id: { _null: true } }, { current_revision_id: value }] }] }
    : { current_revision_id: value };
  const clauses: Record<string, unknown>[] = [];
  if (input.fundId !== null) clauses.push({ fund_id: { _eq: input.fundId } });
  if (pending) clauses.push({ state: { _in: ["FOR_APPROVAL", "UNREPLENISHED"] }, accrued: { _eq: false } });
  else clauses.push({ state: state === "ALL" ? { _neq: "DISCARDED" } : { _eq: state } });
  if (pending || input.hasDate) clauses.push(revisionFilter(conditions));
  if (input.search) {
    const term = contains(input.search);
    const receipt = matchedReceiptRevisions === undefined ? [revisionFilter({ search_receipts: term })]
      : matchedReceiptRevisions.length ? [revisionFilter({ id: { _in: matchedReceiptRevisions } })] : [];
    clauses.push({ _or: [
      { doc_no: term }, { fund_id: { doc_no: term } }, { fund_id: { name: term } },
      ...["search_payee", "particulars"].map(key => revisionFilter({ [key]: term })), ...receipt,
    ] });
  }
  return JSON.stringify({ _and: clauses });
}

async function selectedWorkflows(ids: z.output<typeof Key>[], approvals: boolean, signal: AbortSignal) {
  const items: VoucherOperations[] = [];
  // Only load review details for selected records. Cap concurrent requests to the shared data service.
  for (let offset = 0; offset < ids.length; offset += 3) {
    const rows = await Promise.all(ids.slice(offset, offset + 3).map(row => voucherWorkflow(String(row.id), approvals, signal)));
    for (const row of rows) if (row) items.push(row);
  }
  return items;
}

export async function voucherRegister(query: URLSearchParams, approvals: boolean, signal: AbortSignal): Promise<Page<VoucherOperations>> {
  const input = filters(query);
  const status = approvals ? "ALL" : (query.get("status") ?? "ALL").trim().toUpperCase();
  if (status !== "ALL" && !voucherStates.includes(status as typeof voucherStates[number])) throw invalid("Select a valid voucher status.");
  if (!approvals) {
    if (input.fundId === null) throw invalid("Select a fund.");
    const [fund] = await readPettyCashRows("petty_cash_funds", Key, {
      fields: "id", limit: "1", filter: JSON.stringify({ id: { _eq: input.fundId } }),
    }, signal);
    if (!fund) throw new FundCommandError(404, "NOT_FOUND", "Fund not found.");
  }
  const { page, pageSize, limit, offset } = input;
  let receiptRevisions: number[] | undefined;
  // Search actual receipt lines when JSON punctuation could match the projection's delimiters.
  if (/["\\\[\],]/.test(input.search)) {
    const receipts = await readAllPettyCashRows("petty_cash_voucher_lines", z.object({ revision_id: directusId }), {
      fields: "revision_id", sort: "id",
      filter: JSON.stringify({ active: { _eq: true }, receipt_no: contains(input.search),
        ...(!approvals && input.fundId !== null ? { revision_id: { voucher_id: { fund_id: { _eq: input.fundId } } } } : {}) }),
    }, signal);
    receiptRevisions = [...new Set(receipts.map(row => row.revision_id))];
  }
  const filter = voucherFilter(approvals ? { ...input, fundId: null, hasDate: false } : input, approvals, status, receiptRevisions);
  const [ids, [meta]] = await Promise.all([
    readPettyCashRows("petty_cash_vouchers", Key, { fields: "id", filter, limit, offset,
      sort: approvals ? "updated_timestamp_text,id" : "-updated_timestamp_text,-id",
    }, signal),
    readPettyCashRows("petty_cash_vouchers", Count, { filter, "aggregate[count]": "*" }, signal),
  ]);
  return { items: await selectedWorkflows(ids, approvals, signal), total: meta.count, page, pageSize };
}

export async function voucherPrintList(query: URLSearchParams, preparedBy: string, signal: AbortSignal) {
  const parsed = directusId.safeParse(query.get("fundId"));
  if (!parsed.success) throw invalid("Select a fund.");
  const fundId = parsed.data;
  const [fund] = await disbursementFunds(signal, fundId);
  if (!fund) throw new FundCommandError(404, "NOT_FOUND", "Active fund not found.");
  const { company } = await pettyCashCompany({ fundId }, signal);
  if (!company) throw new FundCommandError(409, "CONFLICT", "Assign a company to the fund before printing a new voucher list.");
  const ids = await readAllPettyCashRows("petty_cash_vouchers", Key, { fields: "id", sort: "id",
    filter: JSON.stringify({ fund_id: { _eq: fundId }, state: { _in: ["UNREPLENISHED", "SUBMITTED"] } }),
  }, signal);
  return { fund, vouchers: await selectedWorkflows(ids, false, signal), company, asOf: reportNow().slice(0, 10), preparedBy };
}

const Preparer = z.object({ user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const PendingRevision = z.object({ revision_no: z.coerce.number().int(), voucher_date: DateValue, search_payee: z.string(),
  particulars: z.string(), gross: Money, net_cash: Money, prepared_by: Preparer.nullable() });
const Pending = z.object({ id: directusId, doc_no: z.string(), paid_net_cash: Money,
  fund_id: z.object({ id: directusId, doc_no: z.string(), name: z.string() }),
  current_revision_id: PendingRevision, pending_revision_id: PendingRevision.nullable(),
});
const prepared = (value: z.output<typeof Preparer> | null) => [value?.user_fname, value?.user_mname, value?.user_lname].filter(Boolean).join(" ").trim();
const pendingRevisionFields = ["revision_no", "voucher_date", "search_payee", "particulars", "gross", "net_cash",
  "prepared_by.user_fname", "prepared_by.user_mname", "prepared_by.user_lname"];

async function pendingApprovals(input: ReturnType<typeof filters>, signal: AbortSignal): Promise<Page<VoucherApprovalRow>> {
  const { page, pageSize } = input;
  const options = { filter: voucherFilter(input, true), sort: "id" };
  const ids = await readAllPettyCashRows("petty_cash_vouchers", Key, { ...options, fields: "id" }, signal);
  const submitted = new Map<number, string>();
  for (let offset = 0; offset < ids.length; offset += 50) {
    const events = await readAllPettyCashRows("petty_cash_events",
      z.object({ voucher_id: directusId, occurred_timestamp_text: z.string() }), {
        fields: "voucher_id,occurred_timestamp_text", sort: "-occurred_timestamp_text,-id",
        filter: JSON.stringify({ voucher_id: { _in: ids.slice(offset, offset + 50).map(row => row.id) }, event_kind: { _eq: "VOUCHER_FINALIZED" } }),
      }, signal);
    for (const event of events) if (!submitted.has(event.voucher_id)) submitted.set(event.voucher_id, event.occurred_timestamp_text);
  }
  const order = ids.sort((a, b) => (submitted.get(a.id) ?? "").localeCompare(submitted.get(b.id) ?? "") || a.id - b.id);
  const start = (page - 1) * pageSize, selected = order.slice(start, start + pageSize).map(row => row.id);
  const rows = selected.length ? await readPettyCashRows("petty_cash_vouchers", Pending, {
    fields: ["id", "doc_no", "paid_net_cash", "fund_id.id", "fund_id.doc_no", "fund_id.name",
      ...["current_revision_id", "pending_revision_id"].flatMap(key => pendingRevisionFields.map(field => key + "." + field))].join(","),
    limit: String(selected.length), filter: JSON.stringify({ _and: [JSON.parse(options.filter), { id: { _in: selected } }] }),
  }, signal) : [];
  const indexed = new Map(rows.map(row => [row.id, row]));
  return { page, pageSize, total: ids.length, items: selected.flatMap(id => {
    const row = indexed.get(id);
    if (!row) return [];
    const target = row.pending_revision_id ?? row.current_revision_id;
    return [{ voucherId: id, docNo: row.doc_no, fundId: row.fund_id.id, fundDocNo: row.fund_id.doc_no, fundName: row.fund_id.name,
      revision: target.revision_no, correction: row.pending_revision_id !== null, date: target.voucher_date, payee: target.search_payee,
      particulars: target.particulars, preparedBy: prepared(target.prepared_by), submittedAt: voucherTimestamp(submitted.get(id) ?? null),
      gross: target.gross, paidNetCash: row.paid_net_cash, cashDelta: countMoney(countCents(target.net_cash) - countCents(row.paid_net_cash)),
      decisionId: null, decision: "PENDING", decidedAt: "", decidedBy: "", reason: "",
    }];
  }) };
}

function decisionRow(decision: VoucherDecision): VoucherApprovalRow {
  const value = decision.before, target = value.proposed ?? value.effective;
  return { voucherId: value.voucher.id, docNo: value.voucher.docNo, fundId: value.voucher.fundId, fundDocNo: value.fundDocNo,
    fundName: value.fundName, revision: target.number, correction: value.proposed !== null, date: target.saved.date,
    payee: target.saved.payee.name, particulars: target.saved.particulars, preparedBy: target.preparedBy, submittedAt: "",
    gross: target.saved.totals.gross, paidNetCash: value.paidNetCash, cashDelta: countMoney(-countCents(decision.cashMovement)),
    decisionId: decision.eventId, decision: decision.decision, decidedAt: decision.decidedAt, decidedBy: decision.decidedBy, reason: decision.reason,
  };
}

export async function voucherApprovalQueue(query: URLSearchParams, signal: AbortSignal): Promise<Page<VoucherApprovalRow>> {
  const input = filters(query);
  const queue = query.get("queue") || "pending", outcome = (query.get("decision") || "ALL").toUpperCase();
  if (!["pending", "decided"].includes(queue)) throw invalid("Select a valid approval queue.");
  if (!["ALL", "APPROVED", "REJECTED"].includes(outcome)) throw invalid("Select a valid decision.");
  if (queue === "pending") return pendingApprovals(input, signal);
  const { page, pageSize, limit, offset } = input;
  const term = contains(input.search);
  const filter = JSON.stringify({
    event_id: { voucher_id: { _nnull: true, ...(input.fundId !== null ? { fund_id: { _eq: input.fundId } } : {}) } },
    action: outcome === "ALL" ? { _in: ["VOUCHER_APPROVED", "VOUCHER_REJECTED"] } : { _eq: "VOUCHER_" + outcome },
    ...(input.hasDate ? { occurred_at: {
      ...(input.from ? { _gte: input.from + "T00:00:00" } : {}),
      ...(input.to ? { _lt: new Date(Date.parse(input.to) + 86_400_000).toISOString().slice(0, 10) + "T00:00:00" } : {}),
    } } : {}),
    ...(input.search ? { _or: [
      { event_id: { voucher_id: { doc_no: term } } }, { event_id: { voucher_id: { fund_id: { doc_no: term } } } },
      { event_id: { voucher_id: { fund_id: { name: term } } } }, { voucher_search_payee: term },
      { voucher_search_particulars: term }, { voucher_search_receipts: term },
    ] } : {}),
  });
  const [rows, [meta]] = await Promise.all([
    readPettyCashRows("petty_cash_audit_events", VoucherDecisionAudit, { fields: voucherDecisionFields, filter, limit, offset,
      sort: "-audit_timestamp_text,-event_id", }, signal),
    readPettyCashRows("petty_cash_audit_events", Count, { filter, "aggregate[count]": "*" }, signal),
  ]);
  return { page, pageSize, total: meta.count, items: rows.map(row => decisionRow(voucherDecisionFromAudit(row))) };
}
