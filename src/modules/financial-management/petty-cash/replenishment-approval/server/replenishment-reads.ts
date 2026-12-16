import "server-only";

import { z } from "zod";
import type { Page } from "../onboarding-types";
import type { PettyCashAccrual, ReplenishmentApprovalRow, ReplenishmentFile, ReplenishmentFund, ReplenishmentJournal, ReplenishmentPreview, ReplenishmentRequest, ReplenishmentReview } from "../replenishment-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashFileIds, readPettyCashRows } from "../../server/directus";
import { pettyCashDateRange, ReportFilterError } from "./report-filters";

const Person = z.object({ user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const personFields = (field: string) => Object.keys(Person.shape).map(key => field + "." + key).join(",");
const name = (value: z.output<typeof Person> | null) => value ? [value.user_fname, value.user_mname, value.user_lname].filter(Boolean).join(" ").trim() : "";
export function replenishmentTimestamp(value: string) {
  const [base, fraction = ""] = value.replace(" ", "T").split(".");
  if (!Number(fraction)) return base.endsWith(":00") ? base.slice(0, -3) : base;
  return base + "." + (fraction.endsWith("000") ? fraction.slice(0, 3) : fraction);
}
const Money = z.union([z.string(), z.number().transform(String)]).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/))
  .transform(value => countMoney(countCents(value)));
const Fund = z.object({ id: directusId, doc_no: z.string(), name: z.string(), imprest_amount: Money, expected_cash: Money,
  version: z.coerce.number().int().nonnegative(), custodian_id: Person.nullable() });
const Accrual = z.object({ id: directusId, amount: Money, period_end: z.string(), reversal_date: z.string(), created_by: Person.nullable(),
  snapshot_json: z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()])
    .pipe(z.object({ vouchers: z.array(z.object({ docNo: z.string() })) })),
});
const Entry = z.object({ journal_role: z.enum(["ORIGINAL", "REVERSAL"]), event_id: z.object({ accrual_id: directusId }),
  journal_id: z.object({ je_no: z.string().nullable() }),
});
const SavedRequest = z.object({
  id: directusId, fund_id: directusId, doc_no: z.string().nullable(), state: z.enum(["DRAFT", "PENDING", "POSTED", "REJECTED", "VOID"]),
  version: z.coerce.number().int().nonnegative(), counted_cash: Money.nullable(), created_by: Person.nullable(),
  approver_id: Person.extend({ user_id: directusId }).nullable(), decided_by: Person.nullable(),
  payout_state: z.enum(["AWAITING", "CONFIRMED", "NOT_REQUIRED"]).nullish(), payout_amount: Money.nullish(),
  payout_date: z.string().nullish(), payout_reference: z.string().nullish(),
  submitted_at: z.string().nullable(), decision_reason: z.string().nullable(), decided_at: z.string().nullable(),
  snapshot_json: z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()])
    .pipe(z.looseObject({ fund: z.object({ id: directusId }).loose(), vouchers: z.array(z.unknown()), lines: z.array(z.unknown()) }).nullable()),
});
const savedFields = ["id,fund_id,doc_no,state,version,counted_cash,submitted_at,decision_reason,decided_at,snapshot_json,payout_state,payout_amount,payout_date,payout_reference",
  personFields("created_by"), "approver_id.user_id", personFields("approver_id"), personFields("decided_by")].join(",");
const Attachment = z.object({ id: directusId, replenishment_id: directusId, file_id: z.uuid(), filename: z.string(),
  mime_type: z.string(), file_size: z.coerce.number().int().positive(), sha256: z.string(), state: z.enum(["RESERVED", "READY"]) });
