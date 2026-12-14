import "server-only";

import type {
  AdjustingEntry,
  AdjustingEntryDetail,
  AdjustingEntryPage,
  AdjustingEntrySourceJournal,
  AdjustingEntrySourceTotals,
  AdjustingEntrySummary,
  AjeAccount,
  AjeAttachment,
  AjeAuditPage,
  AjePeriod,
  AjeReversalPreview,
} from "../types";
import { directusItems, directusItemsPage } from "./directus";
import {
  centsOf,
  dateOnly,
  dateTimeText,
  disbursementPostedExists,
  fetchAllRows,
  fetchRowsByIds,
  fk,
  getGlRowsByJeNo,
  glTotals,
  moneyNumber,
  moneyString,
  searchGlSummaries,
  text,
  type GlRow,
  type Row,
} from "./gl-master";
import type { AjeActor } from "./access";

export class AjeQueryError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "AjeQueryError";
  }
}

export const FULL_REVERSAL_ALREADY_POSTED =
  "This journal already has posted reversals. Use a partial/remaining reversal.";

function bad(message: string): never {
  throw new AjeQueryError(400, message);
}
function conflict(message: string): never {
  throw new AjeQueryError(409, message);
}
function notFound(message: string): never {
  throw new AjeQueryError(404, message);
}

export function parseIdParam(raw: string, label = "adjustment ID"): number {
  if (!/^\d+$/.test(raw)) bad(`Invalid ${label}.`);
  const id = Number(raw);
  if (!Number.isSafeInteger(id)) bad(`Invalid ${label}.`);
  return id;
}

function intValue(raw: string | null, label: string): number | null {
  if (raw === null || raw === "") return null;
  if (!/^-?\d+$/.test(raw.trim())) bad(`Invalid ${label}.`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) bad(`Invalid ${label}.`);
  return value;
}

function dateValue(raw: string | null): string | null {
  if (raw === null || raw === "") return null;
  const value = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) bad("Invalid date.");
  return value;
}

/** Java NULLIF(TRIM(CONCAT_WS(' ', fname, lname)), '') */
function name2(user: Row | undefined | null): string | null {
  if (!user) return null;
  const joined = [user.user_fname, user.user_lname]
    .filter((part) => part !== null && part !== undefined)
    .map((part) => String(part))
    .join(" ")
    .trim();
  return joined || null;
}

function auditName(user: Row | undefined | null): string {
  return name2(user) ?? "";
}

function distinctIds(values: readonly (number | null)[]): number[] {
  return [...new Set(values.filter((value): value is number => value !== null))];
}

function chunk<T>(values: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks.length ? chunks : [];
}

const ENTRY_FIELDS =
  "id,je_no,transaction_date,description,status,reference,entry_origin,entry_kind,reversal_mode,original_entry_id,version,prepared_by,submitted_by,submitted_at,approved_by,approved_at,posted_by,rejected_by,rejected_at,cancelled_by,cancelled_at,last_posting_error,last_posting_attempt_at,division,department,creator,date_created,date_posted,source_je_no,source_je_group_counter,source_module,source_transaction_ref,source_transaction_date";
const DETAIL_FIELDS = "id,aje_id,coa_id,debit,credit,department_id,line_description,original_detail_id";
const AUDIT_FIELDS = "id,entry_id,journal_number,actor_user_id,action,occurred_at,reason,change_details";
const ATTACHMENT_FIELDS = "id,entry_id,file_id,filename,mime_type,file_size,state,uploaded_by,uploaded_at";

interface ListParams {
  search: string | null;
  status: string | null;
  startDate: string | null;
  endDate: string | null;
  divisionId: number | null;
  departmentId: number | null;
  accountTypeId: number | null;
  sourceJeNo: string | null;
  workspace: string | null;
  queue: string;
  unbalancedOnly: boolean;
  sortProp: string;
  sortAsc: boolean;
  page: number;
  size: number;
}

function trimmedOrNull(raw: string | null): string | null {
  if (raw === null) return null;
  const value = raw.trim();
  return value || null;
}

function parseListParams(params: URLSearchParams, forReport = false): ListParams {
  const workspace = trimmedOrNull(params.get("workspace"));
  if (workspace !== null && workspace !== "creation" && workspace !== "posting") {
    bad("Workspace must be creation or posting.");
  }
  const sortRaw = params.get("sort");
  let sortProp = "id";
  let sortAsc = false;
  if (sortRaw) {
    const parts = sortRaw.split(",");
    sortProp = (parts[0] || "").trim() || (forReport ? "transactionDate" : "id");
    // Spring list defaults ASC only when a direction is omitted... but report ordering is
    // DESC unless explicitly asc. Java list(): direction = DESC when no Sort, else follows Sort
    // whose default direction is ASC. Report builds Sort DESC unless "asc" is explicit.
    sortAsc = forReport
      ? (parts[1] || "").trim().toLowerCase() === "asc"
      : (parts[1] || "").trim().toLowerCase() === "asc";
    if (!forReport && parts.length === 1) sortAsc = true;
  } else if (forReport) {
    sortProp = "transactionDate";
    sortAsc = false;
  }

  let page = 0;
  const pageRaw = params.get("page");
  if (pageRaw !== null && pageRaw !== "") {
    const parsed = intValue(pageRaw, "page");
    page = Math.max(0, parsed ?? 0);
  }
  let size = 20;
  const sizeRaw = params.get("size") ?? params.get("pageSize");
  if (sizeRaw !== null && sizeRaw !== "") {
    size = Math.max(1, Math.min(100, intValue(sizeRaw, "page size") ?? 20));
  }

  return {
    search: trimmedOrNull(params.get("search")),
    status: params.get("status"),
    startDate: dateValue(params.get("startDate")),
    endDate: dateValue(params.get("endDate")),
    divisionId: intValue(params.get("divisionId"), "division ID"),
    departmentId: intValue(params.get("departmentId"), "department ID"),
    accountTypeId: intValue(params.get("accountTypeId"), "account type ID"),
    sourceJeNo: trimmedOrNull(params.get("sourceJeNo")),
    workspace,
    queue: (params.get("queue") || "all").trim() || "all",
    unbalancedOnly: (params.get("unbalancedOnly") || "").trim().toLowerCase() === "true",
    sortProp,
    sortAsc,
    page,
    size,
  };
}

interface FilterPlan {
  filter: Row | null;
  needsSearch: boolean;
  needsDepartment: boolean;
  needsAccountType: boolean;
  needsUnbalanced: boolean;
  needsQueueReadyExact: boolean;
}

