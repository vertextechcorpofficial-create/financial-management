import "server-only";

import { z } from "zod";
import type { FundDetails, FundJournal, FundRecord } from "../fund-types";
import type { Page } from "../onboarding-types";
import { CHANGE_TYPES, type ApprovalRow } from "../master-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";

const Money = z.union([z.string(), z.number().transform(String)]).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/))
  .transform(value => { const [whole, fraction = ""] = value.split("."); return `${whole}.${fraction.padEnd(2, "0")}`; });
const Flag = z.union([z.boolean(), z.number(), z.string(), z.object({ type: z.literal("Buffer"), data: z.tuple([z.number()]) }), z.null()])
  .transform(value => value === true || value === 1 || value === "1" || (typeof value === "object" && value?.data[0] === 1));
const Reference = z.object({ id: directusId.nullish(), code: z.string().nullish(), name: z.string().nullish() })
  .transform(({ id, code, name }) => id == null ? null : ({ id, code: code ?? "", name: name ?? "" }));
function snapshot<T extends z.ZodType>(schema: T) {
  return z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()]).pipe(schema);
}
const Fund = z.object({
  id: directusId, doc_no: z.string(), name: z.string(), status: z.string(), approved_at: z.string().nullish(), approved_by: z.object({ user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() }).nullish(),
  imprest_amount: Money, per_voucher_limit: Money, approval_threshold: Money, expected_cash: Money,
  version: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), created_at: z.string(),
  policy_snapshot: snapshot(z.object({ branch: Reference.nullish(), department: Reference.nullish(), division: Reference.nullish(),
    custodian: Reference.nullish(), requestedBy: Reference.nullish() }).nullable()),
  account_snapshot: snapshot(Reference.nullable()),
  department_id: directusId.nullable(), custodian_id: directusId.nullable(),
  company_id: z.object({ company_id: directusId, company_code: z.string().nullable(), company_name: z.string().nullable(), status: z.string().nullable(), is_deleted: Flag }).nullable(),
});
const detailFields = "id,doc_no,name,status,imprest_amount,per_voucher_limit,approval_threshold,expected_cash,version,created_at,policy_snapshot,account_snapshot,department_id,custodian_id,approved_at,approved_by.user_id,approved_by.user_fname,approved_by.user_mname,approved_by.user_lname,company_id.company_id,company_id.company_code,company_id.company_name,company_id.status,company_id.is_deleted";
const MasterFund = Fund.extend({ created_timestamp_text: z.string(), name: z.string().nullable(),
  imprest_amount: Money.nullable(), per_voucher_limit: Money.nullable(), approval_threshold: Money.nullable() });
const masterFields = detailFields + ",created_timestamp_text";
const Held = z.object({ id: directusId, doc_no: z.string(), name: z.string() });
const History = z.object({ action: z.string(), reason: z.string().nullable(), occurred_at: z.string(), actor_user_id: z.object({
  user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable(),
}) });
const Movement = z.object({ movement_kind: z.string(), amount: Money, effective_date: z.string(), resulting_balance: Money });
const Person = z.object({ user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() }).nullable();
const Change = z.object({
  id: directusId, doc_no: z.string(), change_type: z.enum(["INCREASE", "DECREASE", "CUSTODIAN", "CLOSE"]),
  request_snapshot: snapshot(z.object({ docNo: z.string(), name: z.string(), imprest: Money })), requested_at: z.string(),
  requested_by: Person, new_custodian_id: Person, reason: z.string().nullable(), new_imprest: Money.nullable(),
});
const Event = z.object({
  id: directusId, event_kind: z.enum(["FUND_APPROVED", "FUND_REJECTED"]), occurred_at: z.string(),
  fund_id: z.object({ id: directusId, doc_no: z.string(), name: z.string(), imprest_amount: Money, created_at: z.string(), requested_by: Person, status: z.string() }),
  actor_user_id: z.object({ ...Person.unwrap().shape, user_id: directusId }),
});
const eventFields = "id,event_kind,occurred_at,fund_id.id,fund_id.doc_no,fund_id.name,fund_id.imprest_amount,fund_id.created_at,fund_id.status,fund_id.requested_by.user_fname,fund_id.requested_by.user_mname,fund_id.requested_by.user_lname,actor_user_id.user_id,actor_user_id.user_fname,actor_user_id.user_mname,actor_user_id.user_lname";
const Journal = z.object({ event_id: directusId, journal_id: z.object({ id: directusId, je_no: z.string() }), accounting_date: z.string(), amount: Money });
const AuditReason = z.object({ event_id: directusId, reason: z.string().nullable() });
const decisionKinds = ["FUND_APPROVED", "FUND_REJECTED"];
const person = (user: z.output<typeof Person> | undefined) => [user?.user_fname, user?.user_mname, user?.user_lname].filter(Boolean).join(" ").trim();
const Count = z.object({ count: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) });
const DateFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });

function record(row: z.output<typeof Fund>): FundRecord {
  const policy = row.policy_snapshot;
  const company = row.company_id;
  return {
    id: String(row.id), docNo: row.doc_no, name: row.name, status: row.status, imprestAmount: row.imprest_amount,
    perVoucherLimit: row.per_voucher_limit, approvalThreshold: row.approval_threshold, expectedCash: row.expected_cash,
    version: row.version, createdAt: row.created_at, branch: policy?.branch ?? null, department: policy?.department ?? null,
    division: policy?.division ?? null, custodian: policy?.custodian ?? null, requestedBy: policy?.requestedBy ?? null,
    fundAccount: row.account_snapshot,
    company: company ? { id: company.company_id, code: company.company_code ?? "", name: company.company_name ?? "" } : null,
    approvedAmount: row.approved_at ? row.imprest_amount : null, approvedAt: row.approved_at ?? null,
    approvedBy: row.approved_by ? { id: row.approved_by.user_id, code: String(row.approved_by.user_id), name: person(row.approved_by) } : null,
    decision: null,
  };
}

export async function pendingFundQueue(search: string, page: number, pageSize: number, signal: AbortSignal): Promise<Page<FundRecord>> {
  const filter = JSON.stringify({ status: { _eq: "PENDING" }, ...(search ? { _or: [
    { doc_no: { _icontains: search } }, { name: { _icontains: search } },
  ] } : {}) });
  const [rows, [total]] = await Promise.all([
    readPettyCashRows("petty_cash_funds", Fund, { fields: detailFields, filter, sort: "created_at,id",
      limit: String(pageSize), offset: String((page - 1) * pageSize) }, signal),
    readPettyCashRows("petty_cash_funds", Count, { filter, "aggregate[count]": "*" }, signal),
  ]);
  return { items: rows.map(record), page, pageSize, total: total.count };
}

function localTimestamp(value: string) {
  const [date, fraction = ""] = value.replace(" ", "T").split(".");
  const significant = fraction.replace(/0+$/, "");
  return significant ? `${date}.${significant.padEnd(significant.length > 3 ? 6 : 3, "0")}` : date.replace(/:00$/, "");
}

function masterFundRecord(row: z.output<typeof MasterFund>) {
  const fund = record({ ...row, name: row.name ?? "", imprest_amount: row.imprest_amount ?? "0.00",
    per_voucher_limit: row.per_voucher_limit ?? "0.00", approval_threshold: row.approval_threshold ?? "0.00",
    created_at: localTimestamp(row.created_timestamp_text) });
  return { ...fund, imprestAmount: row.imprest_amount, perVoucherLimit: row.per_voucher_limit,
    approvalThreshold: row.approval_threshold, approvedAmount: row.approved_at ? row.imprest_amount : null,
    approvedAt: fund.approvedAt ? localTimestamp(fund.approvedAt) : null };
}

export async function masterFundList(status: string, search: string, page: number, pageSize: number, signal: AbortSignal): Promise<Page<ReturnType<typeof masterFundRecord>>> {
  const literal = search.replace(/[\\%_]/g, "\\$&");
  const filter = JSON.stringify({ status: status === "ALL" ? { _nin: ["DRAFT", "DELETED"] } : { _eq: status },
    ...(literal ? { _or: [{ doc_no: { _icontains: literal } }, { name: { _icontains: literal } }] } : {}) });
  const [rows, [total]] = await Promise.all([
    readPettyCashRows("petty_cash_funds", MasterFund, { fields: masterFields, filter, sort: "-id",
      limit: String(pageSize), offset: String((page - 1) * pageSize) }, signal),
    readPettyCashRows("petty_cash_funds", Count, { filter, "aggregate[count]": "*" }, signal),
  ]);
  return { items: rows.map(masterFundRecord), page, pageSize, total: total.count };
}