const attachmentFields = "id,replenishment_id,file_id,filename,mime_type,file_size,sha256,state";
const HistoryMatch = SavedRequest.pick({ id: true, doc_no: true, fund_id: true, created_by: true, decided_by: true, approver_id: true });
const historyOrder = "-submitted_at,-id";
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const ReviewJournalLink = z.object({ journal_role: z.enum(["ORIGINAL", "COUNT_VARIANCE", "CORRECTION"]), accounting_date: z.string(),
  event_id: z.object({ replenishment_id: directusId, event_kind: z.string() }), journal_id: z.object({ id: directusId, je_no: z.string().nullable() }),
});

async function materialize(rows: z.output<typeof SavedRequest>[], signal: AbortSignal): Promise<ReplenishmentRequest[]> {
  if (!rows.length) return [];
  const files = await readAllPettyCashRows("petty_cash_attachments", Attachment, {
    fields: attachmentFields, filter: JSON.stringify({ replenishment_id: { _in: rows.map(row => row.id) }, state: { _neq: "REMOVED" } }), sort: "id",
  }, signal);
  const stored = await readPettyCashFileIds(files.map(file => file.file_id), signal);
  const versions = new Map(rows.map(row => [row.id, row.version]));
  const grouped = new Map<number, ReplenishmentFile[]>();
  for (const file of files) {
    const attachments = grouped.get(file.replenishment_id) ?? [];
    attachments.push({ id: file.id, fileId: file.file_id, filename: file.filename, mimeType: file.mime_type,
      fileSize: file.file_size, sha256: file.sha256, state: file.state, voucherVersion: versions.get(file.replenishment_id)!, stored: stored.has(file.file_id) });
    grouped.set(file.replenishment_id, attachments);
  }
  return rows.map(row => ({ id: row.id, docNo: row.doc_no ?? "", fundId: row.fund_id, state: row.state, version: row.version,
    countedCash: row.counted_cash, approverId: row.approver_id?.user_id ?? null, preparedBy: name(row.created_by), approver: name(row.approver_id),
    submittedAt: row.submitted_at?.replace("T", " ") ?? "", decisionReason: row.decision_reason ?? "", decidedBy: name(row.decided_by),
    decidedAt: row.decided_at?.replace("T", " ") ?? "", snapshot: row.snapshot_json as ReplenishmentPreview | null,
    ...(row.payout_state && row.payout_amount != null ? { payout: { state: row.payout_state, amount: row.payout_amount,
      date: row.payout_date ?? null, reference: row.payout_reference ?? null } } : {}), attachments: grouped.get(row.id) ?? [] }));
}

export async function savedReplenishment(id: string, signal: AbortSignal): Promise<ReplenishmentRequest | null> {
  return (await savedReplenishments([id], signal))[0] ?? null;
}

export async function savedReplenishments(ids: (string | number)[], signal: AbortSignal): Promise<ReplenishmentRequest[]> {
  if (!ids.length) return [];
  const rows = await readPettyCashRows("petty_cash_replenishments", SavedRequest, {
    fields: savedFields, filter: JSON.stringify({ id: { _in: ids } }), limit: String(ids.length),
  }, signal);
  return materialize(rows, signal);
}

export async function replenishmentHistory(query: URLSearchParams, signal: AbortSignal): Promise<Page<ReplenishmentRequest>> {
  const status = z.enum(["ALL", "PENDING", "POSTED", "REJECTED", "VOID"]).safeParse(query.get("status")?.trim().toUpperCase() || "ALL");
  if (!status.success) throw new ReportFilterError("Choose a valid status.");
  return replenishmentPage(query, status.data === "ALL" ? { _neq: "DRAFT" } : { _eq: status.data }, historyOrder, signal);
}

export async function replenishmentApprovalQueue(query: URLSearchParams, canViewJournal: boolean, signal: AbortSignal): Promise<Page<ReplenishmentApprovalRow>> {
  const queue = query.get("queue") || "pending";
  if (queue !== "pending" && queue !== "history") throw new ReportFilterError("Choose a valid queue and page.");
  const pending = queue === "pending";
  const page = await replenishmentPage(query, pending ? { _eq: "PENDING" } : { _in: ["POSTED", "REJECTED", "VOID"] },
    pending ? "submitted_at,id" : "-decided_at,-id", signal);
  return { ...page, items: await approvalRows(page.items, canViewJournal, signal) };
}