function buildFilterPlan(p: ListParams, actorId: number, statusOverride?: string | null): FilterPlan {
  const conditions: Row[] = [];
  const status = statusOverride ?? p.status;
  const needs: FilterPlan = {
    filter: null,
    needsSearch: Boolean(p.search),
    needsDepartment: p.departmentId !== null,
    needsAccountType: p.accountTypeId !== null,
    needsUnbalanced: p.unbalancedOnly,
    needsQueueReadyExact: false,
  };

  if (p.workspace === "creation") {
    conditions.push({ entry_origin: { _eq: "MANUAL" } });
    const allowed = ["Draft", "For Revision", "Submitted"];
    if (status === "Cancelled") allowed.push("Cancelled");
    conditions.push({ status: { _in: allowed } });
  }

  if (status !== null && status.toLowerCase() === "needs action") {
    conditions.push({ status: { _in: ["Submitted", "For Revision", "Failed"] } });
  } else if (status === "Drafts and revisions") {
    conditions.push({ status: { _in: ["Draft", "For Revision"] } });
  } else if (status !== null && status.trim() !== "" && status.trim().toLowerCase() !== "all") {
    conditions.push({ status: { _eq: status } });
  }

  if (p.startDate) conditions.push({ transaction_date: { _gte: p.startDate } });
  if (p.endDate) conditions.push({ transaction_date: { _lte: p.endDate } });
  if (p.divisionId !== null) conditions.push({ division: { _eq: p.divisionId } });
  if (p.sourceJeNo) conditions.push({ source_je_no: { _eq: p.sourceJeNo } });

  if (p.queue === "awaiting-my-review") {
    conditions.push({ entry_origin: { _eq: "MANUAL" } }, { status: { _eq: "Submitted" } });
  } else if (p.queue === "ready-for-me-to-post") {
    conditions.push({ entry_origin: { _eq: "MANUAL" } });
    conditions.push({ _or: [{ status: { _eq: "Submitted" } }, { status: { _eq: "Failed" } }] });
    needs.needsQueueReadyExact = true;
  } else if (p.queue === "my-drafts") {
    conditions.push(
      { status: { _in: ["Draft", "For Revision"] } },
      { entry_origin: { _eq: "MANUAL" } },
      { creator: { _eq: actorId } }
    );
  }

  needs.filter = conditions.length === 0 ? null : conditions.length === 1 ? conditions[0] : { _and: conditions };
  return needs;
}

async function fetchDetailsByEntry(entryIds: readonly number[]): Promise<Map<number, Row[]>> {
  const byEntry = new Map<number, Row[]>();
  if (!entryIds.length) return byEntry;
  for (const group of chunk(entryIds, 100)) {
    const details = await fetchAllRows(
      "adjusting_entry_details",
      { aje_id: { _in: group } },
      DETAIL_FIELDS,
      "id"
    );
    for (const detail of details) {
      const ajeId = fk(detail.aje_id);
      if (ajeId === null) continue;
      byEntry.set(ajeId, [...(byEntry.get(ajeId) ?? []), detail]);
    }
  }
  return byEntry;
}

function entryTotals(details: readonly Row[] | undefined): { debit: bigint; credit: bigint } {
  let debit = 0n;
  let credit = 0n;
  for (const detail of details ?? []) {
    debit += centsOf(detail.debit);
    credit += centsOf(detail.credit);
  }
  return { debit, credit };
}

async function fetchUsers(ids: readonly number[]): Promise<Map<number, Row>> {
  const rows = await fetchRowsByIds("user", "user_id", ids, "user_id,user_fname,user_mname,user_lname");
  return new Map(rows.map((row) => [fk(row.user_id) as number, row]));
}

function isFullReversalConflict(row: Row): boolean {
  return (
    text(row.entry_kind) === "REVERSAL" &&
    text(row.reversal_mode) === "FULL" &&
    (row.last_posting_error === null || row.last_posting_error === undefined
      ? ""
      : String(row.last_posting_error)) === FULL_REVERSAL_ALREADY_POSTED
  );
}

function isReadyForMeToPostRow(row: Row): boolean {
  if (text(row.entry_origin) !== "MANUAL") return false;
  const status = text(row.status);
  if (status === "Submitted") return true;
  return status === "Failed" && !isFullReversalConflict(row);
}

/** Candidate rows after SQL-side filters plus in-memory search/department/accountType/unbalanced/queue refinement. */
async function fetchCandidateRows(
  p: ListParams,
  actorId: number,
  statusOverride?: string | null
): Promise<Row[]> {
  const plan = buildFilterPlan(p, actorId, statusOverride);
  let rows = await fetchAllRows("adjusting_entries", plan.filter, ENTRY_FIELDS, "id");

  const needsDetails = plan.needsDepartment || plan.needsAccountType || plan.needsUnbalanced;
  const detailsByEntry = needsDetails
    ? await fetchDetailsByEntry(rows.map((row) => fk(row.id) ?? 0))
    : new Map<number, Row[]>();

  let usersById = new Map<number, Row>();
  if (plan.needsSearch) {
    usersById = await fetchUsers(
      distinctIds(
        rows.flatMap((row) => [fk(row.creator), fk(row.submitted_by), fk(row.approved_by), fk(row.posted_by)])
      )
    );
  }

  let coaTypeById = new Map<number, number | null>();
  if (plan.needsAccountType) {
    const coaIds = distinctIds([...detailsByEntry.values()].flatMap((ds) => ds.map((d) => fk(d.coa_id))));
    const coas = await fetchRowsByIds("chart_of_accounts", "coa_id", coaIds, "coa_id,account_type");
    coaTypeById = new Map(coas.map((row) => [fk(row.coa_id) as number, fk(row.account_type)]));
  }

  const needle = (p.search ?? "").toLowerCase();
  rows = rows.filter((row) => {
    const id = fk(row.id);
    if (plan.needsQueueReadyExact && !isReadyForMeToPostRow(row)) return false;

    if (plan.needsSearch) {
      const fields = [
        text(row.je_no),
        text(row.reference),
        row.description == null ? null : String(row.description),
        text(row.source_je_no),
        name2(usersById.get(fk(row.creator) ?? -1)),
        name2(usersById.get(fk(row.submitted_by) ?? -1)),
        name2(usersById.get(fk(row.approved_by) ?? -1)),
        name2(usersById.get(fk(row.posted_by) ?? -1)),
      ];
      if (!fields.some((field) => field !== null && field.toLowerCase().includes(needle))) return false;
    }

    if (plan.needsDepartment) {
      const details = id === null ? [] : detailsByEntry.get(id) ?? [];
      const headerDepartment = fk(row.department);
      const matches = details.some((detail) => (fk(detail.department_id) ?? headerDepartment) === p.departmentId);
      if (!matches) return false;
    }

    if (plan.needsAccountType) {
      const details = id === null ? [] : detailsByEntry.get(id) ?? [];
      const matches = details.some((detail) => coaTypeById.get(fk(detail.coa_id) ?? -1) === p.accountTypeId);
      if (!matches) return false;
    }

    if (plan.needsUnbalanced) {
      const details = id === null ? [] : detailsByEntry.get(id) ?? [];
      if (!details.length) return false;
      const totals = entryTotals(details);
      if (totals.debit === totals.credit) return false;
    }

    return true;
  });

  return rows;
}

async function fetchActivityByEntry(entryIds: readonly number[]): Promise<Map<number, string>> {
  const activity = new Map<number, string>();
  if (!entryIds.length) return activity;
  for (const group of chunk(entryIds, 100)) {
    const events = await fetchAllRows(
      "adjusting_entry_audit_events",
      { entry_id: { _in: group } },
      "entry_id,occurred_at",
      "-occurred_at,-id"
    );
    for (const event of events) {
      const entryId = fk(event.entry_id);
      const occurred = dateTimeText(event.occurred_at);
      if (entryId === null || !occurred) continue;
      const current = activity.get(entryId);
      if (!current || occurred > current) activity.set(entryId, occurred);
    }
  }
  return activity;
}

function compareNullable(a: string | number | null, b: string | number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).toLowerCase().localeCompare(String(b).toLowerCase()) || String(a).localeCompare(String(b));
}

async function sortEntryRows(rows: Row[], p: ListParams): Promise<Row[]> {
  const activity =
    p.sortProp === "lastActivity"
      ? await fetchActivityByEntry(rows.map((row) => fk(row.id) ?? 0))
      : new Map<number, string>();
  const valueOf = (row: Row): string | number | null => {
    switch (p.sortProp) {
      case "jeNo":
        return text(row.je_no);
      case "transactionDate":
        return dateOnly(row.transaction_date);
      case "status":
        return text(row.status);
      case "lastActivity": {
        const id = fk(row.id);
        const latest = id === null ? undefined : activity.get(id);
        const created = dateTimeText(row.date_created);
        if (!latest) return created;
        return created && created > latest ? created : latest;
      }
      case "id":
      default:
        return fk(row.id);
    }
  };
  return [...rows].sort((a, b) => {
    const primary = compareNullable(valueOf(a), valueOf(b)) * (p.sortAsc ? 1 : -1);
    if (primary !== 0) return primary;
    return (fk(b.id) ?? 0) - (fk(a.id) ?? 0);
  });
}