export async function masterFundDetails(id: string, signal: AbortSignal, canViewJournal: boolean) {
  const [row] = await readPettyCashRows("petty_cash_funds", MasterFund, {
    fields: masterFields, filter: JSON.stringify({ id: { _eq: id }, status: { _neq: "DELETED" } }), limit: "1",
  }, signal);
  if (!row) return null;
  const fund_id = { _eq: id };
  const [history, movements, [link]] = await Promise.all([
    readAllPettyCashRows("petty_cash_audit_events", History.omit({ occurred_at: true }).extend({ audit_timestamp_text: z.string() }), {
      fields: "action,reason,audit_timestamp_text,actor_user_id.user_id,actor_user_id.user_fname,actor_user_id.user_mname,actor_user_id.user_lname",
      filter: JSON.stringify({ event_id: { fund_id } }), sort: "id",
    }, signal),
    readAllPettyCashRows("petty_cash_cash_movements", Movement, {
      fields: "movement_kind,amount,effective_date,resulting_balance", filter: JSON.stringify({ fund_id }), sort: "id",
    }, signal),
    readPettyCashRows("petty_cash_journal_links", Journal.omit({ event_id: true }), {
      fields: "journal_id.id,journal_id.je_no,accounting_date,amount",
      filter: JSON.stringify({ event_id: { fund_id, event_kind: { _eq: "FUND_APPROVED" } }, journal_role: { _eq: "ORIGINAL" } }),
      sort: "id", limit: "1",
    }, signal),
  ]);
  return {
    fund: masterFundRecord(row), canDecide: false, decisionBlocker: null, canViewJournal, preview: null, custodianActiveFunds: [],
    journal: link ? { id: link.journal_id.id, number: link.journal_id.je_no, accountingDate: link.accounting_date, amount: link.amount } : null,
    history: history.map(({ action, reason, audit_timestamp_text, actor_user_id: actor }) => ({
      action, reason, occurredAt: localTimestamp(audit_timestamp_text), actorId: actor.user_id, actorName: person(actor),
    })),
    movements: movements.map(item => ({ kind: item.movement_kind, amount: item.amount, effectiveDate: item.effective_date, resultingBalance: item.resulting_balance })),
  };
}

export type ApprovalFilters = {
  queue: "pending" | "decided"; page: number; pageSize: number; search: string;
  type: string; status: string; dateField: "requested" | "decided"; dateFrom: string; dateTo: string;
};

function dateFilter(filters: ApprovalFilters) {
  return {
    ...(filters.dateFrom ? { _gte: filters.dateFrom + "T00:00:00" } : {}),
    ...(filters.dateTo ? { _lt: new Date(Date.parse(filters.dateTo) + 86_400_000).toISOString().slice(0, 10) + "T00:00:00" } : {}),
  };
}

const ChangeQueue = Change.extend({
  state: z.enum(["PENDING", "APPROVED", "REJECTED"]), decided_by: Person, decided_at: z.string().nullable(),
  remarks: z.string().nullable(), decision_snapshot: snapshot(z.object({ journal: z.string().nullish() }).nullable()),
});
const peopleFields = ["user_fname", "user_mname", "user_lname"];
const changeFields = ["id,doc_no,change_type,request_snapshot,requested_at,reason,new_imprest,state,decided_at,remarks,decision_snapshot",
  ...["requested_by", "new_custodian_id", "decided_by"].flatMap(field => peopleFields.map(name => field + "." + name))].join(",");