export async function approvalRows(requests: ReplenishmentRequest[], canViewJournal: boolean, signal: AbortSignal): Promise<ReplenishmentApprovalRow[]> {
  const links = requests.length ? await readAllPettyCashRows("petty_cash_journal_links", ReviewJournalLink, {
    fields: "journal_role,accounting_date,event_id.replenishment_id,event_id.event_kind,journal_id.id,journal_id.je_no", sort: "id",
    filter: JSON.stringify({ journal_role: { _in: ["ORIGINAL", "COUNT_VARIANCE", "CORRECTION"] }, event_id: {
      replenishment_id: { _in: requests.map(row => row.id) }, event_kind: { _in: ["REPLENISHMENT_APPROVED", "REPLENISHMENT_PAID"] },
    } }),
  }, signal) : [];
  const journals = new Map<string, ReplenishmentJournal>();
  for (const row of links) {
    const key = row.event_id.replenishment_id + ":" + (row.event_id.event_kind === "REPLENISHMENT_PAID" ? "PAYOUT" : row.journal_role);
    if (!journals.has(key)) journals.set(key, { id: row.journal_id.id, number: row.journal_id.je_no ?? "", accountingDate: row.accounting_date });
  }
  return requests.map(request => ({ request, decidedBy: request.decidedBy ?? "", decidedAt: request.decidedAt ?? "",
    journal: journals.get(request.id + ":ORIGINAL") ?? null, varianceJournal: journals.get(request.id + ":COUNT_VARIANCE") ?? null,
    correctionJournal: journals.get(request.id + ":CORRECTION") ?? null, payoutJournal: journals.get(request.id + ":PAYOUT") ?? null, assigned: true, canViewJournal }));
}

export async function decidedReplenishmentReview(request: ReplenishmentRequest, canViewJournal: boolean, signal: AbortSignal): Promise<ReplenishmentReview> {
  const [[row], events, members] = await Promise.all([
    approvalRows([request], canViewJournal, signal),
    readAllPettyCashRows("petty_cash_audit_events", z.object({ action: z.string(), audit_timestamp_text: z.string(), reason: z.string().nullable(),
      actor_user_id: Person.extend({ user_id: directusId }),
    }), {
      fields: "action,audit_timestamp_text,reason,actor_user_id.user_id," + personFields("actor_user_id"), sort: "id",
      filter: JSON.stringify({ event_id: { replenishment_id: { _eq: request.id } } }),
    }, signal),
    readAllPettyCashRows("petty_cash_replenishment_items", z.object({ voucher_id: directusId, revision_id: directusId }), {
      fields: "voucher_id,revision_id", sort: "voucher_id", filter: JSON.stringify({ replenishment_id: { _eq: request.id } }),
    }, signal),
  ]);
  const receipts: ReplenishmentReview["receipts"] = [];
  for (let offset = 0; offset < members.length; offset += 50) {
    const batch = members.slice(offset, offset + 50);
    const voucherByRevision = new Map(batch.map(item => [item.revision_id, item.voucher_id]));
    const lines = await readAllPettyCashRows("petty_cash_voucher_lines", z.object({ revision_id: directusId, document_type: z.string(), receipt_no: z.string() }), {
      fields: "revision_id,document_type,receipt_no", sort: "line_no,id",
      filter: JSON.stringify({ revision_id: { _in: [...voucherByRevision.keys()] }, active: { _eq: 1 } }),
    }, signal);
    for (const line of lines) receipts.push({ voucherId: voucherByRevision.get(line.revision_id)!, documentType: line.document_type, receiptNo: line.receipt_no });
  }
  receipts.sort((a, b) => a.voucherId - b.voucherId);
  return { row, accountingDate: row.journal?.accountingDate ?? "", reviewToken: "", blockers: [],
    canApprove: false, canReject: false, canAddDocuments: false, receipts,
    history: events.map(event => ({ action: event.action, occurredAt: replenishmentTimestamp(event.audit_timestamp_text), reason: event.reason ?? "",
      actorId: event.actor_user_id.user_id, actorName: name(event.actor_user_id) })),
  };
}