interface EnrichContext {
  detailsByEntry: Map<number, Row[]>;
  totalsByEntry: Map<number, { debit: bigint; credit: bigint }>;
  auditsByEntry: Map<number, Row[]>;
  usersById: Map<number, Row>;
  divisionNames: Map<number, string | null>;
  departmentNames: Map<number, string | null>;
  coaById: Map<number, Row>;
}

async function buildEnrichContext(rows: readonly Row[], includeDetails: boolean): Promise<EnrichContext> {
  const ids = distinctIds(rows.map((row) => fk(row.id)));

  const detailsByEntry = await fetchDetailsByEntry(ids);
  const totalsByEntry = new Map<number, { debit: bigint; credit: bigint }>();
  for (const id of ids) totalsByEntry.set(id, entryTotals(detailsByEntry.get(id)));

  const auditsByEntry = new Map<number, Row[]>();
  for (const group of chunk(ids, 100)) {
    const events = await fetchAllRows(
      "adjusting_entry_audit_events",
      { entry_id: { _in: group } },
      "id,entry_id,action,actor_user_id,occurred_at",
      "id"
    );
    for (const event of events) {
      const entryId = fk(event.entry_id);
      if (entryId === null) continue;
      auditsByEntry.set(entryId, [...(auditsByEntry.get(entryId) ?? []), event]);
    }
  }

  const userIds = distinctIds([
    ...rows.flatMap((row) => [
      fk(row.creator),
      fk(row.prepared_by),
      fk(row.submitted_by),
      fk(row.approved_by),
      fk(row.posted_by),
      fk(row.rejected_by),
      fk(row.cancelled_by),
    ]),
    ...[...auditsByEntry.values()].flat().map((event) => fk(event.actor_user_id)),
  ]);
  const usersById = await fetchUsers(userIds);

  const divisionNames = new Map<number, string | null>();
  const divisionIds = distinctIds(rows.map((row) => fk(row.division)));
  if (divisionIds.length) {
    const divisions = await fetchRowsByIds("division", "division_id", divisionIds, "division_id,division_name");
    for (const row of divisions) divisionNames.set(fk(row.division_id) as number, text(row.division_name));
  }

  const departmentNames = new Map<number, string | null>();
  const departmentIds = distinctIds([
    ...rows.map((row) => fk(row.department)),
    ...(includeDetails
      ? [...detailsByEntry.values()].flat().map((detail) => fk(detail.department_id))
      : []),
  ]);
  if (departmentIds.length) {
    const departments = await fetchRowsByIds(
      "department",
      "department_id",
      departmentIds,
      "department_id,department_name"
    );
    for (const row of departments) departmentNames.set(fk(row.department_id) as number, text(row.department_name));
  }

  const coaById = new Map<number, Row>();
  if (includeDetails) {
    const coaIds = distinctIds([...detailsByEntry.values()].flat().map((detail) => fk(detail.coa_id)));
    if (coaIds.length) {
      const coas = await fetchRowsByIds("chart_of_accounts", "coa_id", coaIds, "coa_id,gl_code,account_title");
      for (const row of coas) coaById.set(fk(row.coa_id) as number, row);
    }
  }

  return { detailsByEntry, totalsByEntry, auditsByEntry, usersById, divisionNames, departmentNames, coaById };
}

function latestCreatedEdited(events: readonly Row[]): Row[] {
  return events
    .filter((event) => text(event.action) === "Created" || text(event.action) === "Edited")
    .sort((a, b) => {
      const byTime = (dateTimeText(b.occurred_at) ?? "").localeCompare(dateTimeText(a.occurred_at) ?? "");
      if (byTime !== 0) return byTime;
      return (fk(b.id) ?? 0) - (fk(a.id) ?? 0);
    });
}

function mapEntry(row: Row, ctx: EnrichContext, includeDetails: boolean): AdjustingEntry {
  const id = fk(row.id) ?? 0;
  const events = ctx.auditsByEntry.get(id) ?? [];
  const createdEdited = latestCreatedEdited(events);
  const preparedById = fk(row.prepared_by);
  const preparerId = preparedById ?? fk(createdEdited[0]?.actor_user_id);
  const preparerName =
    name2(ctx.usersById.get(preparerId ?? -1)) ??
    (preparerId !== null ? `User #${preparerId}` : null);
  const preparedEvent = createdEdited.find(
    (event) => preparedById === null || fk(event.actor_user_id) === preparedById
  );
  const preparedAt = dateTimeText(preparedEvent?.occurred_at) ?? dateTimeText(row.date_created);
  const totals = ctx.totalsByEntry.get(id) ?? { debit: 0n, credit: 0n };
  const status = text(row.status) ?? "";

  let details: AdjustingEntryDetail[] = [];
  if (includeDetails) {
    const sorted = [...(ctx.detailsByEntry.get(id) ?? [])].sort((a, b) => (fk(a.id) ?? 0) - (fk(b.id) ?? 0));
    details = sorted.map((detail) => {
      const coaId = fk(detail.coa_id);
      const coa = coaId === null ? undefined : ctx.coaById.get(coaId);
      const departmentId = fk(detail.department_id);
      return {
        id: fk(detail.id),
        coaId,
        accountNumber: coa ? text(coa.gl_code) : null,
        accountTitle: coa ? text(coa.account_title) : null,
        debit: moneyNumber(centsOf(detail.debit)),
        credit: moneyNumber(centsOf(detail.credit)),
        departmentId,
        departmentName: departmentId === null ? null : (ctx.departmentNames.get(departmentId) ?? null),
        description: detail.line_description == null ? null : String(detail.line_description),
        originalDetailId: fk(detail.original_detail_id),
      };
    });
  }

  const dto = {
    id,
    jeNo: text(row.je_no),
    transactionDate: dateOnly(row.transaction_date) ?? "",
    description: row.description == null ? "" : String(row.description),
    status,
    finallyRejected: events.some((event) => text(event.action) === "Rejected Finally"),
    reference: text(row.reference),
    entryOrigin: (text(row.entry_origin) ?? "MANUAL") as AdjustingEntry["entryOrigin"],
    entryKind: (text(row.entry_kind) ?? "ADJUSTMENT") as AdjustingEntry["entryKind"],
    reversalMode: (text(row.reversal_mode) ?? null) as AdjustingEntry["reversalMode"],
    originalEntryId: fk(row.original_entry_id),
    version: Number(row.version ?? 0),
    preparedBy: preparedById,
    preparedByName: preparerName,
    preparedAt,
    submittedBy: fk(row.submitted_by),
    submittedByName: name2(ctx.usersById.get(fk(row.submitted_by) ?? -1)),
    submittedAt: dateTimeText(row.submitted_at),
    approvedBy: fk(row.approved_by),
    approvedByName: name2(ctx.usersById.get(fk(row.approved_by) ?? -1)),
    approvedAt: dateTimeText(row.approved_at),
    postedBy: fk(row.posted_by),
    postedByName: name2(ctx.usersById.get(fk(row.posted_by) ?? -1)),
    rejectedBy: fk(row.rejected_by),
    rejectedByName: name2(ctx.usersById.get(fk(row.rejected_by) ?? -1)),
    rejectedAt: dateTimeText(row.rejected_at),
    cancelledBy: fk(row.cancelled_by),
    cancelledByName: name2(ctx.usersById.get(fk(row.cancelled_by) ?? -1)),
    cancelledAt: dateTimeText(row.cancelled_at),
    lastPostingError: row.last_posting_error == null ? null : String(row.last_posting_error),
    canCancelAfterReversalConflict:
      status === "Failed" &&
      text(row.entry_kind) === "REVERSAL" &&
      text(row.reversal_mode) === "FULL" &&
      (row.last_posting_error == null ? "" : String(row.last_posting_error)) ===
        FULL_REVERSAL_ALREADY_POSTED,
    lastPostingAttemptAt: dateTimeText(row.last_posting_attempt_at),
    divisionId: fk(row.division),
    divisionName: fk(row.division) === null ? null : (ctx.divisionNames.get(fk(row.division) as number) ?? null),
    departmentId: fk(row.department),
    departmentName:
      fk(row.department) === null ? null : (ctx.departmentNames.get(fk(row.department) as number) ?? null),
    creatorId: fk(row.creator),
    creatorName: name2(ctx.usersById.get(fk(row.creator) ?? -1)),
    dateCreated: dateTimeText(row.date_created),
    datePosted: dateTimeText(row.date_posted),
    sourceJeNo: text(row.source_je_no),
    sourceJeGroupCounter: fk(row.source_je_group_counter),
    sourceModule: text(row.source_module),
    sourceTransactionRef: text(row.source_transaction_ref),
    sourceTransactionDate: dateOnly(row.source_transaction_date),
    totalDebit: moneyNumber(totals.debit),
    totalCredit: moneyNumber(totals.credit),
    variance: moneyNumber(totals.debit - totals.credit),
    details,
  };
  return dto as unknown as AdjustingEntry;
}