export async function approvalQueue(filters: ApprovalFilters, signal: AbortSignal): Promise<Page<ApprovalRow>> {
  const { queue, page, pageSize, search, type, status, dateField } = filters;
  const pending = queue === "pending";
  const range = dateFilter(filters);
  const dateColumn = dateField === "requested" ? "requested_at" : "decided_at";
  const changeQuery = {
    fields: changeFields, sort: pending ? "requested_at,id" : "-" + dateColumn + ",id",
    filter: JSON.stringify({ state: pending ? { _eq: "PENDING" } : status === "ALL" ? { _in: ["APPROVED", "REJECTED"] } : { _eq: status },
      ...(type === "ALL" ? {} : { change_type: { _eq: type } }),
      ...(Object.keys(range).length ? { [dateColumn]: range } : {}) }),
  };
  const fundQuery = {
    fields: "id,doc_no,name,imprest_amount,created_at,requested_by.user_fname,requested_by.user_mname,requested_by.user_lname",
    sort: "created_at,id",
    filter: JSON.stringify({ status: { _eq: "PENDING" }, ...(Object.keys(range).length ? { created_at: range } : {}) }),
  };
  const DraftRow = Event.shape.fund_id.omit({ status: true });
  const includesFund = type === "NEW" || type === "ALL";
  const offset = (page - 1) * pageSize;
  const end = offset + pageSize;
  const [fundCount, changeCount] = !search && pending ? await Promise.all([
    includesFund ? readPettyCashRows("petty_cash_funds", Count, { filter: fundQuery.filter, "aggregate[count]": "*" }, signal).then(rows => rows[0].count) : 0,
    type !== "NEW" ? readPettyCashRows("petty_cash_fund_changes", Count, { filter: changeQuery.filter, "aggregate[count]": "*" }, signal).then(rows => rows[0].count) : 0,
  ]) : [null, null];
  const pendingTotal = fundCount !== null && changeCount !== null ? fundCount + changeCount : null;
  if (pendingTotal !== null && offset >= pendingTotal) return { items: [], page, pageSize, total: pendingTotal };
  const max = pendingTotal === null ? Infinity : end;
  const [funds, changes, events] = await Promise.all([
    pending && includesFund ? readAllPettyCashRows("petty_cash_funds", DraftRow, fundQuery, signal, max) : [],
    type !== "NEW" ? readAllPettyCashRows("petty_cash_fund_changes", ChangeQueue, changeQuery, signal, max) : [],
    !pending && includesFund ? decidedEvents(signal) : [],
  ]);
  const fundInfo = (row: z.output<typeof DraftRow>) => ({
    kind: "FUND" as const, id: String(row.id), docNo: row.doc_no, type: "New fund",
    fund: row.doc_no + " - " + row.name, detail: row.imprest_amount + " imprest",
    requestedBy: person(row.requested_by), requestedAt: row.created_at,
  });
  const eventIds = new Map(events.map(event => [String(event.fund_id.id), event.id]));
  const items: ApprovalRow[] = [
    ...funds.map(row => ({ ...fundInfo(row), state: "PENDING", decidedBy: "", decidedAt: "", remarks: "", journal: "" })),
    ...events.map(event => ({ ...fundInfo(event.fund_id), state: event.fund_id.status === "REJECTED" ? "REJECTED" : "APPROVED",
      decidedBy: person(event.actor_user_id), decidedAt: event.occurred_at, remarks: "", journal: "" })),
    ...changes.map(row => ({ kind: "CHANGE" as const, id: String(row.id), docNo: row.doc_no, type: CHANGE_TYPES[row.change_type],
      fund: row.request_snapshot.docNo + " - " + row.request_snapshot.name,
      detail: row.new_imprest === null ? person(row.new_custodian_id) || row.reason || "" : row.request_snapshot.imprest + " -> " + row.new_imprest,
      requestedBy: person(row.requested_by), requestedAt: row.requested_at, state: row.state,
      decidedBy: person(row.decided_by), decidedAt: row.decided_at ?? "", remarks: row.remarks ?? "", journal: row.decision_snapshot?.journal ?? "" })),
  ].filter(row => {
    const day = (dateField === "requested" ? row.requestedAt : row.decidedAt).slice(0, 10);
    return (status === "ALL" || status === row.state) && (!filters.dateFrom || day >= filters.dateFrom) && (!filters.dateTo || day <= filters.dateTo)
      && (!search || [row.docNo, row.fund, row.requestedBy, row.decidedBy].some(value => searchable(value).includes(searchable(search))));
  });
  const field = dateField === "requested" ? "requestedAt" : "decidedAt";
  items.sort((a, b) => (pending ? 1 : -1) * a[field].localeCompare(b[field]) || a.kind.localeCompare(b.kind) || Number(a.id) - Number(b.id));
  const selected = items.slice(offset, end);
  const metadata = await decisionMetadata(selected.flatMap(row => row.kind === "FUND" && eventIds.has(row.id) ? [eventIds.get(row.id)!] : []), signal);
  for (const row of selected) {
    const id = row.kind === "FUND" ? eventIds.get(row.id) : undefined;
    if (id === undefined) continue;
    const journal = metadata.journals.get(id);
    row.journal = journal?.number ?? "";
    row.remarks = metadata.reasons.get(id) ?? "";
    if (journal) row.detail = journal.amount + " imprest";
  }
  return { items: selected, page, pageSize, total: pendingTotal ?? items.length };
}

