import "server-only";

import { z } from "zod";
import type { Page } from "../onboarding-types";
import type { Voucher, VoucherAttachment, VoucherFund, VoucherOperations, VoucherPreview, VoucherRevision } from "../voucher-types";
import type { VoucherApprovalFund, VoucherDecision } from "../voucher-approval-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashFileIds, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { pettyCashCompany } from "../../server/company-identity";
import { reportNow } from "./report-filters";
import { replenishmentPreviewToken, replenishmentTokenDecimal } from "./replenishment-preview";
import { previewVoucher } from "./voucher-preview";
import { personnelFlag } from "../../server/access";
import { replenishmentTimestamp } from "./replenishment-reads";

const Json = z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()]);
const Money = z.union([z.string(), z.number().transform(String)]).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/))
  .transform(value => countMoney(countCents(value)));
const Person = z.object({ user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const person = (value: z.output<typeof Person> | null) =>
  [value?.user_fname, value?.user_mname, value?.user_lname].filter(Boolean).join(" ").trim();
const personFields = (field: string) => Object.keys(Person.shape).map(key => field + "." + key).join(",");
const Fund = z.object({ id: directusId, doc_no: z.string(), name: z.string(), version: z.coerce.number().int().nonnegative(),
  approved_at: z.string().nullable(), per_voucher_limit: Money, approval_threshold: Money, expected_cash: Money, imprest_amount: Money,
  custodian_id: Person.nullable(),
});
const Header = z.object({ id: directusId, doc_no: z.string(), fund_id: directusId, version: z.coerce.number().int().nonnegative(),
  state: z.enum(["DRAFT", "DISCARDED", "FOR_APPROVAL", "UNREPLENISHED", "SUBMITTED", "REPLENISHED", "REJECTED", "VOID"]),
  created_at: z.string(), updated_at: z.string(), current_revision_id: directusId, pending_revision_id: directusId.nullable(),
  paid_net_cash: Money, paid_at: z.string().nullable(), decided_by: Person.nullable(), decided_at: z.string().nullable(), decision_reason: z.string().nullable(),
});
const headerFields = "id,doc_no,fund_id,version,state,created_at,updated_at,current_revision_id,pending_revision_id,paid_net_cash,paid_at,decided_at,decision_reason," + personFields("decided_by");
const Revision = z.object({ id: directusId, voucher_id: directusId, revision_no: z.coerce.number().int(), revision_state: z.string(),
  attachment_ids: Json.pipe(z.array(directusId)), source_snapshot: Json.pipe(z.looseObject({
    lines: z.array(z.looseObject({ key: z.string() })), totals: z.object({ gross: Money, expenseBase: Money, inputVat: Money, ewt: Money, netCash: Money }),
  })),
  prepared_by: Person.nullable(), prepared_at: z.string(), decided_by: Person.nullable(), decided_at: z.string().nullable(), reason: z.string().nullable(),
});
const revisionFields = "id,voucher_id,revision_no,revision_state,attachment_ids,source_snapshot,prepared_at,decided_at,reason,"
  + personFields("prepared_by") + "," + personFields("decided_by");
const TimedRevision = Revision.extend({ prepared_timestamp_text: z.string(), decided_timestamp_text: z.string().nullable() });
const TimedHeader = Header.extend({
  accrued: z.union([z.boolean(), z.literal(0), z.literal(1)]).transform(Boolean),
  company_snapshot: Json.pipe(z.record(z.string(), z.string()).nullable()),
  created_timestamp_text: z.string(), updated_timestamp_text: z.string(), paid_timestamp_text: z.string().nullable(), decided_timestamp_text: z.string().nullable(),
});
export function voucherTimestamp(value: string | null) {
  return value ? replenishmentTimestamp(value) : "";
}
const Line = z.object({ id: directusId, revision_id: directusId, client_key: z.string() });
const Attachment = z.object({ id: directusId, voucher_id: directusId, line_id: z.object({ id: directusId, client_key: z.string() }),
  file_id: z.uuid(), filename: z.string(), mime_type: z.string(), file_size: z.coerce.number().int().positive(), sha256: z.string(),
  state: z.enum(["RESERVED", "READY"]),
});
const attachmentFields = "id,voucher_id,line_id.id,line_id.client_key,file_id,filename,mime_type,file_size,sha256,state";
const eq = (field: string, value: number | string) => JSON.stringify({ [field]: { _eq: value } });

export async function disbursementFunds(signal: AbortSignal, id?: number): Promise<VoucherFund[]> {
  const [rows, [settings]] = await Promise.all([
    readAllPettyCashRows("petty_cash_funds", Fund, {
      fields: "id,doc_no,name,version,approved_at,per_voucher_limit,approval_threshold,expected_cash,imprest_amount," + personFields("custodian_id"),
      filter: JSON.stringify({ status: { _eq: "ACTIVE" }, ...(id === undefined ? {} : { id: { _eq: id } }) }), sort: "name,id",
    }, signal),
    readPettyCashRows("petty_cash_settings", z.object({ usage_warning: Money.nullable(), usage_critical: Money.nullable() }), {
      fields: "usage_warning,usage_critical", filter: eq("id", 1), limit: "1",
    }, signal),
  ]);
  return rows.map(row => {
    const imprest = countCents(row.imprest_amount), open = imprest - countCents(row.expected_cash), numerator = open * 10000n;
    const rounded = imprest ? (numerator < 0n ? -1n : 1n) * (((numerator < 0n ? -numerator : numerator) * 2n + imprest) / (2n * imprest)) : 0n;
    return { id: row.id, docNo: row.doc_no, name: row.name, approvalDate: row.approved_at?.slice(0, 10) ?? "",
      perVoucherLimit: row.per_voucher_limit, approvalThreshold: row.approval_threshold, expectedCash: row.expected_cash,
      version: row.version, imprestAmount: row.imprest_amount, openVouchers: countMoney(open), usage: imprest ? countMoney(rounded) : "0",
      custodianId: row.custodian_id?.user_id ?? 0, custodianName: person(row.custodian_id), canPrepare: true,
      usageWarning: settings?.usage_warning ?? "", usageCritical: settings?.usage_critical ?? "",
    };
  });
}

async function readRevisionSet(headers: z.output<typeof Header>[], all: boolean, signal: AbortSignal, precise = false) {
  if (!headers.length) return new Map<number, VoucherRevision>();
  const selected = [...new Set(headers.flatMap(row => [row.current_revision_id, ...(row.pending_revision_id ? [row.pending_revision_id] : [])]))];
  const revisions: z.output<typeof Revision>[] = [];
  if (all) {
    const filter = JSON.stringify({ voucher_id: { _in: headers.map(row => row.id) } });
    const query = { filter, sort: "-revision_no,-id", fields: revisionFields };
    if (precise) {
      const rows = await readAllPettyCashRows("petty_cash_voucher_revisions", TimedRevision, {
        ...query, fields: revisionFields + ",prepared_timestamp_text,decided_timestamp_text",
      }, signal);
      revisions.push(...rows.map(row => ({ ...row, prepared_at: voucherTimestamp(row.prepared_timestamp_text),
        decided_at: voucherTimestamp(row.decided_timestamp_text) })));
    } else {
      revisions.push(...await readAllPettyCashRows("petty_cash_voucher_revisions", Revision, query, signal));
    }
  } else {
    for (let offset = 0; offset < selected.length; offset += 50) {
      const ids = selected.slice(offset, offset + 50);
      revisions.push(...await readPettyCashRows("petty_cash_voucher_revisions", Revision, {
        fields: revisionFields, limit: String(ids.length), filter: JSON.stringify({ id: { _in: ids } }),
      }, signal));
    }
  }
  const lines: z.output<typeof Line>[] = [], attachments: z.output<typeof Attachment>[] = [];
  for (let offset = 0; offset < revisions.length; offset += 50) {
    const subset = revisions.slice(offset, offset + 50);
    lines.push(...await readAllPettyCashRows("petty_cash_voucher_lines", Line, {
      fields: "id,revision_id,client_key", sort: "id", filter: JSON.stringify({ revision_id: { _in: subset.map(row => row.id) }, active: { _eq: 1 } }),
    }, signal));
  }
  const fileIds = [...new Set(revisions.flatMap(row => row.attachment_ids))];
  for (let offset = 0; offset < fileIds.length; offset += 50) {
    const ids = fileIds.slice(offset, offset + 50);
    attachments.push(...await readPettyCashRows("petty_cash_attachments", Attachment, {
      fields: attachmentFields, limit: String(ids.length), filter: JSON.stringify({ id: { _in: ids }, state: { _neq: "REMOVED" } }),
    }, signal));
  }
  const stored = await readPettyCashFileIds(attachments.map(item => item.file_id), signal);
  const byAttachment = new Map(attachments.map(item => [item.id, item])), version = new Map(headers.map(header => [header.id, header.version]));
  const byRevision = new Map<number, Map<string, number>>();
  for (const line of lines) {
    const ids = byRevision.get(line.revision_id) ?? new Map();
    ids.set(line.client_key, line.id); byRevision.set(line.revision_id, ids);
  }
  return new Map(revisions.map(row => {
    const ids = byRevision.get(row.id);
    const saved = { ...row.source_snapshot, lines: row.source_snapshot.lines.map(line => ({ ...line, id: ids?.get(line.key) ?? null })) } as VoucherPreview;
    const files: VoucherAttachment[] = [...row.attachment_ids].sort((a, b) => a - b).flatMap(id => {
      const file = byAttachment.get(id);
      if (!file || file.voucher_id !== row.voucher_id) return [];
      return [{ id: file.id, lineId: ids?.get(file.line_id.client_key) ?? file.line_id.id, fileId: file.file_id, filename: file.filename,
        mimeType: file.mime_type, fileSize: file.file_size, sha256: file.sha256, state: file.state, voucherVersion: version.get(row.voucher_id)!,
        stored: stored.has(file.file_id) }];
    });
    return [row.id, { id: row.id, number: row.revision_no, state: row.revision_state, saved, attachments: files,
      preparedBy: person(row.prepared_by), preparedAt: row.prepared_at, decidedBy: person(row.decided_by), decidedAt: row.decided_at ?? "", reason: row.reason ?? "" }];
  }));
}

function voucher(row: z.output<typeof Header>, revisions: Map<number, VoucherRevision>): Voucher {
  const revision = revisions.get(row.pending_revision_id ?? row.current_revision_id);
  if (!revision) throw new Error("Voucher revision is unavailable.");
  return { id: row.id, docNo: row.doc_no, fundId: row.fund_id, version: row.version, state: row.state, createdAt: row.created_at,
    updatedAt: row.updated_at, saved: revision.saved, attachments: revision.attachments };
}

async function readHeader(id: string, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_vouchers", Header, { fields: headerFields, filter: eq("id", id), limit: "1" }, signal);
  return row ?? null;
}

export async function savedVoucher(id: string, signal: AbortSignal) {
  const row = await readHeader(id, signal);
  return row ? voucher(row, await readRevisionSet([row], false, signal)) : null;
}

export async function voucherDraftPage(query: URLSearchParams, signal: AbortSignal): Promise<Page<Voucher>> {
  const parsed = z.object({ fundId: directusId, page: directusId, pageSize: directusId, search: z.string().max(200) })
    .safeParse({ fundId: query.get("fundId"), page: query.get("page") || "1", pageSize: query.get("pageSize") || "25", search: query.get("search") ?? "" });
  if (!parsed.success || parsed.data.page > 2_147_483_647 || parsed.data.pageSize > 50)
    throw new FundCommandError(400, "INVALID_REQUEST", "Select a fund and enter a valid voucher search or page.");
  const { fundId, page, pageSize, search } = parsed.data;
  const [fund] = await readPettyCashRows("petty_cash_funds", z.object({ id: directusId }), { fields: "id", filter: eq("id", fundId), limit: "1" }, signal);
  if (!fund) throw new FundCommandError(404, "NOT_FOUND", "Fund not found.");
  const term = search.trim().replace(/[\\%_]/g, "\\$&");
  const filter = JSON.stringify({ fund_id: { _eq: fundId }, state: { _eq: "DRAFT" }, ...(term ? { doc_no: { _icontains: term } } : {}) });
  const [rows, [total]] = await Promise.all([
    readPettyCashRows("petty_cash_vouchers", Header, { fields: headerFields, filter, sort: "-id", offset: String((page - 1) * pageSize), limit: String(pageSize) }, signal),
    readPettyCashRows("petty_cash_vouchers", z.object({ count: z.coerce.number().int().nonnegative() }), { "aggregate[count]": "*", filter }, signal),
  ]);
  const revisions = await readRevisionSet(rows, false, signal);
  return { items: rows.map(row => voucher(row, revisions)), total: total.count, page, pageSize };
}

export type VoucherPrintRecord = Pick<VoucherOperations, "voucher" | "fundDocNo" | "fundName" | "effective" | "proposed" | "paidNetCash" | "reason" | "revisions" | "company">;
export type VoucherPrintListRow = Pick<VoucherOperations, "voucher" | "effective" | "paidNetCash">;

export async function openVoucherPrintList(fundId: number, signal: AbortSignal) {
  const [fund] = await disbursementFunds(signal, fundId);
  if (!fund) return null;
  const headers = await readAllPettyCashRows("petty_cash_vouchers", Header, { fields: headerFields, sort: "id",
    filter: JSON.stringify({ fund_id: { _eq: fundId }, state: { _in: ["UNREPLENISHED", "SUBMITTED"] } }),
  }, signal);
  const revisions = await readRevisionSet(headers, false, signal);
  const vouchers: VoucherPrintListRow[] = headers.map(row => {
    const effective = revisions.get(row.current_revision_id);
    if (!effective) throw new Error("Voucher print revision was unavailable.");
    return { voucher: voucher(row, revisions), effective, paidNetCash: row.paid_net_cash };
  });
  return { fund, vouchers };
}

export async function voucherPrintRecord(id: string, signal: AbortSignal): Promise<VoucherPrintRecord | null> {
  const row = await readHeader(id, signal);
  if (!row) return null;
  const [[fund], revisions] = await Promise.all([
    readPettyCashRows("petty_cash_funds", Fund.pick({ doc_no: true, name: true }), { fields: "doc_no,name", filter: eq("id", row.fund_id), limit: "1" }, signal),
    readRevisionSet([row], true, signal),
  ]);
  const effective = revisions.get(row.current_revision_id);
  if (!fund || !effective) throw new Error("Voucher print sources were unavailable.");
  return { voucher: voucher(row, revisions), fundDocNo: fund.doc_no, fundName: fund.name, effective,
    proposed: row.pending_revision_id ? revisions.get(row.pending_revision_id) ?? null : null, paidNetCash: row.paid_net_cash,
    reason: row.decision_reason ?? "", revisions: [...revisions.values()], company: {} };
}

export async function readyVoucherAttachment(owner: string, id: string, signal: AbortSignal) {
  const [file] = await readPettyCashRows("petty_cash_attachments", Attachment, { fields: attachmentFields, limit: "1",
    filter: JSON.stringify({ id: { _eq: id }, voucher_id: { _eq: owner }, state: { _eq: "READY" } }),
  }, signal);
  return file ? { fileId: file.file_id, filename: file.filename, mimeType: file.mime_type, fileSize: file.file_size, sha256: file.sha256 } : null;
}

const WorkflowFund = Fund.pick({ doc_no: true, name: true, version: true, expected_cash: true }).extend({
  status: z.string(), company_id: directusId.nullable(), custodian_id: Person.extend({
    is_deleted: personnelFlag, is_blocked: personnelFlag,
    separation_date: z.string().nullable(),
  }).nullable(),
});

export async function voucherWorkflowSnapshot(id: string, approval: boolean, signal: AbortSignal): Promise<{ record: VoucherOperations; evaluation: string } | null> {
  const [row] = await readPettyCashRows("petty_cash_vouchers", TimedHeader, {
    fields: headerFields + ",accrued,company_snapshot,created_timestamp_text,updated_timestamp_text,paid_timestamp_text,decided_timestamp_text",
    filter: eq("id", id), limit: "1",
  }, signal);
  if (!row) return null;
  const [[fund], revisions] = await Promise.all([
    readPettyCashRows("petty_cash_funds", WorkflowFund, { limit: "1", filter: eq("id", row.fund_id),
      fields: "doc_no,name,version,expected_cash,status,company_id,custodian_id.is_deleted,custodian_id.is_blocked,custodian_id.separation_date," + personFields("custodian_id"),
    }, signal),
    readRevisionSet([row], true, signal, true),
  ]);
  const effective = revisions.get(row.current_revision_id);
  const proposed = row.pending_revision_id ? revisions.get(row.pending_revision_id) : null;
  if (!fund || !effective || row.pending_revision_id && !proposed) throw new Error("Voucher workflow sources were unavailable.");
  const target = proposed ?? effective;
  const canVoid = ["FOR_APPROVAL", "UNREPLENISHED"].includes(row.state) && !row.accrued;
  if (approval && (target.state !== "PENDING" || !["FOR_APPROVAL", "UNREPLENISHED"].includes(row.state)))
    throw new FundCommandError(409, "CONFLICT", "This voucher is no longer awaiting approval. Refresh the approval queue.");
  const editable = row.state === "DRAFT" && !row.accrued || canVoid, blockers: string[] = [];
  const delta = countCents(target.saved.totals.netCash) - countCents(row.paid_net_cash);
  let evaluation = "";
  if (editable) {
    try {
      evaluation = (await previewVoucher({ ...target.saved, voucherId: row.id }, signal)).token;
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      blockers.push(failure.message);
    }
    if (fund.status !== "ACTIVE") blockers.push("An Active fund is required.");
    const custodian = fund.custodian_id;
    if (!custodian || custodian.is_deleted || custodian.is_blocked || custodian.separation_date && custodian.separation_date.slice(0, 10) <= reportNow().slice(0, 10))
      blockers.push("The fund custodian must be active.");
    if (delta > countCents(fund.expected_cash)) blockers.push("Not enough cash on hand. Replenish the fund before payment.");
  }
  if (target.attachments.some(file => file.state !== "READY" || !file.stored))
    blockers.push("Finish or remove incomplete uploads before submitting the voucher.");
  const deciding = editable && target.state === "PENDING" && (row.state === "FOR_APPROVAL" || proposed != null);
  const actions = { edit: !approval && editable, finalize: !approval && editable && target.state === "DRAFT",
    approve: approval && deciding && blockers.length === 0, reject: approval && deciding,
    void: !approval && canVoid, discard: !approval && target.state === "DRAFT",
  };
  const reviewToken = replenishmentPreviewToken({ id: row.id, version: row.version, fundVersion: fund.version,
    cash: replenishmentTokenDecimal(fund.expected_cash), paid: replenishmentTokenDecimal(row.paid_net_cash), target, evaluation, blockers,
  });
  const company = row.company_snapshot ?? (fund.company_id ? (await pettyCashCompany({ companyId: fund.company_id }, signal)).company : null) ?? {};
  return { evaluation, record: { voucher: voucher({ ...row, created_at: voucherTimestamp(row.created_timestamp_text), updated_at: voucherTimestamp(row.updated_timestamp_text) }, revisions),
    effective, proposed: proposed ?? null, paidNetCash: row.paid_net_cash, paidAt: voucherTimestamp(row.paid_timestamp_text),
    decidedBy: person(row.decided_by), decidedAt: voucherTimestamp(row.decided_timestamp_text), reason: row.decision_reason ?? "",
    revisions: [...revisions.values()], company, actions, reviewToken, cashDelta: countMoney(delta), blockers, fundDocNo: fund.doc_no, fundName: fund.name,
  } };
}

export async function voucherWorkflow(id: string, approval: boolean, signal: AbortSignal): Promise<VoucherOperations | null> {
  return (await voucherWorkflowSnapshot(id, approval, signal))?.record ?? null;
}

export async function voucherApprovalFunds(signal: AbortSignal): Promise<VoucherApprovalFund[]> {
  const funds = await readAllPettyCashRows("petty_cash_funds", Fund.pick({ id: true, doc_no: true, name: true }), {
    fields: "id,doc_no,name", sort: "doc_no,id",
  }, signal);
  return funds.map(fund => ({ id: fund.id, docNo: fund.doc_no, name: fund.name }));
}

export const VoucherDecisionAudit = z.object({
  event_id: z.object({ id: directusId }), action: z.enum(["VOUCHER_APPROVED", "VOUCHER_REJECTED"]),
  actor_user_id: Person.nullable(), audit_timestamp_text: z.string(), reason: z.string().nullable(),
  details_json: Json.pipe(z.object({
    before: z.looseObject({ voucher: z.object({ id: directusId }).passthrough(), effective: z.object({}).passthrough() }),
    after: z.object({ state: z.string(), paidNetCash: Money, expectedCash: Money }),
    cashMovement: Money.optional(),
  })),
});
export const voucherDecisionFields = "event_id.id,action,audit_timestamp_text,reason,details_json," + personFields("actor_user_id");

export function voucherDecisionFromAudit(row: z.output<typeof VoucherDecisionAudit>): VoucherDecision {
  const { before, after, cashMovement } = row.details_json;
  return { eventId: row.event_id.id, decision: row.action === "VOUCHER_APPROVED" ? "APPROVED" : "REJECTED",
    decidedBy: person(row.actor_user_id), decidedAt: voucherTimestamp(row.audit_timestamp_text), reason: row.reason ?? "",
    cashMovement: cashMovement ?? "0.00", stateAfter: after.state, paidAfter: after.paidNetCash, cashAfter: after.expectedCash,
    before: { ...before as VoucherOperations, actions: { edit: false, finalize: false, approve: false, reject: false, void: false, discard: false },
      reviewToken: "", blockers: [] },
  };
}

export async function voucherApprovalDecision(id: string, signal: AbortSignal): Promise<VoucherDecision | null> {
  const [row] = await readPettyCashRows("petty_cash_audit_events", VoucherDecisionAudit, {
    fields: voucherDecisionFields,
    filter: JSON.stringify({ event_id: { id: { _eq: id }, voucher_id: { _nnull: true } },
      action: { _in: ["VOUCHER_APPROVED", "VOUCHER_REJECTED"] } }),
    limit: "1",
  }, signal);
  return row ? voucherDecisionFromAudit(row) : null;
}
