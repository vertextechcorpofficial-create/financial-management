import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { AdjustingEntry, AjeAttachment, AjePeriod } from "../types";
import { AjeAccessError, type AjeActor } from "./access";
import {
  directusCreate,
  directusCreateMany,
  directusDelete,
  directusItems,
  directusUpdate,
} from "./directus";
import {
  centsOf,
  dateOnly,
  dateTimeText,
  fetchAllRows,
  fetchRowsByIds,
  fk,
  moneyString,
  text as textOrNull,
  type Row,
} from "./gl-master";
import { FULL_REVERSAL_ALREADY_POSTED, getEntry, getPeriod, getSourceJournal } from "./query";

/**
 * Directus write-side workflow for Adjusting Journal Entries.
 *
 * Replicates ERP_SERVER AdjustingEntryWorkflowService / AdjustingEntryService /
 * AdjustingEntryRules / AdjustingEntryAttachmentService semantics (messages and
 * statuses included). Directus has no multi-row transaction here, so the ERP
 * transaction + row locks become: fresh reads ("lock-equivalent"), pure
 * validation before any write, and version CAS PATCHes (filter id+version,
 * require exactly one updated row). Partial-write windows are therefore
 * narrower than ERP's but not impossible; this mirrors the bank-reconciliation
 * posting-service pattern in the treasury feature (copied/adapted, not imported).
 *
 * Creation-request fingerprint choice: creation_request_hash is the SHA-256 hex
 * of the canonical JSON (recursively key-sorted) of the raw create request.
 * Spring's Jackson DTO serialization differs, so replay also accepts a
 * best-effort Spring-format fingerprint, and finally falls back to comparing
 * the normalized request content against the stored entry. That fallback is the
 * "resume pre-existing Spring-created rows without hash comparison" path: a
 * Spring row retried with the same key+creator and same content replays even
 * though neither hash format matches. Key+creator match with different content
 * still fails 409, as does any creator mismatch.
 */

export class AjeWorkflowError extends AjeAccessError {}

function bad(message: string): never {
  throw new AjeWorkflowError(400, message);
}
function fail(message: string): never {
  throw new AjeWorkflowError(409, message);
}
function notFound(message = "Adjusting entry not found."): never {
  throw new AjeWorkflowError(404, message);
}