function searchable(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

async function decidedEvents(signal: AbortSignal) {
  const events = await readAllPettyCashRows("petty_cash_events", Event, {
    fields: eventFields, sort: "-id",
    filter: JSON.stringify({ event_kind: { _in: decisionKinds }, fund_id: { status: { _in: ["ACTIVE", "REJECTED", "CLOSED"] } } }),
  }, signal);
  const latest = new Map<number, z.output<typeof Event>>();
  for (const event of events) if (!latest.has(event.fund_id.id)) latest.set(event.fund_id.id, event);
  return [...latest.values()];
}

export async function decidedFundQueue(search: string, page: number, pageSize: number, signal: AbortSignal, canViewJournal: boolean): Promise<Page<FundRecord>> {
  const needle = searchable(search);
  const events = (await decidedEvents(signal))
    .filter(event => [event.fund_id.name, event.fund_id.doc_no].some(value => searchable(value).includes(needle)))
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.id - a.id);
  const selected = events.slice((page - 1) * pageSize, page * pageSize);
  if (!selected.length) return { items: [], page, pageSize, total: events.length };
  const [funds, { journals, reasons }] = await Promise.all([
    readPettyCashRows("petty_cash_funds", Fund, {
      fields: detailFields, filter: JSON.stringify({ id: { _in: selected.map(event => event.fund_id.id) } }), limit: String(pageSize),
    }, signal),
    decisionMetadata(selected.map(event => event.id), signal),
  ]);
  const indexed = new Map(funds.map(fund => [fund.id, fund]));
  return { items: selected.flatMap(event => {
    const row = indexed.get(event.fund_id.id);
    if (!row) return [];
    const actor = event.actor_user_id;
    return [{ ...record(row), decision: {
      status: event.event_kind === "FUND_APPROVED" ? "APPROVED" as const : "REJECTED" as const,
      decidedBy: { id: actor.user_id, code: String(actor.user_id), name: person(actor) }, decidedAt: event.occurred_at,
      remarks: reasons.get(event.id) ?? "", journal: journals.get(event.id) ?? null, canViewJournal,
    } }];
  }), page, pageSize, total: events.length };
}