async function enrichRows(rows: readonly Row[], includeDetails: boolean): Promise<AdjustingEntry[]> {
  if (!rows.length) return [];
  const ctx = await buildEnrichContext(rows, includeDetails);
  return rows.map((row) => mapEntry(row, ctx, includeDetails));
}

function pageShape(content: AdjustingEntry[], page: number, size: number, total: number): AdjustingEntryPage {
  const totalPages = size === 0 ? 0 : Math.ceil(total / size);
  return {
    content,
    number: page,
    size,
    totalElements: total,
    totalPages,
    first: page === 0,
    last: page >= totalPages - 1,
  };
}

const SORT_FIELDS: Record<string, string> = {
  id: "id",
  jeNo: "je_no",
  transactionDate: "transaction_date",
  status: "status",
};

export async function listEntries(params: URLSearchParams, actor: AjeActor): Promise<AdjustingEntryPage> {
  const p = parseListParams(params);
  const plan = buildFilterPlan(p, actor.actorId);
  const needsInMemory =
    plan.needsSearch ||
    plan.needsDepartment ||
    plan.needsAccountType ||
    plan.needsUnbalanced ||
    plan.needsQueueReadyExact;

  if (!needsInMemory && p.sortProp !== "lastActivity") {
    const field = SORT_FIELDS[p.sortProp] ?? "id";
    const sort = field === "id" ? `${p.sortAsc ? "" : "-"}id` : `${p.sortAsc ? "" : "-"}${field},-id`;
    const query = new URLSearchParams({ fields: ENTRY_FIELDS, sort, limit: String(p.size), offset: String(p.page * p.size) });
    if (plan.filter) query.set("filter", JSON.stringify(plan.filter));
    const { items, total } = await directusItemsPage<Row>("adjusting_entries", query);
    const content = await enrichRows(items, false);
    return pageShape(content, p.page, p.size, total);
  }

  const rows = await fetchCandidateRows(p, actor.actorId);
  const sorted = await sortEntryRows(rows, p);
  const pageRows = sorted.slice(p.page * p.size, p.page * p.size + p.size);
  const content = await enrichRows(pageRows, false);
  return pageShape(content, p.page, p.size, sorted.length);
}

export async function getSummary(params: URLSearchParams, actor: AjeActor): Promise<AdjustingEntrySummary> {
  const p = parseListParams(params, true);
  const rows = await fetchCandidateRows(p, actor.actorId);
  const detailsByEntry = await fetchDetailsByEntry(rows.map((row) => fk(row.id) ?? 0));

  const summary: AdjustingEntrySummary = {
    draft: 0,
    forRevision: 0,
    posted: 0,
    voided: 0,
    imbalanced: 0,
    postedImbalanced: 0,
    totalRecords: 0,
    submitted: 0,
    approved: 0,
    rejected: 0,
    cancelled: 0,
    failed: 0,
    postedDebit: 0,
    postedCredit: 0,
    awaitingMyReview: 0,
    readyForMeToPost: 0,
    myDrafts: 0,
  };
  let postedDebit = 0n;
  let postedCredit = 0n;

  for (const row of rows) {
    const id = fk(row.id);
    const totals = entryTotals(id === null ? [] : detailsByEntry.get(id));
    const imbalanced = totals.debit !== totals.credit;
    summary.totalRecords += 1;
    switch (text(row.status)) {
      case "Draft":
        summary.draft += 1;
        if (imbalanced) summary.imbalanced += 1;
        break;
      case "For Revision":
        summary.forRevision += 1;
        if (imbalanced) summary.imbalanced += 1;
        break;
      case "Submitted":
        summary.submitted += 1;
        break;
      case "Approved":
        summary.approved += 1;
        break;
      case "Posted":
        summary.posted += 1;
        if (imbalanced) summary.postedImbalanced += 1;
        postedDebit += totals.debit;
        postedCredit += totals.credit;
        break;
      case "Rejected":
        summary.rejected += 1;
        break;
      case "Cancelled":
        summary.cancelled += 1;
        break;
      case "Failed":
        summary.failed += 1;
        break;
      case "Voided":
        summary.voided += 1;
        break;
      default:
        break;
    }
    if (text(row.entry_origin) === "MANUAL" && text(row.status) === "Submitted") {
      summary.awaitingMyReview += 1;
    }
    if (isReadyForMeToPostRow(row)) summary.readyForMeToPost += 1;
    if (
      (text(row.status) === "Draft" || text(row.status) === "For Revision") &&
      text(row.entry_origin) === "MANUAL" &&
      fk(row.creator) === actor.actorId
    ) {
      summary.myDrafts += 1;
    }
  }

  if (p.workspace === "creation") {
    const cancelledRows = await fetchCandidateRows(p, actor.actorId, "Cancelled");
    summary.cancelled = cancelledRows.length;
  }

  summary.postedDebit = moneyNumber(postedDebit);
  summary.postedCredit = moneyNumber(postedCredit);
  return summary;
}

async function fetchEntryRow(id: number): Promise<Row> {
  const rows = await directusItems<Row>(
    "adjusting_entries",
    new URLSearchParams({
      fields: ENTRY_FIELDS,
      filter: JSON.stringify({ id: { _eq: id } }),
      limit: "1",
    })
  );
  if (!rows[0]) notFound("Adjusting entry not found");
  return rows[0];
}

export async function getEntry(id: number): Promise<AdjustingEntry> {
  const row = await fetchEntryRow(id);
  const [entry] = await enrichRows([row], true);
  return entry;
}

export async function reportEntries(params: URLSearchParams, actor: AjeActor): Promise<AdjustingEntry[]> {
  const p = parseListParams(params, true);
  const rows = await fetchCandidateRows(p, actor.actorId);
  const sorted = await sortEntryRows(rows, p);
  return enrichRows(sorted, false);
}