/** Directus stores `datetime` values as literal wall-clock time, so write Manila local time. */
function manilaNow(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}:${value("second")}`;
}

function requiredReason(reason: string | null): string {
  if (reason === null || !reason.trim()) bad("A reason is required for this action.");
  if ((reason as string).length > 4000) bad("The reason must not exceed 4000 characters.");
  return (reason as string).trim();
}

// ---------------------------------------------------------------------------
// Request normalization helpers (raw JSON -> typed values)
// ---------------------------------------------------------------------------

function record(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : null;
}

function strVal(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function intVal(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^[+-]?\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function trimOrNull(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function isValidDateOnly(value: string | null): boolean {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

interface ParsedAmount {
  cents: bigint;
  negative: boolean;
  exceedsTwoDecimals: boolean;
  integerDigitsTooBig: boolean;
}

/** ERP: non-negative, stripTrailingZeros scale <= 2, precision - scale <= 16. Null amount = 0. */
function parseAmount(value: unknown): ParsedAmount | null {
  if (value === null || value === undefined) {
    return { cents: 0n, negative: false, exceedsTwoDecimals: false, integerDigitsTooBig: false };
  }
  let raw: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    raw = String(value);
  } else if (typeof value === "string") {
    raw = value.trim();
    if (!raw) return null;
  } else {
    return null;
  }
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match || (!match[2] && !match[3])) return null;
  const negativeSign = match[1] === "-";
  const intPart = match[2] || "";
  const fracPart = match[3] || "";
  const exponent = match[4] ? Number.parseInt(match[4], 10) : 0;
  const digitsStripped = `${intPart}${fracPart}`.replace(/^0+/, "");
  const digits = BigInt(digitsStripped || "0");
  const negative = negativeSign && digits !== 0n;
  if (!Number.isSafeInteger(exponent) || exponent > 100 || exponent < -100) {
    return { cents: 0n, negative, exceedsTwoDecimals: true, integerDigitsTooBig: true };
  }
  const shift = exponent - fracPart.length + 2;
  let cents: bigint;
  let exceedsTwoDecimals = false;
  if (shift >= 0) {
    cents = digits * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    if (remainder !== 0n) exceedsTwoDecimals = true;
    cents = remainder * 2n >= divisor ? quotient + 1n : quotient;
  }
  const precisionMinusScale = digitsStripped.length - (fracPart.length - exponent);
  return {
    cents: negativeSign ? -cents : cents,
    negative,
    exceedsTwoDecimals,
    integerDigitsTooBig: precisionMinusScale > 16,
  };
}

function amountOrBad(value: unknown): ParsedAmount {
  const parsed = parseAmount(value);
  if (!parsed || parsed.negative || parsed.exceedsTwoDecimals || parsed.integerDigitsTooBig) {
    bad("Amounts must be non-negative with at most two decimal places.");
  }
  return parsed as ParsedAmount;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Row)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return Object.fromEntries(entries.map(([key, item]) => [key, canonical(item)]));
  }
  return value;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Best-effort Spring/Jackson DTO serialization for replay fingerprints:
 * field declaration order, nulls included, saveAsDraft is WRITE_ONLY.
 */
function springFingerprint(rawRequest: unknown): string {
  const req = record(rawRequest) ?? {};
  const line = (value: unknown) => {
    const item = record(value) ?? {};
    return {
      coaId: item.coaId ?? null,
      debit: item.debit ?? null,
      credit: item.credit ?? null,
      departmentId: item.departmentId ?? null,
      description: item.description ?? null,
      originalDetailId: item.originalDetailId ?? null,
    };
  };
  const dto = {
    transactionDate: req.transactionDate ?? null,
    description: req.description ?? null,
    reference: req.reference ?? null,
    entryKind: req.entryKind ?? null,
    reversalMode: req.reversalMode ?? null,
    originalEntryId: req.originalEntryId ?? null,
    version: req.version ?? null,
    creationRequestKey: req.creationRequestKey ?? null,
    divisionId: req.divisionId ?? null,
    departmentId: req.departmentId ?? null,
    sourceJeNo: req.sourceJeNo ?? null,
    sourceJeGroupCounter: req.sourceJeGroupCounter ?? null,
    sourceModule: req.sourceModule ?? null,
    sourceTransactionRef: req.sourceTransactionRef ?? null,
    sourceTransactionDate: req.sourceTransactionDate ?? null,
    details: Array.isArray(req.details) ? req.details.map(line) : [],
  };
  return sha256Hex(JSON.stringify(dto));
}

// ---------------------------------------------------------------------------
// Directus row access
// ---------------------------------------------------------------------------

const ENTRY_FIELDS =
  "id,je_no,transaction_date,description,status,reference,entry_origin,entry_kind,reversal_mode,original_entry_id,version,prepared_by,submitted_by,submitted_at,approved_by,approved_at,posted_by,rejected_by,rejected_at,cancelled_by,cancelled_at,last_posting_error,last_posting_attempt_at,last_posting_attempt_by,division,department,creator,date_created,date_posted,source_je_no,source_je_group_counter,source_module,source_transaction_ref,source_transaction_date,creation_request_key,creation_request_hash";
const DETAIL_FIELDS = "id,aje_id,coa_id,debit,credit,department_id,line_description,original_detail_id";
const ATTACHMENT_FIELDS =
  "id,entry_id,file_id,filename,mime_type,file_size,state,uploaded_by,uploaded_at,removed_by,removed_at";

async function fetchEntryRowMaybe(id: number): Promise<Row | null> {
  const rows = await directusItems<Row>(
    "adjusting_entries",
    new URLSearchParams({
      fields: ENTRY_FIELDS,
      filter: JSON.stringify({ id: { _eq: id } }),
      limit: "1",
    })
  );
  return rows[0] ?? null;
}

async function fetchEntryRow(id: number): Promise<Row> {
  const row = await fetchEntryRowMaybe(id);
  if (!row) notFound();
  return row as Row;
}

async function findByCreationKey(key: string): Promise<Row | null> {
  const rows = await directusItems<Row>(
    "adjusting_entries",
    new URLSearchParams({
      fields: "id,creator,creation_request_hash,je_no",
      filter: JSON.stringify({ creation_request_key: { _eq: key } }),
      limit: "1",
    })
  );
  return rows[0] ?? null;
}

async function fetchDetails(entryId: number): Promise<Row[]> {
  return fetchRowsByIds("adjusting_entry_details", "aje_id", [entryId], DETAIL_FIELDS, "id");
}

async function fetchCoaMap(ids: readonly number[]): Promise<Map<number, Row>> {
  const rows = await fetchRowsByIds(
    "chart_of_accounts",
    "coa_id",
    ids,
    "coa_id,gl_code,account_title,status,bsis_code"
  );
  return new Map(rows.map((row) => [fk(row.coa_id) as number, row]));
}

async function fetchDepartmentMap(ids: readonly number[]): Promise<Map<number, Row>> {
  const rows = await fetchRowsByIds(
    "department",
    "department_id",
    ids,
    "department_id,department_name,parent_division"
  );
  return new Map(rows.map((row) => [fk(row.department_id) as number, row]));
}

async function fetchDivisionName(divisionId: number | null): Promise<string | null> {
  if (divisionId === null) return null;
  const rows = await fetchRowsByIds("division", "division_id", [divisionId], "division_id,division_name");
  return textOrNull(rows[0]?.division_name);
}

async function fetchUserDisplayName(userId: number | null): Promise<string> {
  if (userId === null) return "";
  const rows = await fetchRowsByIds(
    "user",
    "user_id",
    [userId],
    "user_id,user_fname,user_lname"
  );
  const user = rows[0];
  if (!user) return "";
  return [user.user_fname, user.user_lname]
    .filter((part) => part !== null && part !== undefined)
    .map((part) => String(part))
    .join(" ")
    .trim();
}

// ---------------------------------------------------------------------------
// Rules (port of AdjustingEntryRules)
// ---------------------------------------------------------------------------

function requireManual(entry: Row): void {
  if (textOrNull(entry.entry_origin) !== "MANUAL" || textOrNull(entry.source_module) === "BANK_RECONCILIATION") {
    fail("System journals are managed by their originating module.");
  }
}

function requireVersion(entry: Row, expected: number | null): void {
  if (expected === null || Number(entry.version ?? 0) !== expected) {
    fail("This entry changed. Reload it before trying again.");
  }
}

function requireStatus(entry: Row, ...statuses: string[]): void {
  const status = textOrNull(entry.status) ?? "";
  if (!statuses.includes(status)) {
    fail(`This action is unavailable while the entry is ${status}.`);
  }
}

function requireEditable(entry: Row): void {
  requireStatus(entry, "Draft", "For Revision");
}

function entryTotals(details: readonly Row[]): { debit: bigint; credit: bigint } {
  let debit = 0n;
  let credit = 0n;
  for (const detail of details) {
    debit += centsOf(detail.debit);
    credit += centsOf(detail.credit);
  }
  return { debit, credit };
}

function requireBalanced(details: readonly Row[]): void {
  const totals = entryTotals(details);
  if (totals.debit <= 0n || totals.debit !== totals.credit) {
    bad("Cannot submit or post this entry. Total debits must equal total credits.");
  }
}

function requireUniquePairs(
  lines: readonly { coaId: number; departmentId: number | null }[],
  manual: boolean,
  kind: string
): void {
  if (!manual || kind === "REVERSAL") return;
  const firstLineByPair = new Map<string, number>();
  lines.forEach((line, index) => {
    const key = `${line.coaId}:${line.departmentId ?? ""}`;
    const first = firstLineByPair.get(key);
    if (first !== undefined) {
      bad(
        `Lines ${first} and ${index + 1} use the same account and department. Choose a different account or department.`
      );
    }
    firstLineByPair.set(key, index + 1);
  });
}

function requireReversibleRows(original: Row, originalDetails: readonly Row[]): void {
  requireManual(original);
  requireStatus(original, "Posted");
  if (textOrNull(original.entry_kind) !== "ADJUSTMENT") {
    fail("A reversal cannot itself be reversed here.");
  }
  requireBalanced(originalDetails);
}

async function requireReversible(original: Row): Promise<Row[]> {
  const originalId = fk(original.id);
  const details = originalId === null ? [] : await fetchDetails(originalId);
  requireReversibleRows(original, details);
  return details;
}

async function reversedAmounts(originalEntryId: number): Promise<Map<number, bigint>> {
  const used = new Map<number, bigint>();
  const allocations = await fetchAllRows(
    "adjusting_entry_reversal_allocations",
    { original_entry_id: { _eq: originalEntryId } },
    "original_detail_id,amount"
  );
  for (const allocation of allocations) {
    const detailId = fk(allocation.original_detail_id);
    if (detailId === null) continue;
    used.set(detailId, (used.get(detailId) ?? 0n) + centsOf(allocation.amount));
  }
  return used;
}

interface ReversalLineInput {
  originalDetailId: number | null;
  coaId: number;
  departmentId: number | null;
  debitCents: bigint;
  creditCents: bigint;
}

async function validateReversalLines(
  mode: string,
  lines: readonly ReversalLineInput[],
  original: Row,
  originalDetails: readonly Row[]
): Promise<void> {
  requireReversibleRows(original, originalDetails);
  const originalId = fk(original.id) ?? 0;
  const used = await reversedAmounts(originalId);
  const sourceById = new Map<number, Row>();
  for (const detail of originalDetails) {
    const detailId = fk(detail.id);
    if (detailId !== null) sourceById.set(detailId, detail);
  }
  const full = mode === "FULL";
  if (full && [...used.values()].some((value) => value > 0n)) {
    fail(FULL_REVERSAL_ALREADY_POSTED);
  }
  const seen = new Set<number>();
  for (const line of lines) {
    const originalLineId = line.originalDetailId;
    const originalLine = originalLineId === null ? undefined : sourceById.get(originalLineId);
    if (!originalLine || originalLineId === null || seen.has(originalLineId)) {
      bad("Select each original journal line at most once.");
    }
    seen.add(originalLineId);
    if (fk(originalLine.coa_id) !== line.coaId || fk(originalLine.department_id) !== line.departmentId) {
      bad("Reversal accounts and departments must match the original lines.");
    }
    const originalDebit = centsOf(originalLine.debit);
    const originalCredit = centsOf(originalLine.credit);
    if ((originalDebit > 0n && line.debitCents > 0n) || (originalCredit > 0n && line.creditCents > 0n)) {
      bad("Reversal lines must swap the original debit/credit direction.");
    }
    const originalAmount = originalDebit + originalCredit;
    const reverseAmount = line.debitCents + line.creditCents;
    if (reverseAmount > originalAmount - (used.get(originalLineId) ?? 0n)) {
      fail("The requested reversal exceeds the remaining eligible amount.");
    }
    if (full && reverseAmount !== originalAmount) {
      bad("A full reversal must reverse every original amount.");
    }
  }
  if (full && seen.size !== sourceById.size) {
    bad("A full reversal must include every original line.");
  }
}

// ---------------------------------------------------------------------------
// Snapshots / audit (port of WorkflowService.snapshot + AuditService.append)
// ---------------------------------------------------------------------------

interface AuditChangeOut {
  field: string;
  before: string | null;
  after: string | null;
  attachmentId?: number;
}

interface SnapshotLine {
  coaId: number | null;
  glCode: string | null;
  accountTitle: string | null;
  debitCents: bigint;
  creditCents: bigint;
  departmentId: number | null;
  departmentName: string | null;
  description: string | null;
}

function buildSnapshot(
  header: {
    reference: string | null;
    status: string | null;
    transactionDate: string | null;
    description: string | null;
    sourceJeNo: string | null;
    divisionId: number | null;
    divisionName: string | null;
    entryKind: string | null;
    reversalMode: string | null;
  },
  lines: readonly SnapshotLine[]
): Map<string, string | null> {
  const values = new Map<string, string | null>();
  values.set("Reference", header.reference);
  values.set("Status", header.status);
  values.set("Accounting date", header.transactionDate ?? "");
  values.set("Description", header.description);
  values.set("Original journal", header.sourceJeNo);
  values.set("Division", header.divisionId === null ? "None" : (header.divisionName ?? "None"));
  values.set("Entry kind", header.entryKind);
  values.set("Reversal mode", header.reversalMode);
  values.set(
    "Journal lines",
    lines
      .map(
        (line) =>
          `${line.glCode ?? ""} - ${line.accountTitle ?? ""}: Debit ${moneyString(line.debitCents)}, Credit ${moneyString(line.creditCents)}, Department ${line.departmentId === null ? "None" : (line.departmentName ?? "None")}${line.description ? `, ${line.description}` : ""}`
      )
      .join("\n")
  );
  return values;
}

function snapshotChanges(
  before: ReadonlyMap<string, string | null>,
  after: ReadonlyMap<string, string | null>
): AuditChangeOut[] {
  const changes: AuditChangeOut[] = [];
  for (const [field, afterValue] of after.entries()) {
    const beforeValue = before.get(field) ?? null;
    if (beforeValue !== afterValue) changes.push({ field, before: beforeValue, after: afterValue });
  }
  return changes;
}

async function snapshotForRow(
  row: Row,
  details?: readonly Row[]
): Promise<Map<string, string | null>> {
  const entryId = fk(row.id) ?? 0;
  const lines = details ?? (await fetchDetails(entryId));
  const coaMap = await fetchCoaMap(lines.map((line) => fk(line.coa_id) ?? 0));
  const departmentMap = await fetchDepartmentMap(lines.map((line) => fk(line.department_id) ?? 0));
  const divisionId = fk(row.division);
  const divisionName = await fetchDivisionName(divisionId);
  const snapshotLines: SnapshotLine[] = lines.map((line) => {
    const coaId = fk(line.coa_id);
    const coa = coaId === null ? undefined : coaMap.get(coaId);
    const departmentId = fk(line.department_id);
    const department = departmentId === null ? undefined : departmentMap.get(departmentId);
    return {
      coaId,
      glCode: coa ? textOrNull(coa.gl_code) : (coaId === null ? null : String(coaId)),
      accountTitle: coa ? textOrNull(coa.account_title) : null,
      debitCents: centsOf(line.debit),
      creditCents: centsOf(line.credit),
      departmentId,
      departmentName: department ? textOrNull(department.department_name) : null,
      description: line.line_description == null ? null : String(line.line_description),
    };
  });
  return buildSnapshot(
    {
      reference: row.reference == null ? null : String(row.reference),
      status: textOrNull(row.status),
      transactionDate: dateOnly(row.transaction_date),
      description: row.description == null ? null : String(row.description),
      sourceJeNo: textOrNull(row.source_je_no),
      divisionId,
      divisionName,
      entryKind: textOrNull(row.entry_kind),
      reversalMode: textOrNull(row.reversal_mode),
    },
    snapshotLines
  );
}

async function appendAudit(
  entryId: number | null,
  journalNumber: string | null,
  actorId: number,
  action: string,
  reason: string | null,
  changes: readonly AuditChangeOut[]
): Promise<void> {
  await directusCreate<Row>("adjusting_entry_audit_events", {
    entry_id: entryId,
    journal_number: journalNumber,
    actor_user_id: actorId,
    action,
    occurred_at: manilaNow(),
    reason,
    change_details: JSON.stringify(changes),
  });
}

// ---------------------------------------------------------------------------
// prepare + applyDraft (pure validation; no writes)
// ---------------------------------------------------------------------------

interface PreparedLine extends ReversalLineInput {
  description: string | null;
  coa: Row;
  departmentName: string | null;
}

interface ResolvedSource {
  jeNo: string;
  sourceModule: string | null;
  sourceTransactionRef: string | null;
  sourceTransactionDate: string | null;
}

interface PreparedEntry {
  reference: string;
  transactionDate: string;
  description: string;
  entryKind: string;
  reversalMode: string | null;
  originalEntryId: number | null;
  divisionId: number | null;
  divisionName: string | null;
  departmentId: number | null;
  source: ResolvedSource | null;
  lines: PreparedLine[];
  originalRow: Row | null;
  originalDetails: Row[] | null;
}

async function prepareAndApply(rawRequest: unknown, mode: "create" | "update"): Promise<PreparedEntry> {
  const req = record(rawRequest) ?? {};

  // WorkflowService.prepare
  const referenceRaw = strVal(req.reference);
  if (referenceRaw === null || !referenceRaw.trim() || referenceRaw.length > 255) {
    bad("Reference is required and must not exceed 255 characters.");
  }
  const transactionDateRaw = trimOrNull(strVal(req.transactionDate ?? req.transaction_date));
  const descriptionRaw = strVal(req.description);
  if (!isValidDateOnly(transactionDateRaw) || descriptionRaw === null || !descriptionRaw.trim()) {
    bad("Accounting date and description are required.");
  }
  const detailsRaw = Array.isArray(req.details) ? req.details : null;
  if (!detailsRaw || detailsRaw.length === 0) {
    bad("At least one journal line is required.");
  }

  const kindInput = req.entryKind ?? req.entry_kind ?? null;
  const kind = kindInput === null || kindInput === undefined ? "ADJUSTMENT" : kindInput;
  if (kind !== "ADJUSTMENT" && kind !== "REVERSAL") bad("Invalid entry kind.");

  let originalRow: Row | null = null;
  let originalDetails: Row[] | null = null;
  let originalEntryId: number | null = null;
  let reversalMode: string | null = null;
  let sourceJeNoOverride: string | null = null;
  let divisionIdOverride: number | null | undefined;

  if (kind === "REVERSAL") {
    reversalMode = strVal(req.reversalMode ?? req.reversal_mode);
    originalEntryId = intVal(req.originalEntryId ?? req.original_entry_id);
    if (
      originalEntryId === null ||
      (reversalMode !== "FULL" && reversalMode !== "PARTIAL")
    ) {
      bad("Select an original adjusting entry and reversal mode.");
    }
    originalRow = await fetchEntryRow(originalEntryId);
    originalDetails = await requireReversible(originalRow);
    sourceJeNoOverride = textOrNull(originalRow.je_no);
    divisionIdOverride = fk(originalRow.division);
  } else {
    const anyLinked = (detailsRaw as unknown[]).some((value) => {
      const line = record(value);
      if (!line) return false;
      const linked = line.originalDetailId ?? line.original_detail_id;
      return linked !== null && linked !== undefined;
    });
    if (anyLinked) bad("Only reversal lines may link original line IDs.");
  }

  for (const value of detailsRaw as unknown[]) {
    const line = record(value) ?? {};
    amountOrBad(line.debit);
    amountOrBad(line.credit);
    const lineDescription = strVal(line.description);
    if (lineDescription !== null && lineDescription.length > 1000) {
      bad("Line descriptions must not exceed 1000 characters.");
    }
  }

  // applyDraftRequest + applySourceReference.
  // ERP order differs by path: create resolves the source reference before the
  // draft fields (saveDraft), update resolves it after (updateDraft).
  const divisionId =
    kind === "REVERSAL" ? (divisionIdOverride ?? null) : intVal(req.divisionId ?? req.division_id);
  const headerDepartmentId = intVal(req.departmentId ?? req.department_id);

  async function resolveSource(): Promise<ResolvedSource | null> {
    const sourceJeNo =
      kind === "REVERSAL"
        ? sourceJeNoOverride
        : trimOrNull(strVal(req.sourceJeNo ?? req.source_je_no));
    if (!sourceJeNo) return null;
    const source = await getSourceJournal(sourceJeNo);
    return {
      jeNo: source.jeNo,
      sourceModule: source.sourceModule,
      sourceTransactionRef: source.transactionRef,
      sourceTransactionDate: dateOnly(source.transactionDate),
    };
  }

  let source: ResolvedSource | null = null;
  if (mode === "create") source = await resolveSource();

  let divisionName: string | null = null;
  if (divisionId !== null) {
    const divisions = await fetchRowsByIds(
      "division",
      "division_id",
      [divisionId],
      "division_id,division_name"
    );
    if (!divisions[0]) bad("Selected division does not exist");
    divisionName = textOrNull(divisions[0].division_name);
  }

  const rawLines = (detailsRaw as unknown[]).map((value) => record(value) ?? {});
  const effectiveDepartmentOf = (line: Row): number | null =>
    intVal(line.departmentId ?? line.department_id) ?? headerDepartmentId;

  const departmentMap = await fetchDepartmentMap([
    ...(headerDepartmentId === null ? [] : [headerDepartmentId]),
    ...rawLines.map((line) => effectiveDepartmentOf(line) ?? 0),
  ]);
  if (headerDepartmentId !== null && !departmentMap.has(headerDepartmentId)) {
    bad("Selected department does not exist");
  }

  const coaMap = await fetchCoaMap(
    rawLines.map((line) => intVal(line.coaId ?? line.coa_id) ?? 0)
  );

  const lines: PreparedLine[] = [];
  rawLines.forEach((line) => {
    const coaId = intVal(line.coaId ?? line.coa_id);
    if (coaId === null || coaId <= 0) bad("Chart of account is required on every line");
    const coa = coaMap.get(coaId) as Row | undefined;
    if (!coa) bad("Selected chart of account does not exist");
    const departmentId = effectiveDepartmentOf(line);
    if (departmentId !== null && !departmentMap.has(departmentId)) {
      bad("Selected department does not exist");
    }
    const debit = amountOrBad(line.debit);
    const credit = amountOrBad(line.credit);
    if (debit.cents > 0n && credit.cents > 0n) {
      bad("A detail line cannot contain both debit and credit");
    }
    if (debit.cents === 0n && credit.cents === 0n) {
      bad("A detail line requires either a debit or a credit amount");
    }
    const department = departmentId === null ? undefined : departmentMap.get(departmentId);
    lines.push({
      coaId,
      debitCents: debit.cents,
      creditCents: credit.cents,
      departmentId,
      description: trimOrNull(strVal(line.description)),
      originalDetailId:
        kind === "REVERSAL" ? intVal(line.originalDetailId ?? line.original_detail_id) : null,
      coa,
      departmentName: department ? textOrNull(department.department_name) : null,
    });
  });

  requireUniquePairs(lines, true, kind);

  if (mode === "update") source = await resolveSource();

  return {
    reference: (referenceRaw as string).trim(),
    transactionDate: transactionDateRaw as string,
    description: (descriptionRaw as string).trim(),
    entryKind: kind,
    reversalMode: kind === "REVERSAL" ? reversalMode : null,
    originalEntryId: kind === "REVERSAL" ? originalEntryId : null,
    divisionId,
    divisionName,
    departmentId: headerDepartmentId,
    source,
    lines,
    originalRow,
    originalDetails,
  };
}

async function validatePreparedReversal(prepared: PreparedEntry): Promise<void> {
  if (prepared.entryKind !== "REVERSAL" || !prepared.originalRow) return;
  const originalDetails = prepared.originalDetails ?? (await fetchDetails(fk(prepared.originalRow.id) ?? 0));
  await validateReversalLines(prepared.reversalMode ?? "", prepared.lines, prepared.originalRow, originalDetails);
}

function snapshotForPrepared(prepared: PreparedEntry, status: string): Map<string, string | null> {
  return buildSnapshot(
    {
      reference: prepared.reference,
      status,
      transactionDate: prepared.transactionDate,
      description: prepared.description,
      sourceJeNo: prepared.source?.jeNo ?? null,
      divisionId: prepared.divisionId,
      divisionName: prepared.divisionName,
      entryKind: prepared.entryKind,
      reversalMode: prepared.reversalMode,
    },
    prepared.lines.map((line) => ({
      coaId: line.coaId,
      glCode: textOrNull(line.coa.gl_code),
      accountTitle: textOrNull(line.coa.account_title),
      debitCents: line.debitCents,
      creditCents: line.creditCents,
      departmentId: line.departmentId,
      departmentName: line.departmentName,
      description: line.description,
    }))
  );
}

function detailPayloads(entryId: number, prepared: PreparedEntry): Record<string, unknown>[] {
  return prepared.lines.map((line) => ({
    aje_id: entryId,
    coa_id: line.coaId,
    debit: moneyString(line.debitCents),
    credit: moneyString(line.creditCents),
    department_id: line.departmentId,
    line_description: line.description,
    original_detail_id: line.originalDetailId,
  }));
}

function headerFields(prepared: PreparedEntry): Record<string, unknown> {
  return {
    transaction_date: prepared.transactionDate,
    description: prepared.description,
    reference: prepared.reference,
    entry_kind: prepared.entryKind,
    reversal_mode: prepared.reversalMode,
    original_entry_id: prepared.originalEntryId,
    source_je_no: prepared.source?.jeNo ?? null,
    source_je_group_counter: null,
    source_module: prepared.source?.sourceModule ?? null,
    source_transaction_ref: prepared.source?.sourceTransactionRef ?? null,
    source_transaction_date: prepared.source?.sourceTransactionDate ?? null,
    division: prepared.divisionId,
    department: prepared.departmentId,
  };
}

// ---------------------------------------------------------------------------
// createEntry
// ---------------------------------------------------------------------------

function isUuidKey(key: string): boolean {
  // Java UUID.fromString accepts short hex groups; the UI sends canonical UUIDs.
  return /^[0-9a-f]{1,8}-[0-9a-f]{1,4}-[0-9a-f]{1,4}-[0-9a-f]{1,4}-[0-9a-f]{1,12}$/i.test(key);
}

async function contentMatchesStored(entryId: number, rawRequest: unknown): Promise<boolean> {
  try {
    const req = record(rawRequest) ?? {};
    const dto = await getEntry(entryId);
    const kind = strVal(req.entryKind) ?? "ADJUSTMENT";
    if (dto.entryKind !== kind) return false;
    if (kind === "ADJUSTMENT") {
      if (dto.originalEntryId !== null || dto.reversalMode !== null) return false;
      if (intVal(req.divisionId ?? req.division_id) !== dto.divisionId) return false;
      if (trimOrNull(strVal(req.sourceJeNo ?? req.source_je_no)) !== dto.sourceJeNo) return false;
    } else {
      if (intVal(req.originalEntryId ?? req.original_entry_id) !== dto.originalEntryId) return false;
      if (strVal(req.reversalMode ?? req.reversal_mode) !== dto.reversalMode) return false;
    }
    if (trimOrNull(strVal(req.reference)) !== (dto.reference ?? null)) return false;
    if (trimOrNull(strVal(req.transactionDate ?? req.transaction_date)) !== dto.transactionDate) return false;
    if (trimOrNull(strVal(req.description)) !== dto.description) return false;
    if (intVal(req.departmentId ?? req.department_id) !== dto.departmentId) return false;
    const details = Array.isArray(req.details) ? req.details : [];
    if (details.length !== dto.details.length) return false;
    for (let index = 0; index < details.length; index += 1) {
      const line = record(details[index]) ?? {};
      const stored = dto.details[index];
      if (intVal(line.coaId ?? line.coa_id) !== stored.coaId) return false;
      const debit = parseAmount(line.debit);
      const credit = parseAmount(line.credit);
      if (!debit || !credit) return false;
      if (debit.cents !== centsOf(stored.debit) || credit.cents !== centsOf(stored.credit)) return false;
      const effectiveDepartment =
        intVal(line.departmentId ?? line.department_id) ?? intVal(req.departmentId ?? req.department_id);
      if (effectiveDepartment !== stored.departmentId) return false;
      if (trimOrNull(strVal(line.description)) !== (stored.description ?? null)) return false;
      const linked = intVal(line.originalDetailId ?? line.original_detail_id);
      if (kind === "ADJUSTMENT" ? linked !== null : linked !== stored.originalDetailId) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function replayExisting(
  existing: Row,
  actor: AjeActor,
  rawRequest: unknown,
  fmHash: string
): Promise<AdjustingEntry> {
  const entryId = fk(existing.id) ?? 0;
  if (fk(existing.creator) !== actor.actorId) {
    fail("This request key has already been used for different content.");
  }
  const storedHash = textOrNull(existing.creation_request_hash);
  if (storedHash === fmHash || (storedHash !== null && storedHash === springFingerprint(rawRequest))) {
    return getEntry(entryId);
  }
  // Pre-existing Spring-created rows: resume without hash comparison when the
  // normalized content still matches the stored entry (see header comment).
  if (await contentMatchesStored(entryId, rawRequest)) {
    return getEntry(entryId);
  }
  return fail("This request key has already been used for different content.");
}

export async function createEntry(actor: AjeActor, request: unknown): Promise<AdjustingEntry> {
  const req = record(request) ?? {};
  const keyRaw = strVal(req.creationRequestKey ?? req.creation_request_key);
  if (keyRaw === null || keyRaw.length > 64) bad("A creation request key is required.");
  const key = keyRaw as string;
  if (!isUuidKey(key)) bad("Invalid creation request key.");

  const fmHash = sha256Hex(JSON.stringify(canonical(req)));

  const existing = await findByCreationKey(key);
  if (existing) return replayExisting(existing, actor, request, fmHash);

  const prepared = await prepareAndApply(request, "create");
  await validatePreparedReversal(prepared);

  const status = prepared.entryKind === "REVERSAL" ? "For Revision" : "Draft";
  let created: Row;
  try {
    created = await directusCreate<Row>("adjusting_entries", {
      je_no: null,
      ...headerFields(prepared),
      status,
      entry_origin: "MANUAL",
      creator: actor.actorId,
      prepared_by: actor.actorId,
      version: 0,
      creation_request_key: key,
      creation_request_hash: fmHash,
    });
  } catch (error) {
    // Unique-violation race: a simultaneous create with the same key commits first.
    const raced = await findByCreationKey(key).catch(() => null);
    if (raced) return replayExisting(raced, actor, request, fmHash);
    throw error;
  }

  const id = fk(created.id);
  if (id === null) throw new AjeWorkflowError(503, "Directus did not return the adjusting entry.");
  const jeNo = `AJE-${String(id).padStart(5, "0")}`;

  const patched = await directusUpdate("adjusting_entries", { id: { _eq: id } }, { je_no: jeNo });
  if (patched.length !== 1) {
    throw new AjeWorkflowError(503, "The adjusting entry number could not be assigned.");
  }
  await directusCreateMany("adjusting_entry_details", detailPayloads(id, prepared));
  await appendAudit(
    id,
    jeNo,
    actor.actorId,
    "Created",
    prepared.entryKind === "REVERSAL" ? "Reversal created for revision" : "Draft created",
    snapshotChanges(new Map(), snapshotForPrepared(prepared, status))
  );
  return getEntry(id);
}

// ---------------------------------------------------------------------------
// updateEntry
// ---------------------------------------------------------------------------

export async function updateEntry(
  actor: AjeActor,
  id: number,
  request: unknown
): Promise<AdjustingEntry> {
  const req = record(request) ?? {};
  const requestedOriginal = intVal(req.originalEntryId ?? req.original_entry_id);
  if (requestedOriginal !== null) {
    await fetchEntryRow(requestedOriginal);
  }
  const entry = await fetchEntryRow(id);
  requireManual(entry);
  requireEditable(entry);
  requireVersion(entry, intVal(req.version));

  const kindInput = req.entryKind ?? req.entry_kind ?? null;
  const kind = kindInput === null || kindInput === undefined ? "ADJUSTMENT" : kindInput;
  if (textOrNull(entry.entry_kind) !== kind || fk(entry.original_entry_id) !== requestedOriginal) {
    bad("The entry kind and reversal source cannot be changed. Create a new draft instead.");
  }

  const before = await snapshotForRow(entry);
  const savedAsDraft = req.saveAsDraft === true && textOrNull(entry.status) === "For Revision";

  const prepared = await prepareAndApply(request, "update");
  await validatePreparedReversal(prepared);

  const version = Number(entry.version ?? 0);
  const newStatus = savedAsDraft ? "Draft" : (textOrNull(entry.status) ?? "Draft");

  const updated = await directusUpdate(
    "adjusting_entries",
    { id: { _eq: id }, version: { _eq: version } },
    {
      ...headerFields(prepared),
      prepared_by: actor.actorId,
      submitted_by: null,
      submitted_at: null,
      last_posting_error: null,
      status: newStatus,
      version: version + 1,
    }
  );
  if (updated.length !== 1) {
    fail("This entry changed. Reload it before trying again.");
  }

  const existingDetails = await fetchDetails(id);
  for (const detail of existingDetails) {
    const detailId = fk(detail.id);
    if (detailId !== null) await directusDelete("adjusting_entry_details", detailId);
  }
  await directusCreateMany("adjusting_entry_details", detailPayloads(id, prepared));

  await appendAudit(
    id,
    textOrNull(entry.je_no),
    actor.actorId,
    "Edited",
    savedAsDraft ? "Saved as Draft" : null,
    snapshotChanges(before, snapshotForPrepared(prepared, newStatus))
  );
  return getEntry(id);
}

// ---------------------------------------------------------------------------
// validateForPosting (submit + post/retry)
// ---------------------------------------------------------------------------

async function fetchSettingsRow(): Promise<Row> {
  let rows: Row[];
  try {
    rows = await directusItems<Row>(
      "adjusting_entry_settings",
      new URLSearchParams({
        fields: "id,closed_through_date,version",
        filter: JSON.stringify({ id: { _eq: 1 } }),
        limit: "1",
      })
    );
  } catch {
    throw new AjeWorkflowError(503, "The adjusting entry cutoff could not be read.");
  }
  if (!rows[0]) throw new AjeWorkflowError(503, "The adjusting entry cutoff could not be read.");
  return rows[0];
}

async function sourceAdjustmentRemaining(
  sourceJeNo: string,
  excludeEntryId: number,
  sourceTotalDebitCents: bigint
): Promise<bigint> {
  const adjustments = await fetchAllRows(
    "adjusting_entries",
    {
      status: { _eq: "Posted" },
      entry_kind: { _eq: "ADJUSTMENT" },
      source_je_no: { _eq: sourceJeNo },
      id: { _neq: excludeEntryId },
    },
    "id"
  );
  const adjustmentIds = adjustments.map((row) => fk(row.id) ?? 0).filter((value) => value > 0);
  let postedAdjustmentDebit = 0n;
  if (adjustmentIds.length) {
    const details = await fetchRowsByIds(
      "adjusting_entry_details",
      "aje_id",
      adjustmentIds,
      "aje_id,debit"
    );
    for (const detail of details) postedAdjustmentDebit += centsOf(detail.debit);
  }
  let postedReversalDebit = 0n;
  if (adjustmentIds.length) {
    // Chunk large id lists so each Directus filter stays bounded.
    const reversalIds: number[] = [];
    for (let start = 0; start < adjustmentIds.length; start += 100) {
      const chunk = adjustmentIds.slice(start, start + 100);
      const chunkRows = await fetchAllRows(
        "adjusting_entries",
        {
          status: { _eq: "Posted" },
          entry_kind: { _eq: "REVERSAL" },
          original_entry_id: { _in: chunk },
        },
        "id"
      );
      for (const row of chunkRows) {
        const reversalId = fk(row.id);
        if (reversalId !== null) reversalIds.push(reversalId);
      }
    }
    if (reversalIds.length) {
      const details = await fetchRowsByIds(
        "adjusting_entry_details",
        "aje_id",
        reversalIds,
        "aje_id,debit"
      );
      for (const detail of details) postedReversalDebit += centsOf(detail.debit);
    }
  }
  const netConsumed = postedAdjustmentDebit - postedReversalDebit > 0n
    ? postedAdjustmentDebit - postedReversalDebit
    : 0n;
  const remaining = sourceTotalDebitCents - netConsumed;
  return remaining > 0n ? remaining : 0n;
}

async function validateForPosting(entry: Row, details: readonly Row[]): Promise<void> {
  const entryKind = textOrNull(entry.entry_kind) ?? "ADJUSTMENT";
  const sourceJeNo = textOrNull(entry.source_je_no);
  const linkedAdjustment = entryKind === "ADJUSTMENT" && sourceJeNo !== null;

  // AdjustingEntryRules.validate
  if (
    !textOrNull(entry.reference) ||
    !dateOnly(entry.transaction_date) ||
    !textOrNull(entry.description)
  ) {
    bad("Complete the reference, accounting date, and description.");
  }
  if (details.length < 2) bad("At least two journal lines are required.");

  const coaMap = await fetchCoaMap(details.map((line) => fk(line.coa_id) ?? 0));
  const departmentIds = details.map((line) => fk(line.department_id) ?? 0);
  const departmentMap = await fetchDepartmentMap(departmentIds);
  const bsisRows = await fetchAllRows("bsis_types", { bsis_code: { _eq: "IS" } }, "id,bsis_code");
  const incomeStatementTypeIds = new Set<number>(
    bsisRows.map((row) => fk(row.id) ?? Number(row.id)).filter((value) => Number.isFinite(value))
  );
  const headerDivision = fk(entry.division);
  let totalDebit = 0n;
  let totalCredit = 0n;

  for (const line of details) {
    const coaId = fk(line.coa_id);
    const account = coaId === null ? undefined : coaMap.get(coaId);
    if (!account) bad("One or more selected accounts are unavailable for journal posting.");
    if ((textOrNull(account.status) ?? "").trim().toLowerCase() === "inactive") {
      bad("One or more selected accounts are inactive. Select an active account before submitting or posting.");
    }
    const debit = centsOf(line.debit);
    const credit = centsOf(line.credit);
    if (debit < 0n || credit < 0n || debit > 0n === credit > 0n) {
      bad("Each line requires one positive debit or credit, never both.");
    }
    const departmentId = fk(line.department_id);
    if (incomeStatementTypeIds.has(fk(account.bsis_code) ?? -1) && departmentId === null) {
      bad("Department is required for revenue and expense accounts.");
    }
    if (headerDivision !== null && departmentId !== null) {
      const department = departmentMap.get(departmentId);
      const parentDivision = department ? fk(department.parent_division) : null;
      if (!department || (parentDivision !== null && parentDivision !== headerDivision)) {
        bad("The selected department does not belong to the selected division.");
      }
    }
    totalDebit += debit;
    totalCredit += credit;
  }

  requireUniquePairs(
    details.map((line) => ({ coaId: fk(line.coa_id) ?? 0, departmentId: fk(line.department_id) })),
    textOrNull(entry.entry_origin) === "MANUAL",
    entryKind
  );

  if (totalDebit <= 0n || totalDebit !== totalCredit) {
    bad("Cannot submit or post this entry. Total debits must equal total credits.");
  }

  const settings = await fetchSettingsRow();
  const cutoff = dateOnly(settings.closed_through_date);
  const transactionDate = dateOnly(entry.transaction_date);
  if (cutoff !== null && transactionDate !== null && !(transactionDate > cutoff)) {
    fail("The selected accounting date falls in a closed period. Reopen the cutoff or revise the accounting date.");
  }

  if (sourceJeNo !== null) {
    const source = await getSourceJournal(sourceJeNo);
    if (linkedAdjustment) {
      const sourceTotalDebit = source.details.reduce((sum, line) => sum + centsOf(line.debit), 0n);
      const remaining = await sourceAdjustmentRemaining(
        source.jeNo,
        fk(entry.id) ?? 0,
        sourceTotalDebit
      );
      if (totalDebit > remaining) {
        fail(
          `The requested adjustment debit of ${moneyString(totalDebit)} exceeds the remaining eligible source debit of ${moneyString(remaining)}.`
        );
      }
    }
  }

  const pending = await directusItems<Row>(
    "adjusting_entry_attachments",
    new URLSearchParams({
      fields: "id",
      filter: JSON.stringify({
        entry_id: { _eq: fk(entry.id) ?? 0 },
        state: { _eq: "PENDING" },
      }),
      limit: "1",
    })
  );
  if (pending.length > 0) {
    fail("Complete or remove pending supporting-document uploads before submitting.");
  }

  if (entryKind === "REVERSAL") {
    const originalId = fk(entry.original_entry_id);
    if (originalId === null) bad("Select an original adjusting entry and reversal mode.");
    const original = await fetchEntryRow(originalId as number);
    const originalDetails = await fetchDetails(originalId as number);
    await validateReversalLines(
      textOrNull(entry.reversal_mode) ?? "",
      details.map((line) => ({
        originalDetailId: fk(line.original_detail_id),
        coaId: fk(line.coa_id) ?? 0,
        departmentId: fk(line.department_id),
        debitCents: centsOf(line.debit),
        creditCents: centsOf(line.credit),
      })),
      original,
      originalDetails
    );
  }
}

// ---------------------------------------------------------------------------
// act (workflow state machine)
// ---------------------------------------------------------------------------

function eventName(action: string): string {
  switch (action) {
    case "reject-final":
      return "Rejected Finally";
    case "submit":
      return "Submitted";
    case "reject":
      return "Returned for Revision";
    case "withdraw":
      return "Withdrawn";
    case "revise":
      return "Revision Started";
    case "cancel":
      return "Cancelled";
    case "post":
    case "retry":
      return "Posted";
    default:
      return action;
  }
}

function hasStatus(error: unknown): boolean {
  if (error === null || typeof error !== "object" || !("status" in error)) return false;
  const status = Number((error as { status: unknown }).status);
  return Number.isSafeInteger(status) && status >= 400 && status < 600;
}

async function recordPostingFailure(
  id: number,
  actorId: number,
  attemptVersion: number,
  error: unknown
): Promise<void> {
  try {
    const fresh = await fetchEntryRowMaybe(id);
    if (!fresh) return;
    if (Number(fresh.version ?? 0) !== attemptVersion) return;
    const status = textOrNull(fresh.status) ?? "";
    if (status !== "Submitted" && status !== "Failed") return;
    const reason = hasStatus(error)
      ? ((error as Error).message || "Posting failed. Contact support before retrying.")
      : "Posting failed. Contact support before retrying.";
    const now = manilaNow();
    const updated = await directusUpdate(
      "adjusting_entries",
      { id: { _eq: id }, version: { _eq: attemptVersion } },
      {
        status: "Failed",
        last_posting_error: reason,
        last_posting_attempt_at: now,
        last_posting_attempt_by: actorId,
        version: attemptVersion + 1,
      }
    );
    if (updated.length === 1) {
      await appendAudit(id, textOrNull(fresh.je_no), actorId, "Posting Failed", reason, []);
    }
  } catch {
    // Best-effort failure recording mirrors ERP recordFailure suppression.
  }
}

export interface AjeActionCommand {
  version?: unknown;
  reason?: unknown;
}

export async function act(
  actor: AjeActor,
  id: number,
  action: string,
  command?: unknown
): Promise<AdjustingEntry> {
  const cmd = record(command) ?? {};
  const posting = action === "post" || action === "retry";
  let attemptVersion: number | null = null;

  try {
    const preRead = await fetchEntryRowMaybe(id);
    if (!preRead) notFound();
    const originalId = fk((preRead as Row).original_entry_id);
    if (originalId !== null) {
      await fetchEntryRow(originalId);
    }
    const entry = await fetchEntryRow(id);
    requireManual(entry);

    if (posting && textOrNull(entry.status) === "Posted") {
      return getEntry(id);
    }

    if (textOrNull(entry.status) === "Rejected") {
      const finallyRejected = await directusItems<Row>(
        "adjusting_entry_audit_events",
        new URLSearchParams({
          fields: "id",
          filter: JSON.stringify({ entry_id: { _eq: id }, action: { _eq: "Rejected Finally" } }),
          limit: "1",
        })
      );
      if (finallyRejected.length > 0) {
        fail("This entry was finally rejected and is read-only.");
      }
    }

    requireVersion(entry, intVal(cmd.version));
    const before = await snapshotForRow(entry);
    const details = await fetchDetails(id);
    const reasonRaw = strVal(cmd.reason);
    const now = manilaNow();
    let payload: Record<string, unknown>;
    let auditReason: string | null = trimOrNull(reasonRaw);

    switch (action) {
      case "submit": {
        requireEditable(entry);
        await validateForPosting(entry, details);
        auditReason =
          textOrNull(entry.status) === "For Revision"
            ? requiredReason(reasonRaw)
            : "Submitted for posting";
        payload = { status: "Submitted", submitted_by: actor.actorId, submitted_at: now };
        break;
      }
      case "reject": {
        requireStatus(entry, "Submitted");
        auditReason = requiredReason(reasonRaw);
        payload = { status: "For Revision", rejected_by: actor.actorId, rejected_at: now };
        break;
      }
      case "reject-final": {
        requireStatus(entry, "Submitted");
        auditReason = requiredReason(reasonRaw);
        payload = { status: "Rejected", rejected_by: actor.actorId, rejected_at: now };
        break;
      }
      case "withdraw": {
        requireStatus(entry, "Submitted");
        payload = {
          status: "Draft",
          submitted_by: null,
          submitted_at: null,
          last_posting_error: null,
        };
        break;
      }
      case "revise": {
        requireStatus(entry, "Rejected", "Failed");
        payload = {
          status: "For Revision",
          submitted_by: null,
          submitted_at: null,
          last_posting_error: null,
        };
        break;
      }
      case "cancel": {
        requireStatus(entry, "Draft", "For Revision", "Submitted", "Rejected", "Failed");
        auditReason = requiredReason(reasonRaw);
        payload = { status: "Cancelled", cancelled_by: actor.actorId, cancelled_at: now };
        break;
      }
      case "post":
      case "retry": {
        requireStatus(entry, "Submitted", "Failed");
        attemptVersion = Number(entry.version ?? 0);
        await validateForPosting(entry, details);
        payload = {
          status: "Posted",
          posted_by: actor.actorId,
          date_posted: now,
          last_posting_error: null,
          last_posting_attempt_at: now,
          last_posting_attempt_by: actor.actorId,
        };
        break;
      }
      default:
        bad("Unsupported adjusting entry action.");
    }

    const entryPayload = payload as Record<string, unknown>;
    const version = Number(entry.version ?? 0);
    const updated = await directusUpdate(
      "adjusting_entries",
      { id: { _eq: id }, version: { _eq: version } },
      { ...entryPayload, version: version + 1 }
    );
    if (updated.length !== 1) {
      fail("This entry changed. Reload it before trying again.");
    }

    if (action === "cancel") {
      await directusUpdate(
        "adjusting_entry_attachments",
        { entry_id: { _eq: id }, state: { _eq: "PENDING" } },
        { state: "REMOVED", removed_by: actor.actorId, removed_at: now }
      );
    }

    if (posting && textOrNull(entry.entry_kind) === "REVERSAL") {
      const originalEntryId = fk(entry.original_entry_id);
      if (originalEntryId !== null) {
        for (const line of details) {
          await directusCreate<Row>("adjusting_entry_reversal_allocations", {
            reversal_entry_id: id,
            original_entry_id: originalEntryId,
            original_detail_id: fk(line.original_detail_id),
            reversal_detail_id: fk(line.id),
            amount: moneyString(centsOf(line.debit) + centsOf(line.credit)),
            posted_by: actor.actorId,
            posted_at: now,
          });
        }
      }
    }

    const afterRow: Row = { ...entry, ...entryPayload };
    const after = await snapshotForRow(afterRow, details);
    await appendAudit(
      id,
      textOrNull(entry.je_no),
      actor.actorId,
      eventName(action),
      auditReason,
      snapshotChanges(before, after)
    );
    return getEntry(id);
  } catch (error) {
    if (attemptVersion !== null) {
      await recordPostingFailure(id, actor.actorId, attemptVersion, error);
    }
    throw error;
  }
}

export async function deleteEntry(
  actor: AjeActor,
  id: number,
  command?: unknown
): Promise<AdjustingEntry> {
  return act(actor, id, "cancel", command);
}

export async function voidEntry(_actor: AjeActor, id: number): Promise<never> {
  await fetchEntryRow(id);
  throw new AjeWorkflowError(409, "Posted adjusting entries cannot be voided");
}

// ---------------------------------------------------------------------------
// Period controls
// ---------------------------------------------------------------------------

export async function getPeriodControls(): Promise<AjePeriod> {
  return getPeriod();
}

export async function setPeriodControls(actor: AjeActor, command: unknown): Promise<AjePeriod> {
  const cmd = record(command) ?? {};
  const reason = requiredReason(strVal(cmd.reason));
  const newDateRaw = cmd.closedThroughDate ?? cmd.closed_through_date ?? null;
  let newDate: string | null;
  if (newDateRaw === null || newDateRaw === undefined) {
    newDate = null;
  } else if (typeof newDateRaw === "string" && isValidDateOnly(newDateRaw.trim())) {
    newDate = newDateRaw.trim();
  } else {
    bad("Invalid closed-through date.");
  }

  const settings = await fetchSettingsRow();
  const oldDate = dateOnly(settings.closed_through_date);
  const currentVersion = Number(settings.version ?? 0);
  const expectedVersion = intVal(cmd.version);
  if (expectedVersion === null || currentVersion !== expectedVersion) {
    fail("The cutoff changed. Reload it before saving.");
  }
  if (oldDate === newDate) {
    fail("The cutoff has not changed.");
  }
  const updated = await directusUpdate(
    "adjusting_entry_settings",
    { id: { _eq: 1 }, version: { _eq: currentVersion } },
    {
      closed_through_date: newDate,
      version: currentVersion + 1,
      updated_by: actor.actorId,
      updated_at: manilaNow(),
    }
  );
  if (updated.length !== 1) {
    fail("The cutoff changed. Reload it before saving.");
  }
  const closing = newDate !== null && (oldDate === null || newDate > oldDate);
  await appendAudit(null, null, actor.actorId, closing ? "Period Closed" : "Period Reopened", reason, [
    {
      field: "Closed through date",
      before: oldDate ?? "None",
      after: newDate ?? "None",
    },
  ]);
  return getPeriod();
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

const MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/tiff",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "text/plain",
]);

async function draftGate(entryId: number): Promise<Row> {
  const entry = await fetchEntryRow(entryId);
  requireManual(entry);
  requireEditable(entry);
  return entry;
}

async function findAttachmentRow(entryId: number, attachmentId: number): Promise<Row> {
  const rows = await directusItems<Row>(
    "adjusting_entry_attachments",
    new URLSearchParams({
      fields: ATTACHMENT_FIELDS,
      filter: JSON.stringify({
        entry_id: { _eq: entryId },
        id: { _eq: attachmentId },
      }),
      limit: "1",
    })
  );
  if (!rows[0]) throw new AjeWorkflowError(404, "Supporting file not found.");
  return rows[0];
}

async function mapWorkflowAttachment(row: Row): Promise<AjeAttachment> {
  const uploadedByName = await fetchUserDisplayName(fk(row.uploaded_by));
  return {
    id: fk(row.id) ?? 0,
    entryId: fk(row.entry_id) ?? 0,
    fileId: row.file_id == null ? "" : String(row.file_id),
    filename: row.filename == null ? "" : String(row.filename),
    mimeType: row.mime_type == null ? "" : String(row.mime_type),
    fileSize: Number(row.file_size ?? 0),
    state: textOrNull(row.state) ?? "",
    uploadedByName,
    uploadedAt: dateTimeText(row.uploaded_at) ?? "",
  };
}

export interface AjeAttachmentReserveInput {
  filename?: unknown;
  mimeType?: unknown;
  fileSize?: unknown;
}

export async function reserveAttachment(
  actor: AjeActor,
  entryId: number,
  input: AjeAttachmentReserveInput | unknown
): Promise<AjeAttachment> {
  const cmd = record(input) ?? {};
  await draftGate(entryId);
  const filename = strVal(cmd.filename);
  const mimeType = strVal(cmd.mimeType ?? cmd.mime_type);
  const fileSizeRaw = cmd.fileSize ?? cmd.file_size;
  const fileSize =
    typeof fileSizeRaw === "number"
      ? fileSizeRaw
      : typeof fileSizeRaw === "string" && fileSizeRaw.trim()
        ? Number(fileSizeRaw)
        : Number.NaN;
  if (
    filename === null ||
    !filename.trim() ||
    filename.length > 255 ||
    mimeType === null ||
    !MIME_TYPES.has(mimeType) ||
    !Number.isFinite(fileSize) ||
    fileSize <= 0 ||
    fileSize > 10 * 1024 * 1024
  ) {
    bad("Supporting files must use an accepted document/image format and be no larger than 10 MB.");
  }
  const fileId = randomUUID();
  const created = await directusCreate<Row>("adjusting_entry_attachments", {
    entry_id: entryId,
    file_id: fileId,
    filename,
    mime_type: mimeType,
    file_size: fileSize,
    state: "PENDING",
    uploaded_by: actor.actorId,
    uploaded_at: manilaNow(),
  });
  const createdId = fk(created.id);
  if (createdId !== null) {
    const rows = await directusItems<Row>(
      "adjusting_entry_attachments",
      new URLSearchParams({
        fields: ATTACHMENT_FIELDS,
        filter: JSON.stringify({ file_id: { _eq: fileId } }),
        limit: "1",
      })
    );
    if (rows[0]) return mapWorkflowAttachment(rows[0]);
  }
  return mapWorkflowAttachment({
    ...created,
    entry_id: entryId,
    file_id: fileId,
    filename,
    mime_type: mimeType,
    file_size: fileSize,
    state: "PENDING",
    uploaded_by: actor.actorId,
    uploaded_at: manilaNow(),
  });
}

async function verifyDirectusFile(
  fileId: string,
  expectedSize: number,
  expectedMimeType: string
): Promise<boolean> {
  // /items/directus_files is forbidden for the static token (403); the files
  // endpoint is the supported read path (verified against the live instance).
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "").replace(/\/+$/, "");
  const token = process.env.DIRECTUS_STATIC_TOKEN || process.env.DIRECTUS_SERVICE_TOKEN || "";
  if (!base || !token) {
    throw new AjeWorkflowError(503, "Directus is not configured for Adjusting Journal Entries.");
  }
  let response: Response;
  try {
    response = await fetch(`${base}/files/${encodeURIComponent(fileId)}?fields=filesize,type`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
    });
  } catch {
    throw new AjeWorkflowError(503, "Directus is unavailable. Please retry.");
  }
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new AjeWorkflowError(503, "Directus is unavailable. Please retry.");
  }
  const body = (await response.json().catch(() => null)) as { data?: unknown } | null;
  const data = body?.data;
  if (data === null || typeof data !== "object") return false;
  const file = data as Row;
  return Number(file.filesize) === expectedSize && String(file.type ?? "") === expectedMimeType;
}

export async function completeAttachment(
  actor: AjeActor,
  entryId: number,
  attachmentId: number
): Promise<AjeAttachment> {
  const entry = await draftGate(entryId);
  const file = await findAttachmentRow(entryId, attachmentId);
  if (textOrNull(file.state) !== "PENDING") {
    fail("This upload is no longer pending.");
  }
  const verified = await verifyDirectusFile(
    file.file_id == null ? "" : String(file.file_id),
    Number(file.file_size ?? 0),
    file.mime_type == null ? "" : String(file.mime_type)
  );
  if (!verified) {
    fail("The supporting document has not finished uploading.");
  }
  const updated = await directusUpdate(
    "adjusting_entry_attachments",
    { id: { _eq: attachmentId }, state: { _eq: "PENDING" } },
    { state: "READY" }
  );
  if (updated.length !== 1) {
    fail("This upload is no longer pending.");
  }
  await appendAudit(entryId, textOrNull(entry.je_no), actor.actorId, "Supporting Document Added", null, [
    {
      field: "Supporting document",
      before: null,
      after: file.filename == null ? "" : String(file.filename),
      attachmentId,
    },
  ]);
  return mapWorkflowAttachment(await findAttachmentRow(entryId, attachmentId));
}

export async function removeAttachment(
  actor: AjeActor,
  entryId: number,
  attachmentId: number
): Promise<void> {
  const entry = await draftGate(entryId);
  const file = await findAttachmentRow(entryId, attachmentId);
  if (textOrNull(file.state) === "REMOVED") return;
  await directusUpdate(
    "adjusting_entry_attachments",
    { id: { _eq: attachmentId } },
    { state: "REMOVED", removed_by: actor.actorId, removed_at: manilaNow() }
  );
  await appendAudit(entryId, textOrNull(entry.je_no), actor.actorId, "Supporting Document Removed", null, [
    {
      field: "Supporting document",
      before: file.filename == null ? "" : String(file.filename),
      after: null,
      attachmentId,
    },
  ]);
}