export async function fundReview(id: string, signal: AbortSignal, canViewJournal = false): Promise<FundDetails | null> {
  const [row] = await readPettyCashRows("petty_cash_funds", Fund, {
    fields: detailFields, filter: JSON.stringify({ id: { _eq: id }, status: { _neq: "DELETED" } }), limit: "1",
  }, signal);
  if (!row) return null;
  const fund = record(row);
  const fundId = JSON.stringify({ fund_id: { _eq: id } });
  const pending = fund.status === "PENDING";
  const [history, movements, held, [cutoff], departmentConflicts, [approval]] = await Promise.all([
    readAllPettyCashRows("petty_cash_audit_events", History, {
      fields: "action,reason,occurred_at,actor_user_id.user_id,actor_user_id.user_fname,actor_user_id.user_mname,actor_user_id.user_lname",
      filter: JSON.stringify({ event_id: { fund_id: { _eq: id } } }), sort: "id",
    }, signal),
    readAllPettyCashRows("petty_cash_cash_movements", Movement, {
      fields: "movement_kind,amount,effective_date,resulting_balance", filter: fundId, sort: "id",
    }, signal),
    row.custodian_id ? readAllPettyCashRows("petty_cash_funds", Held, {
      fields: "id,doc_no,name", filter: JSON.stringify({ status: { _eq: "ACTIVE" }, custodian_id: { _eq: row.custodian_id }, id: { _neq: id } }), sort: "doc_no,id",
    }, signal) : [],
    pending ? readPettyCashRows("adjusting_entry_settings", z.object({ closed_through_date: z.string().nullable() }), {
      fields: "closed_through_date", filter: JSON.stringify({ id: { _eq: 1 } }), limit: "1",
    }, signal) : [],
    pending && row.department_id ? readPettyCashRows("petty_cash_funds", z.object({ id: directusId }), {
      fields: "id", filter: JSON.stringify({ department_id: { _eq: row.department_id }, id: { _neq: id }, status: { _in: ["DRAFT", "PENDING", "ACTIVE"] } }), limit: "1",
    }, signal) : [],
    pending ? [] : readPettyCashRows("petty_cash_events", Event, {
      fields: eventFields, filter: JSON.stringify({ fund_id: { _eq: id }, event_kind: { _eq: "FUND_APPROVED" } }), sort: "-id", limit: "1",
    }, signal),
  ]);
  const journal = approval ? (await decisionMetadata([approval.id], signal)).journals.get(approval.id) ?? null : null;
  if (journal) fund.imprestAmount = journal.amount;
  const accountingDate = DateFormatter.format(new Date());
  const blockers = [{ code: "ACCOUNT_UNSUITABLE", field: "fundingAccountId", message: "Select a valid funding cash/bank account before approval." }];
  if (row.company_id?.status !== "ACTIVE" || row.company_id.is_deleted)
    blockers.push({ code: "COMPANY_UNAVAILABLE", field: "companyId", message: "Choose an active company before approving the fund." });
  if (departmentConflicts.length)
    blockers.push({ code: "DEPARTMENT_FUND_EXISTS", field: "departmentId", message: "This department already has a fund." });
  if (!cutoff) blockers.push({ code: "PERIOD_UNCONFIGURED", field: "accountingDate", message: "The shared accounting cutoff has not been configured." });
  else if (cutoff.closed_through_date && accountingDate <= cutoff.closed_through_date.slice(0, 10))
    blockers.push({ code: "PERIOD_CLOSED", field: "accountingDate", message: "Today's Manila accounting date is in a closed period." });
  const [imprest, limit, threshold, expected] = [fund.imprestAmount, fund.perVoucherLimit, fund.approvalThreshold, fund.expectedCash]
    .map(amount => BigInt(amount.replace(".", "")));
  if (threshold <= 0n || threshold > limit || limit > imprest || expected !== 0n)
    blockers.push({ code: "FUND_INVALID", field: "imprestAmount", message: "The Pending fund must have valid limits and no existing cash." });
  return {
    fund, canDecide: pending, decisionBlocker: null, canViewJournal, journal,
    // The selected-account preview is issued by the current posting owner.
    preview: pending ? { accountingDate, digest: "", ready: false, lines: [], blockers } : null,
    history: history.map(({ action, reason, occurred_at, actor_user_id: actor }) => ({
      action, reason, occurredAt: occurred_at, actorId: actor.user_id,
      actorName: [actor.user_fname, actor.user_mname, actor.user_lname].filter(Boolean).join(" ").trim(),
    })),
    movements: movements.map(item => ({ kind: item.movement_kind, amount: item.amount, effectiveDate: item.effective_date, resultingBalance: item.resulting_balance })),
    custodianActiveFunds: held.map(item => ({ id: String(item.id), docNo: item.doc_no, name: item.name })),
  };
}

async function decisionMetadata(eventIds: number[], signal: AbortSignal) {
  const journals = new Map<number, FundJournal>();
  const reasons = new Map<number, string>();
  for (let offset = 0; offset < eventIds.length; offset += 50) {
    const event_id = { _in: eventIds.slice(offset, offset + 50) };
    const [links, audit] = await Promise.all([
      readPettyCashRows("petty_cash_journal_links", Journal, {
        fields: "event_id,journal_id.id,journal_id.je_no,accounting_date,amount",
        filter: JSON.stringify({ event_id, journal_role: { _eq: "ORIGINAL" } }), limit: "50",
      }, signal),
      readPettyCashRows("petty_cash_audit_events", AuditReason, {
        fields: "event_id,reason", filter: JSON.stringify({ event_id }), limit: "50",
      }, signal),
    ]);
    for (const link of links) journals.set(link.event_id, {
      id: link.journal_id.id, number: link.journal_id.je_no, accountingDate: link.accounting_date, amount: link.amount,
    });
    for (const item of audit) reasons.set(item.event_id, item.reason ?? "");
  }
  return { journals, reasons };
}