export async function listAccounts(): Promise<AjeAccount[]> {
  const rows = await fetchAllRows(
    "chart_of_accounts",
    null,
    "coa_id,gl_code,account_title,status,account_type.id,account_type.account_name,bsis_code.id,bsis_code.bsis_code",
    "gl_code,coa_id"
  );
  return rows
    .filter((row) => (text(row.status) ?? "").toLowerCase() !== "inactive")
    .map((row) => {
      const accountType = row.account_type as Row | null;
      const bsis = row.bsis_code as Row | string | null;
      const bsisCode = bsis !== null && typeof bsis === "object" ? text(bsis.bsis_code) : text(bsis);
      return {
        id: fk(row.coa_id) ?? 0,
        label: `${row.gl_code ?? "null"} - ${row.account_title ?? "null"}`,
        accountTypeId: fk(row.account_type),
        accountTypeName:
          accountType !== null && typeof accountType === "object" ? text(accountType.account_name) : null,
        departmentRequired: bsisCode === "IS",
      };
    });
}

interface SourceJournalInternal {
  dto: AdjustingEntrySourceJournal;
  rows: GlRow[];
}

async function loadSourceJournal(jeNoRaw: string): Promise<SourceJournalInternal> {
  const jeNo = jeNoRaw.trim();
  if (!jeNo) bad("JE No. is required");
  const rows = await getGlRowsByJeNo(jeNo, true);
  if (!rows.length) notFound("Source journal entry not found");
  const modules = new Set(rows.map((row) => row.sourceModule));
  if (modules.size !== 1) conflict("The journal number identifies multiple source modules.");
  const first = rows[0];
  let eligible =
    (first.status ?? "").toLowerCase() === "posted" || (first.status ?? "").toLowerCase() === "dispatched";
  if (first.sourceModule === "Disbursement") {
    eligible = await disbursementPostedExists(first.transactionRef);
  }
  if (!eligible) conflict("The original journal is not posted or eligible for adjustment.");
  const dto: AdjustingEntrySourceJournal = {
    jeNo: first.jeNo,
    jeGroupCounter: first.jeGroupCounter,
    sourceModule: first.sourceModule,
    transactionRef: first.transactionRef,
    transactionDate: first.transactionDate,
    description: first.description,
    status: first.status,
    division: first.division,
    divisionName: first.divisionName,
    department: first.department,
    departmentName: first.departmentName,
    creator: first.creator,
    details: rows.map((row) => ({
      coaId: row.coaId,
      accountNumber: row.accountNumber,
      accountTitle: row.accountTitle,
      departmentId: fk(row.department),
      departmentName: row.departmentName,
      debit: moneyNumber(row.debitCents),
      credit: moneyNumber(row.creditCents),
    })),
  };
  return { dto, rows };
}

export async function getSourceJournal(jeNo: string): Promise<AdjustingEntrySourceJournal> {
  return (await loadSourceJournal(jeNo)).dto;
}

export async function searchSourceJournals(query: string, limitRaw: string | null, pageRaw?: string | null) {
  const q = query.trim();
  if (q.length === 1) return [];
  let limit = 10;
  if (limitRaw !== null && limitRaw !== "") {
    const parsed = Number(limitRaw);
    if (Number.isFinite(parsed)) limit = Math.trunc(parsed);
  }
  limit = Math.max(1, Math.min(25, limit));
  let page = 0;
  if (pageRaw !== null && pageRaw !== undefined && pageRaw !== "") {
    const parsed = Number(pageRaw);
    if (Number.isFinite(parsed)) page = Math.trunc(parsed);
  }
  page = Math.max(0, page);
  return searchGlSummaries(q, limit, page * limit);
}

function normalizeJeList(input: unknown): string[] {
  if (!Array.isArray(input)) bad("Expected a list of journal numbers.");
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of input) {
    const jeNo = typeof value === "string" ? value.trim() : "";
    if (jeNo && !seen.has(jeNo)) {
      seen.add(jeNo);
      result.push(jeNo);
    }
  }
  return result;
}

function toSourceTotals(sourceJeNo: string, debit: bigint, credit: bigint): AdjustingEntrySourceTotals {
  return {
    sourceJeNo,
    totalDebit: moneyNumber(debit),
    totalCredit: moneyNumber(credit),
    variance: moneyNumber(debit - credit),
  };
}

export async function postedTotals(input: unknown): Promise<AdjustingEntrySourceTotals[]> {
  const jeNos = normalizeJeList(input);
  if (!jeNos.length) return [];
  const entries = await fetchAllRows(
    "adjusting_entries",
    { status: { _eq: "Posted" }, source_je_no: { _in: jeNos } },
    "id,source_je_no"
  );
  if (!entries.length) return [];
  const detailsByEntry = await fetchDetailsByEntry(entries.map((row) => fk(row.id) ?? 0));
  const grouped = new Map<string, { debit: bigint; credit: bigint }>();
  for (const entry of entries) {
    const sourceJeNo = text(entry.source_je_no);
    const id = fk(entry.id);
    const details = id === null ? [] : detailsByEntry.get(id) ?? [];
    if (!sourceJeNo || !details.length) continue;
    const totals = entryTotals(details);
    const current = grouped.get(sourceJeNo) ?? { debit: 0n, credit: 0n };
    grouped.set(sourceJeNo, { debit: current.debit + totals.debit, credit: current.credit + totals.credit });
  }
  return jeNos
    .filter((jeNo) => grouped.has(jeNo))
    .map((jeNo) => {
      const totals = grouped.get(jeNo) as { debit: bigint; credit: bigint };
      return toSourceTotals(jeNo, totals.debit, totals.credit);
    });
}

export async function sourceTotals(input: unknown): Promise<AdjustingEntrySourceTotals[]> {
  const jeNos = normalizeJeList(input);
  if (!jeNos.length) return [];
  const totals = await glTotals(jeNos);
  return totals.map((total) => toSourceTotals(total.sourceJeNo, total.debitCents, total.creditCents));
}