async function replenishmentPage(query: URLSearchParams, state: object, sort: string, signal: AbortSignal): Promise<Page<ReplenishmentRequest>> {
  const paging = z.object({ page: directusId, pageSize: directusId }).safeParse({ page: query.get("page") || "1", pageSize: query.get("pageSize") || "25" });
  if (!paging.success || paging.data.page > 2_147_483_647 || paging.data.pageSize > 50) throw new ReportFilterError("Invalid page.");
  const { page, pageSize } = paging.data, offset = (page - 1) * pageSize;
  const search = query.get("search")?.trim() ?? "";
  if (search.length > 200) throw new ReportFilterError("Use at most 200 search characters.");
  const date = pettyCashDateRange(query.get("dateFrom"), query.get("dateTo"));
  const filter = JSON.stringify({ state,
    ...(Object.keys(date).length ? { submitted_at: date } : {}),
  });
  if (!search) {
    const [rows, [summary]] = await Promise.all([
      readPettyCashRows("petty_cash_replenishments", SavedRequest, {
        fields: savedFields, filter, sort, offset: String(offset), limit: String(pageSize),
      }, signal),
      readPettyCashRows("petty_cash_replenishments", z.object({ count: z.coerce.number().int().nonnegative() }), { filter, "aggregate[count]": "*" }, signal),
    ]);
    return { items: await materialize(rows, signal), total: summary.count, page, pageSize };
  }
  const candidates = await readAllPettyCashRows("petty_cash_replenishments", HistoryMatch, { filter, sort,
    fields: ["id,doc_no,fund_id", personFields("created_by"), personFields("decided_by"), "approver_id.user_id", personFields("approver_id")].join(","),
  }, signal);
  const fundIds = [...new Set(candidates.map(row => row.fund_id))];
  const funds = new Map<number, { doc_no: string; name: string }>();
  for (let start = 0; start < fundIds.length; start += 50) {
    const ids = fundIds.slice(start, start + 50);
    const rows = await readPettyCashRows("petty_cash_funds", Fund.pick({ id: true, doc_no: true, name: true }), {
      fields: "id,doc_no,name", filter: JSON.stringify({ id: { _in: ids } }), limit: String(ids.length),
    }, signal);
    for (const row of rows) funds.set(row.id, row);
  }
  const needle = normalize(search);
  const matched = candidates.filter(row => {
    const fund = funds.get(row.fund_id);
    return [row.doc_no, fund?.doc_no, fund?.name, String(row.fund_id), name(row.created_by), name(row.decided_by ?? row.approver_id)]
      .some(value => value != null && normalize(value).includes(needle));
  });
  const ids = matched.slice(offset, offset + pageSize).map(row => row.id);
  const rows = ids.length ? await readPettyCashRows("petty_cash_replenishments", SavedRequest, {
    fields: savedFields, filter: JSON.stringify({ _and: [JSON.parse(filter), { id: { _in: ids } }] }), sort, limit: String(ids.length),
  }, signal) : [];
  return { items: await materialize(rows, signal), total: matched.length, page, pageSize };
}