export async function postedAdjustmentHistory(jeNoRaw: string, excludeId: number | null) {
  const jeNo = jeNoRaw.trim();
  if (!jeNo) bad("Source JE No. is required");

  const filter: Row = { status: { _eq: "Posted" }, source_je_no: { _eq: jeNo } };
  if (excludeId !== null) filter.id = { _neq: excludeId };
  const entryRows = await fetchAllRows(
    "adjusting_entries",
    filter,
    "id,je_no,transaction_date,description,status,entry_kind",
    "-transaction_date,-id"
  );
  const detailsByEntry = await fetchDetailsByEntry(entryRows.map((row) => fk(row.id) ?? 0));
  const coaIds = distinctIds([...detailsByEntry.values()].flat().map((detail) => fk(detail.coa_id)));
  const coas = coaIds.length
    ? await fetchRowsByIds("chart_of_accounts", "coa_id", coaIds, "coa_id,gl_code,account_title")
    : [];
  const coaById = new Map(coas.map((row) => [fk(row.coa_id) as number, row]));

  const entries = entryRows.map((row) => {
    const id = fk(row.id) ?? 0;
    const details = detailsByEntry.get(id) ?? [];
    const totals = entryTotals(details);
    const sortedDetails = [...details].sort((a, b) => {
      const aId = fk(a.id);
      const bId = fk(b.id);
      if (aId === null && bId === null) return 0;
      if (aId === null) return 1;
      if (bId === null) return -1;
      return aId - bId;
    });
    return {
      id,
      jeNo: text(row.je_no),
      transactionDate: dateOnly(row.transaction_date),
      description: row.description == null ? null : String(row.description),
      status: text(row.status),
      totalDebit: moneyNumber(totals.debit),
      totalCredit: moneyNumber(totals.credit),
      variance: moneyNumber(totals.debit - totals.credit),
      details: sortedDetails.map((detail) => {
        const coaId = fk(detail.coa_id);
        const coa = coaId === null ? undefined : coaById.get(coaId);
        return {
          id: fk(detail.id),
          coaId,
          accountNumber: coa ? text(coa.gl_code) : null,
          accountTitle: coa ? text(coa.account_title) : null,
          debit: moneyNumber(centsOf(detail.debit)),
          credit: moneyNumber(centsOf(detail.credit)),
        };
      }),
    };
  });

  const kindById = new Map(entryRows.map((row) => [fk(row.id) ?? 0, text(row.entry_kind)]));
  const debitById = new Map(
    entryRows.map((row) => {
      const id = fk(row.id) ?? 0;
      return [id, entryTotals(detailsByEntry.get(id)).debit] as const;
    })
  );
  const totalDebitCents = entries.reduce((sum, entry) => sum + (debitById.get(entry.id) ?? 0n), 0n);
  const creditFromDetails = entryRows.reduce((sum, row) => {
    const id = fk(row.id);
    return sum + entryTotals(id === null ? [] : detailsByEntry.get(id)).credit;
  }, 0n);

  const source = await loadSourceJournal(jeNo);
  const sourceTotalDebitCents = source.rows.reduce((sum, row) => sum + row.debitCents, 0n);

  const adjustmentIds = entries.filter((entry) => kindById.get(entry.id) === "ADJUSTMENT").map((entry) => entry.id);
  const consumedCents = entries
    .filter((entry) => kindById.get(entry.id) === "ADJUSTMENT")
    .reduce((sum, entry) => sum + (debitById.get(entry.id) ?? 0n), 0n);
  let restoredCents = 0n;
  if (adjustmentIds.length) {
    const reversals = await fetchAllRows(
      "adjusting_entries",
      { status: { _eq: "Posted" }, entry_kind: { _eq: "REVERSAL" }, original_entry_id: { _in: adjustmentIds } },
      "id"
    );
    const reversalDetails = await fetchDetailsByEntry(reversals.map((row) => fk(row.id) ?? 0));
    for (const reversal of reversals) {
      const id = fk(reversal.id);
      restoredCents += entryTotals(id === null ? [] : reversalDetails.get(id)).debit;
    }
  }
  const netConsumedCents = consumedCents - restoredCents > 0n ? consumedCents - restoredCents : 0n;
  const remainingCents =
    sourceTotalDebitCents - netConsumedCents > 0n ? sourceTotalDebitCents - netConsumedCents : 0n;

  return {
    sourceJeNo: jeNo,
    totalDebit: moneyNumber(totalDebitCents),
    totalCredit: moneyNumber(creditFromDetails),
    variance: moneyNumber(totalDebitCents - creditFromDetails),
    sourceTotalDebit: moneyNumber(sourceTotalDebitCents),
    netConsumedDebit: moneyNumber(netConsumedCents),
    remainingEligibleDebit: moneyNumber(remainingCents),
    entries,
  };
}

export async function reversalPreview(entryId: number): Promise<AjeReversalPreview> {
  const row = await fetchEntryRow(entryId);
  const [original] = await enrichRows([row], true);
  const details = [...(await fetchDetailsByEntry([entryId])).get(entryId) ?? []].sort(
    (a, b) => (fk(a.id) ?? 0) - (fk(b.id) ?? 0)
  );
  const totals = entryTotals(details);

  if (text(row.entry_origin) !== "MANUAL" || text(row.source_module) === "BANK_RECONCILIATION") {
    conflict("System journals are managed by their originating module.");
  }
  if (text(row.status) !== "Posted") {
    conflict(`This action is unavailable while the entry is ${text(row.status) ?? ""}.`);
  }
  if (text(row.entry_kind) !== "ADJUSTMENT") {
    conflict("A reversal cannot itself be reversed here.");
  }
  if (totals.debit <= 0n || totals.debit !== totals.credit) {
    bad("Cannot submit or post this entry. Total debits must equal total credits.");
  }

  const allocations = await fetchAllRows(
    "adjusting_entry_reversal_allocations",
    { original_entry_id: { _eq: entryId } },
    "original_detail_id,amount"
  );
  const usedByDetail = new Map<number, bigint>();
  for (const allocation of allocations) {
    const detailId = fk(allocation.original_detail_id);
    if (detailId === null) continue;
    usedByDetail.set(detailId, (usedByDetail.get(detailId) ?? 0n) + centsOf(allocation.amount));
  }

  const lines = details.map((detail) => {
    const detailId = fk(detail.id) ?? 0;
    const debit = centsOf(detail.debit);
    const credit = centsOf(detail.credit);
    const reversed = usedByDetail.get(detailId) ?? 0n;
    return {
      originalDetailId: detailId,
      coaId: fk(detail.coa_id) ?? 0,
      accountNumber: original.details.find((line) => line.id === detailId)?.accountNumber ?? "",
      accountTitle: original.details.find((line) => line.id === detailId)?.accountTitle ?? "",
      departmentId: fk(detail.department_id),
      departmentName: original.details.find((line) => line.id === detailId)?.departmentName ?? null,
      description: detail.line_description == null ? null : String(detail.line_description),
      originalDebit: moneyNumber(debit),
      originalCredit: moneyNumber(credit),
      reversedAmount: moneyNumber(reversed),
      remainingAmount: moneyNumber(debit + credit - reversed),
    };
  });

  return {
    original,
    canFullReverse: [...usedByDetail.values()].every((value) => value <= 0n),
    lines,
  };
}

export async function getPeriod(): Promise<AjePeriod> {
  const rows = await directusItems<Row>(
    "adjusting_entry_settings",
    new URLSearchParams({
      fields: "closed_through_date,version,updated_by,updated_at",
      filter: JSON.stringify({ id: { _eq: 1 } }),
      limit: "1",
    })
  );
  const row = rows[0];
  if (!row) {
    return { closedThroughDate: null, version: 0, updatedByName: null, updatedAt: null };
  }
  const updatedBy = fk(row.updated_by);
  const users = updatedBy === null ? new Map<number, Row>() : await fetchUsers([updatedBy]);
  return {
    closedThroughDate: dateOnly(row.closed_through_date),
    version: Number(row.version ?? 0),
    updatedByName: name2(users.get(updatedBy ?? -1)),
    updatedAt: dateTimeText(row.updated_at),
  };
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

function mapAttachment(row: Row, usersById: Map<number, Row>): AjeAttachment {
  return {
    id: fk(row.id) ?? 0,
    entryId: fk(row.entry_id) ?? 0,
    fileId: row.file_id == null ? "" : String(row.file_id),
    filename: row.filename == null ? "" : String(row.filename),
    mimeType: row.mime_type == null ? "" : String(row.mime_type),
    fileSize: Number(row.file_size ?? 0),
    state: text(row.state) ?? "",
    uploadedByName: auditName(usersById.get(fk(row.uploaded_by) ?? -1)),
    uploadedAt: dateTimeText(row.uploaded_at) ?? "",
  };
}

async function fetchAttachments(filter: Row, sort: string): Promise<AjeAttachment[]> {
  const rows = await fetchAllRows("adjusting_entry_attachments", filter, ATTACHMENT_FIELDS, sort);
  const usersById = await fetchUsers(distinctIds(rows.map((row) => fk(row.uploaded_by))));
  return rows.map((row) => mapAttachment(row, usersById));
}

export async function attachmentsList(entryIds: readonly number[]): Promise<AjeAttachment[]> {
  if (entryIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    bad("Entry IDs must be positive integers.");
  }
  const distinct = [...new Set(entryIds)];
  if (distinct.length > 100) bad("A maximum of 100 entry IDs can be requested.");
  if (!distinct.length) return [];
  return fetchAttachments(
    { entry_id: { _in: distinct }, state: { _neq: "REMOVED" } },
    "entry_id,id"
  );
}

export async function getEntryAttachments(entryId: number): Promise<AjeAttachment[]> {
  await fetchEntryRow(entryId);
  return fetchAttachments(
    { entry_id: { _eq: entryId }, state: { _neq: "REMOVED" } },
    "id"
  );
}

export async function getAttachmentMetadata(
  entryId: number,
  attachmentId: number
): Promise<AjeAttachment> {
  const rows = await fetchAllRows(
    "adjusting_entry_attachments",
    { entry_id: { _eq: entryId }, id: { _eq: attachmentId } },
    ATTACHMENT_FIELDS,
    "id"
  );
  const row = rows[0];
  if (!row) notFound("Supporting file not found.");
  if (text(row.state) !== "READY") notFound("Supporting file is not available.");
  const usersById = await fetchUsers(distinctIds([fk(row.uploaded_by)]));
  return mapAttachment(row, usersById);
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export interface AuditChange {
  field: string;
  before: string | null;
  after: string | null;
  attachmentId?: number | null;
}

export interface AuditDisplayFact {
  label: string;
  value: string;
}
export interface AuditDisplayLine {
  accountLabel: string;
  debit: string;
  credit: string;
}
export interface AuditDisplay {
  actionLabel: string;
  summary: string;
  facts: AuditDisplayFact[];
  postingLines: AuditDisplayLine[];
  totals: { debit: string; credit: string } | null;
  notice: string | null;
}

export interface AuditEventOut {
  id: number;
  entryId: number | null;
  journalNumber: string | null;
  currentEntryAvailable: boolean;
  currentReference: string | null;
  originalJournalNumber: string | null;
  originalReference: string | null;
  actorUserId: number;
  actorName: string;
  action: string;
  status: string | null;
  occurredAt: string | null;
  reason: string | null;
  changes: AuditChange[];
  currentTotalDebit: number | null;
  currentTotalCredit: number | null;
  display: AuditDisplay | null;
}

interface AuditParams {
  search: string | null;
  userId: number | null;
  action: string | null;
  status: string | null;
  fromDate: string | null;
  toDate: string | null;
  entryId: number | null;
  page: number;
  size: number;
}

function parseAuditParams(params: URLSearchParams): AuditParams {
  let page = 0;
  const pageRaw = params.get("page");
  if (pageRaw !== null && pageRaw !== "") page = Math.max(0, intValue(pageRaw, "page") ?? 0);
  let size = 20;
  const sizeRaw = params.get("size") ?? params.get("pageSize");
  if (sizeRaw !== null && sizeRaw !== "") {
    size = Math.max(1, Math.min(100, intValue(sizeRaw, "page size") ?? 20));
  }
  return {
    search: trimmedOrNull(params.get("search")),
    userId: intValue(params.get("userId"), "user ID"),
    action: trimmedOrNull(params.get("action")),
    status: trimmedOrNull(params.get("status")),
    fromDate: dateValue(params.get("fromDate") ?? params.get("from")),
    toDate: dateValue(params.get("toDate") ?? params.get("to")),
    entryId: intValue(params.get("entryId"), "entry ID"),
    page,
    size,
  };
}

function nextDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + 1);
  return dateOnly(parsed.toISOString()) ?? date;
}

function changeValueText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function decodeChanges(raw: unknown): AuditChange[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return [];
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      return [{ field: "Raw audit details", before: null, after: raw }];
    }
  }
  if (parsed === null || parsed === undefined) return [];
  if (Array.isArray(parsed)) {
    const changes: AuditChange[] = [];
    let valid = true;
    for (const item of parsed) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) {
        valid = false;
        break;
      }
      const record = item as Row;
      if (record.field === null || record.field === undefined) {
        valid = false;
        break;
      }
      const change: AuditChange = {
        field: String(record.field),
        before: changeValueText(record.before),
        after: changeValueText(record.after),
      };
      if (record.attachmentId !== null && record.attachmentId !== undefined) {
        change.attachmentId = fk(record.attachmentId);
      }
      changes.push(change);
    }
    if (valid) return changes;
    return [{ field: "Raw audit details", before: null, after: typeof raw === "string" ? raw : JSON.stringify(parsed) }];
  }
  if (typeof parsed === "object") {
    return Object.entries(parsed as Row).map(([field, value]) => ({
      field,
      before: null,
      after: changeValueText(value),
    }));
  }
  return [{ field: "Raw audit details", before: null, after: typeof raw === "string" ? raw : String(raw) }];
}

const phpMoneyFormatter = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  roundingMode: "halfExpand",
});

export function auditMoneyText(cents: bigint): string {
  return phpMoneyFormatter.format(Number(moneyString(cents)));
}

function auditSummary(action: string, reason: string | null, changes: readonly AuditChange[]): string {
  if (reason !== null && reason.trim() !== "") return reason.trim();
  if (action === "SYSTEM_POSTED") {
    const document = changes.find(
      (change) => change.field === "document" && change.after !== null && change.after.trim() !== ""
    );
    return document ? `System posting for ${document.after}` : "Posted to the General Ledger";
  }
  switch (action) {
    case "Created":
      return "Adjusting entry created";
    case "Edited":
      return "Journal details updated";
    case "Submitted":
      return "Entry submitted";
    case "Approved":
      return "Approved for posting";
    case "Rejected":
    case "Returned for Revision":
      return "Returned for revision";
    case "Workflow Migrated":
      return "Workflow status updated";
    case "Revision Started":
      return "Revision started";
    case "Cancelled":
      return "Entry cancelled";
    case "Posted":
      return "Posted to the General Ledger";
    case "Posting Failed":
      return "Posting failed";
    case "Supporting Document Added":
      return "Supporting document added";
    case "Supporting Document Removed":
      return "Supporting document removed";
    case "Withdrawn": {
      const statusChange = changes.find((change) => change.field === "Status");
      if (statusChange?.after === "Draft") return "Withdrawn to Draft";
      if (statusChange?.after === "For Revision") return "Withdrawn for revision";
      return "Submission withdrawn";
    }
    default:
      return changes.length === 0
        ? "Audit event recorded"
        : `Updated ${changes.map((change) => change.field).join(", ")}`;
  }
}

function recordedText(value: unknown): string | null {
  if (typeof value === "string" || typeof value === "number") return String(value);
  return null;
}

function accountIdentifier(id: string | null): string {
  if (id === null || !/^[0-9]+$/.test(id)) throw new Error("Missing recorded account");
  return `Account #${id}`;
}

function recordedAccount(value: unknown): string {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const account = value as Row;
    const code = recordedText(account.code)?.trim();
    const name = recordedText(account.name)?.trim();
    if (code && name) return `${code} \u00b7 ${name}`;
    if (name) return name;
    if (code) return code;
    return accountIdentifier(recordedText(account.id));
  }
  return accountIdentifier(recordedText(value));
}

function recordedAmount(value: string | null): bigint {
  if (value === null || value.trim() === "") throw new Error("Missing recorded amount");
  return centsOf(value.trim());
}