export async function replenishmentDraftStatus(fundId: string, signal: AbortSignal) {
  const [fund] = await readPettyCashRows("petty_cash_funds", z.object({ status: z.string() }), {
    fields: "status", filter: JSON.stringify({ id: { _eq: fundId } }), limit: "1",
  }, signal);
  if (!fund) return { status: 404 } as const;
  if (fund.status !== "ACTIVE") return { status: 409 } as const;
  const groups = await Promise.all(["DRAFT", "PENDING", null].map(state => readPettyCashRows("petty_cash_replenishments", SavedRequest, {
    fields: savedFields, filter: JSON.stringify({ fund_id: { _eq: fundId }, state: state === null ? { _neq: "DRAFT" } : { _eq: state } }),
    sort: "-submitted_at,-id", limit: "1",
  }, signal)));
  const records = await materialize([...new Map(groups.flat().map(row => [row.id, row])).values()], signal);
  const [record, pending, last] = groups.map(([row]) => records.find(item => item.id === row?.id) ?? null);
  return { status: 200, data: { record, pending, last } } as const;
}

export async function readyReplenishmentAttachment(ownerId: string, fileId: string, submittedOnly: boolean, signal: AbortSignal) {
  if (submittedOnly) {
    const [submitted] = await readPettyCashRows("petty_cash_replenishments", z.object({ id: directusId }), {
      fields: "id", filter: JSON.stringify({ id: { _eq: ownerId }, state: { _neq: "DRAFT" } }), limit: "1",
    }, signal);
    if (!submitted) return null;
  }
  const [file] = await readPettyCashRows("petty_cash_attachments", Attachment, { fields: attachmentFields, limit: "1",
    filter: JSON.stringify({ id: { _eq: fileId }, replenishment_id: { _eq: ownerId }, state: { _eq: "READY" } }),
  }, signal);
  return file ? { fileId: file.file_id, filename: file.filename, mimeType: file.mime_type, fileSize: file.file_size, sha256: file.sha256 } : null;
}

export async function replenishmentFunds(signal: AbortSignal): Promise<ReplenishmentFund[]> {
  const rows = await readAllPettyCashRows("petty_cash_funds", Fund, {
    fields: "id,doc_no,name,imprest_amount,expected_cash,version," + personFields("custodian_id"),
    filter: JSON.stringify({ status: { _eq: "ACTIVE" } }), sort: "name,id",
  }, signal);
  return rows.map(row => ({ id: row.id, docNo: row.doc_no, name: row.name, imprest: row.imprest_amount,
    expectedCash: row.expected_cash, version: row.version, custodian: name(row.custodian_id), calculationVersion: 3 }));
}

export async function replenishmentAccruals(fundId: string, signal: AbortSignal): Promise<PettyCashAccrual[] | null> {
  const [fund] = await readPettyCashRows("petty_cash_funds", z.object({ id: directusId }), {
    fields: "id", filter: JSON.stringify({ id: { _eq: fundId } }), limit: "1",
  }, signal);
  if (!fund) return null;
  const rows = await readAllPettyCashRows("petty_cash_accruals", Accrual, {
    fields: "id,period_end,reversal_date,amount,snapshot_json," + personFields("created_by"),
    filter: JSON.stringify({ fund_id: { _eq: fund.id } }), sort: "-period_end,-id",
  }, signal);
  const original = new Map<number, string>(), reversal = new Map<number, string>();
  for (let offset = 0; offset < rows.length; offset += 50) {
    const ids = rows.slice(offset, offset + 50).map(row => row.id);
    const entries = await readAllPettyCashRows("petty_cash_journal_links", Entry, {
      fields: "journal_role,event_id.accrual_id,journal_id.je_no", sort: "id",
      filter: JSON.stringify({ event_id: { accrual_id: { _in: ids } }, journal_role: { _in: ["ORIGINAL", "REVERSAL"] } }),
    }, signal);
    for (const entry of entries) {
      const references = entry.journal_role === "ORIGINAL" ? original : reversal;
      references.set(entry.event_id.accrual_id, entry.journal_id.je_no ?? "");
    }
  }
  return rows.map(row => ({ id: row.id, periodEnd: row.period_end, reversalDate: row.reversal_date, amount: row.amount,
    journal: original.get(row.id) ?? "", reversal: reversal.get(row.id) ?? "", vouchers: row.snapshot_json.vouchers.map(voucher => voucher.docNo),
    preparedBy: name(row.created_by) }));
}