function buildDisplay(action: string, reason: string | null, changes: readonly AuditChange[]): AuditDisplay {
  const summary = auditSummary(action, reason, changes);
  if (action !== "SYSTEM_POSTED") {
    const notice = changes.some((change) => change.field === "Raw audit details")
      ? "Recorded details are unavailable. View recorded data for the stored details."
      : null;
    return { actionLabel: action, summary, facts: [], postingLines: [], totals: null, notice };
  }

  const fields = new Map<string, string | null>();
  for (const change of changes) fields.set(change.field, change.after);
  const facts: AuditDisplayFact[] = [];
  const document = fields.get("document");
  if (document !== undefined && document !== null && document.trim() !== "") {
    facts.push({ label: "Source document", value: document });
  }
  for (const [label, key] of [
    ["Cash confirmed", "cashConfirmed"],
    ["Reversal", "reversal"],
  ] as const) {
    const value = fields.get(key);
    if (value === "true" || value === "false") {
      facts.push({ label, value: value === "true" ? "Yes" : "No" });
    }
  }

  try {
    let lines: AuditDisplayLine[] = [];
    let totalDebit = 0n;
    let totalCredit = 0n;
    if (fields.has("lines")) {
      const recorded = fields.get("lines");
      if (recorded === null) throw new Error("Missing recorded lines");
      let parsed: unknown = recorded;
      if (typeof recorded === "string") parsed = JSON.parse(recorded) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0) throw new Error("Missing recorded lines");
      for (const item of parsed) {
        if (item === null || typeof item !== "object") throw new Error("Missing recorded lines");
        const line = item as Row;
        const debit = recordedAmount(recordedText(line.debit));
        const credit = recordedAmount(recordedText(line.credit));
        lines.push({
          accountLabel: recordedAccount(line.account),
          debit: auditMoneyText(debit),
          credit: auditMoneyText(credit),
        });
        totalDebit += debit;
        totalCredit += credit;
      }
    } else {
      const amount = recordedAmount(fields.get("amount") ?? null);
      lines = [
        {
          accountLabel: accountIdentifier(fields.get("debitAccountId") ?? null),
          debit: auditMoneyText(amount),
          credit: auditMoneyText(0n),
        },
        {
          accountLabel: accountIdentifier(fields.get("creditAccountId") ?? null),
          debit: auditMoneyText(0n),
          credit: auditMoneyText(amount),
        },
      ];
      totalDebit = amount;
      totalCredit = amount;
    }
    return {
      actionLabel: "System posted",
      summary,
      facts,
      postingLines: lines,
      totals: { debit: auditMoneyText(totalDebit), credit: auditMoneyText(totalCredit) },
      notice: null,
    };
  } catch {
    return {
      actionLabel: "System posted",
      summary,
      facts,
      postingLines: [],
      totals: null,
      notice: "Recorded posting details are unavailable. View recorded data for the stored details.",
    };
  }
}

async function fetchAuditEvents(p: AuditParams, includeTotals: boolean): Promise<AuditEventOut[]> {
  const conditions: Row[] = [];
  if (p.userId !== null) conditions.push({ actor_user_id: { _eq: p.userId } });
  if (p.action) conditions.push({ action: { _eq: p.action } });
  if (p.entryId !== null) conditions.push({ entry_id: { _eq: p.entryId } });
  if (p.fromDate) conditions.push({ occurred_at: { _gte: `${p.fromDate}T00:00:00` } });
  if (p.toDate) conditions.push({ occurred_at: { _lt: `${nextDay(p.toDate)}T00:00:00` } });
  const filter = conditions.length === 0 ? null : conditions.length === 1 ? conditions[0] : { _and: conditions };

  const rows = await fetchAllRows("adjusting_entry_audit_events", filter, AUDIT_FIELDS, "-occurred_at,-id");

  const usersById = await fetchUsers(distinctIds(rows.map((row) => fk(row.actor_user_id))));
  const linkedIds = distinctIds(rows.map((row) => fk(row.entry_id)));
  const linkedRows = linkedIds.length
    ? await fetchRowsByIds(
        "adjusting_entries",
        "id",
        linkedIds,
        "id,status,reference,source_je_no,source_transaction_ref"
      )
    : [];
  const linkedById = new Map(linkedRows.map((row) => [fk(row.id) as number, row]));

  const needle = (p.search ?? "").toLowerCase();
  const filtered = rows.filter((row) => {
    const linked = linkedById.get(fk(row.entry_id) ?? -1);
    if (p.status && text(linked?.status) !== p.status) return false;
    if (p.search) {
      const fields = [
        text(row.journal_number),
        linked ? text(linked.reference) : null,
        row.reason == null ? null : String(row.reason),
        auditName(usersById.get(fk(row.actor_user_id) ?? -1)) || null,
      ];
      if (!fields.some((field) => field !== null && field.toLowerCase().includes(needle))) return false;
    }
    return true;
  });

  let totalsByEntry = new Map<number, { debit: bigint; credit: bigint }>();
  if (includeTotals) {
    const pageLinkedIds = distinctIds(filtered.map((row) => fk(row.entry_id)));
    const detailsByEntry = await fetchDetailsByEntry(pageLinkedIds);
    // Totals are computed for the supplied (already full) set; paging happens in auditList
    // by slicing these mapped events, and export callers pass includeTotals=false.
    totalsByEntry = new Map(
      pageLinkedIds.map((id) => [id, entryTotals(detailsByEntry.get(id))])
    );
  }

  return filtered.map((row) => {
    const entryId = fk(row.entry_id);
    const linked = entryId === null ? undefined : linkedById.get(entryId);
    const changes = decodeChanges(row.change_details);
    const action = text(row.action) ?? "";
    const totals = entryId === null || !linked ? undefined : totalsByEntry.get(entryId);
    return {
      id: fk(row.id) ?? 0,
      entryId,
      journalNumber: text(row.journal_number),
      currentEntryAvailable: linked !== undefined,
      currentReference: linked ? text(linked.reference) : null,
      originalJournalNumber: linked ? text(linked.source_je_no) : null,
      originalReference: linked ? text(linked.source_transaction_ref) : null,
      actorUserId: fk(row.actor_user_id) ?? 0,
      actorName: auditName(usersById.get(fk(row.actor_user_id) ?? -1)),
      action,
      status: linked ? text(linked.status) : null,
      occurredAt: dateTimeText(row.occurred_at),
      reason: row.reason == null ? null : String(row.reason),
      changes,
      currentTotalDebit:
        includeTotals && entryId !== null && linked ? moneyNumber(totals?.debit ?? 0n) : null,
      currentTotalCredit:
        includeTotals && entryId !== null && linked ? moneyNumber(totals?.credit ?? 0n) : null,
      display: buildDisplay(action, row.reason == null ? null : String(row.reason), changes),
    };
  });
}

export async function auditList(params: URLSearchParams): Promise<AjeAuditPage> {
  const p = parseAuditParams(params);
  const events = await fetchAuditEvents(p, true);

  const dayCounts: Record<string, number> = {};
  for (const event of events) {
    const day = event.occurredAt ? event.occurredAt.slice(0, 10) : "unknown";
    const key = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "unknown";
    dayCounts[key] = (dayCounts[key] ?? 0) + 1;
  }

  const total = events.length;
  const totalPages = p.size === 0 ? 0 : Math.ceil(total / p.size);
  const content = events.slice(p.page * p.size, p.page * p.size + p.size);
  return {
    content: content as unknown as AjeAuditPage["content"],
    totalPages,
    totalElements: total,
    number: p.page,
    first: p.page === 0,
    last: p.page >= totalPages - 1,
    dayCounts,
  };
}

export async function auditReportRows(params: URLSearchParams): Promise<AuditEventOut[]> {
  const p = parseAuditParams(params);
  return fetchAuditEvents(p, false);
}

export async function auditUsers(): Promise<Array<{ id: number; name: string }>> {
  const events = await fetchAllRows("adjusting_entry_audit_events", null, "actor_user_id");
  const actorIds = distinctIds(events.map((row) => fk(row.actor_user_id)));
  const usersById = await fetchUsers(actorIds);
  return actorIds
    .filter((id) => usersById.has(id))
    .map((id) => ({ id, name: auditName(usersById.get(id)) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}

