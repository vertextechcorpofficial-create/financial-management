import { createHash } from "node:crypto";
import { proxySpring } from "@/app/api/fm/treasury/bank-reconciliation/_spring";
import type { ReconciliationPeriod } from "../setup-types";
import { actorDepartmentId } from "./actor-department";
import { directusCreate, directusItem, directusItems, directusUpdate } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import { getPosting } from "./posting";
import { dateOnly, money, numberValue, positiveId, text } from "./state";
import { manilaNow } from "../../server/time";

type RawRow = Record<string, unknown>;

export type PostingAction = "POST" | "REVERSE" | "RETRY" | "WITHDRAW";

export interface PostingCommand {
  requestId?: unknown;
  version?: unknown;
  bankVersion?: unknown;
  sourceKeys?: unknown;
  journalId?: unknown;
  glJournalId?: unknown;
  acknowledgeWithdrawal?: unknown;
}

export interface PostingReceipt {
  requestId: string;
  state: string;
  journalIds: number[];
  error: string | null;
  data: RawRow;
}

interface JournalRow {
  id?: unknown;
  period_id?: unknown;
  company_id?: unknown;
  bank_id?: unknown;
  cash_coa_id?: unknown;
  currency?: unknown;
  sequence_number?: unknown;
  je_number?: unknown;
  kind?: unknown;
  source_type?: unknown;
  source_id?: unknown;
  posting_date?: unknown;
  snapshot?: unknown;
  source_hash?: unknown;
  gl_status?: unknown;
  lifecycle?: unknown;
  reverses_id?: unknown;
  reversed_by_id?: unknown;
  created_by?: unknown;
  created_at?: unknown;
  verified_by?: unknown;
  verified_at?: unknown;
  last_error?: unknown;
  operation_request?: unknown;
}

interface RequestRow {
  id?: unknown;
  action?: unknown;
  request_hash?: unknown;
  journal_ids?: unknown;
  state?: unknown;
  last_error?: unknown;
}

const AJE_ROOT = "/api/financial-statements/adjusting-journal-entries";
const JOURNAL_FIELDS = [
  "id", "period_id", "company_id", "bank_id", "cash_coa_id", "currency", "sequence_number", "je_number",
  "kind", "source_type", "source_id", "posting_date", "snapshot", "source_hash", "gl_status", "lifecycle",
  "reverses_id", "reversed_by_id", "created_by", "created_at", "verified_by", "verified_at", "last_error",
  "operation_request"
].join(",");
const UUID_NAMESPACE = "0b7f4c2e-9a1d-4e6b-8c3f-5d2a7e1b9c40";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, item]) => [key, canonical(item)])
    );
  }
  return value;
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonical(value)), "utf8").digest("hex");
}

function uuidv5(name: string): string {
  const namespace = Buffer.from(UUID_NAMESPACE.replace(/-/g, ""), "hex");
  const digest = createHash("sha1").update(Buffer.concat([namespace, Buffer.from(name, "utf8")])).digest();
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function uuid(value: unknown): string {
  const raw = text(value);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(raw)) {
    throw new BankReconciliationRequestError(400, "Send a valid request UUID.", { requestId: "Send a valid request UUID." });
  }
  return raw;
}

function journalIds(row: RequestRow | null): number[] {
  const raw = row?.journal_ids;
  const values = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? (() => {
        try {
          const parsed = JSON.parse(raw);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
      : [];
  return values.map(value => positiveId(value)).filter((value): value is number => value !== null);
}

function snapshot(row: JournalRow): RawRow {
  if (row.snapshot && typeof row.snapshot === "object" && !Array.isArray(row.snapshot)) return row.snapshot as RawRow;
  if (typeof row.snapshot === "string") {
    try {
      const parsed = JSON.parse(row.snapshot);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as RawRow : {};
    } catch {
      return {};
    }
  }
  return {};
}

function entryLines(value: unknown): RawRow[] {
  return Array.isArray(value) ? value as RawRow[] : [];
}

function lineAccount(line: RawRow): RawRow | null {
  const account = line.account;
  return account && typeof account === "object" && !Array.isArray(account) ? account as RawRow : null;
}

function lineDepartment(line: RawRow, fallback: number | null): number | null {
  const value = positiveId(line.departmentId ?? line.department_id);
  return value ?? fallback;
}

function requiresDepartment(line: RawRow): boolean {
  return text(lineAccount(line)?.classification).toUpperCase().startsWith("IS");
}

function journalDate(row: JournalRow): string | null {
  return dateOnly(row.posting_date);
}

function journalNumber(row: JournalRow): string {
  return text(row.je_number);
}

function importReference(row: JournalRow): string {
  return `BR-${numberValue(row.company_id)}-${journalNumber(row)}`;
}

async function requestRow(periodId: number, requestId: string, signal?: AbortSignal): Promise<RequestRow | null> {
  const rows = await directusItems<RequestRow>("bank_reconciliation_posting_requests", {
    "filter[period_id][_eq]": String(periodId),
    "filter[request_id][_eq]": requestId,
    fields: "id,action,request_hash,journal_ids,state,last_error",
    limit: "1"
  }, { signal });
  return rows[0] ?? null;
}

async function journalRow(periodId: number, journalId: number, signal?: AbortSignal): Promise<JournalRow> {
  const row = await directusItem<JournalRow>("bank_reconciliation_journals", journalId, { fields: JOURNAL_FIELDS, signal });
  if (!row || numberValue(row.period_id) !== periodId) {
    throw new BankReconciliationRequestError(404, "Workbench journal not found.");
  }
  return row;
}

async function receipt(periodId: number, requestId: string, signal?: AbortSignal, actorId: number | null = null): Promise<PostingReceipt> {
  const row = await requestRow(periodId, requestId, signal);
  if (!row) throw new BankReconciliationRequestError(404, "Posting request not found.");
  return {
    requestId,
    state: text(row.state),
    journalIds: journalIds(row),
    error: row.last_error == null ? null : text(row.last_error),
    data: await getPosting(periodId, null, signal, false, actorId)
  };
}

function requestHash(action: PostingAction, command: PostingCommand): string {
  return hash({ action, command: canonical(command) });
}

function receiptState(action: PostingAction): string {
  if (action === "WITHDRAW") return "WITHDRAWN";
  return "PENDING";
}

async function touch(period: ReconciliationPeriod, actorId: number, signal?: AbortSignal): Promise<number> {
  const version = period.version + 1;
  const updated = await directusUpdate(
    "bank_reconciliation_periods",
    { id: { _eq: period.id }, version: { _eq: period.version } },
    { version, updated_by: actorId, updated_at: manilaNow() },
    { signal }
  );
  if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
  return version;
}

async function audit(period: ReconciliationPeriod, actorId: number, action: string, before: unknown, after: unknown, signal?: AbortSignal) {
  await directusCreate("bank_reconciliation_audit_events", {
    period_id: period.id,
    bank_id: period.bankId,
    actor_id: actorId,
    action,
    occurred_at: manilaNow(),
    before_data: before ?? null,
    after_data: after ?? null
  }, { signal });
}

async function allocateSequence(companyId: number, signal?: AbortSignal): Promise<number> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const rows = await directusItems<RawRow>("bank_reconciliation_journal_sequences", {
      "filter[company_id][_eq]": String(companyId),
      fields: "company_id,next_number",
      limit: "1"
    }, { signal });
    if (!rows[0]) {
      try {
        await directusCreate("bank_reconciliation_journal_sequences", { company_id: companyId, next_number: 1 }, { signal });
      } catch {
        // Another request created the sequence row; retry the compare-and-swap.
      }
      continue;
    }
    const current = numberValue(rows[0].next_number);
    if (current === Number.MAX_SAFE_INTEGER) {
      throw new BankReconciliationRequestError(409, "The company journal sequence is exhausted.");
    }
    const updated = await directusUpdate(
      "bank_reconciliation_journal_sequences",
      { company_id: { _eq: companyId }, next_number: { _eq: current } },
      { next_number: current + 1 },
      { signal }
    );
    if (updated.length > 0) return current;
  }
  throw new BankReconciliationRequestError(409, "The company journal sequence changed. Retry the posting.");
}

function jeNumber(sequence: number): string {
  return `JE-${String(sequence).padStart(4, "0")}`;
}

async function reserveJournal(
  period: ReconciliationPeriod,
  entry: RawRow,
  kind: "ADJUSTMENT" | "REVERSAL",
  reversesId: number | null,
  requestId: string,
  actorId: number,
  signal?: AbortSignal
): Promise<number> {
  const companyId = positiveId(period.companyId);
  const cashCoaId = positiveId(period.bank.glCoaId);
  if (companyId === null) throw new BankReconciliationRequestError(409, "Select an entity before posting.");
  if (cashCoaId === null) throw new BankReconciliationRequestError(409, "Set a valid Cash in Bank account before posting.");
  const postingDate = dateOnly(entry.date);
  if (!postingDate) throw new BankReconciliationRequestError(409, "Choose a valid posting date before posting.");
  const sourceHash = text(entry.sourceHash);
  if (!/^[0-9a-f]{64}$/.test(sourceHash)) {
    throw new BankReconciliationRequestError(409, "The posting source changed. Refresh data before posting.");
  }
  const sequence = await allocateSequence(companyId, signal);
  const created = await directusCreate<RawRow>("bank_reconciliation_journals", {
    period_id: period.id,
    company_id: companyId,
    bank_id: period.bankId,
    cash_coa_id: cashCoaId,
    currency: period.currency,
    sequence_number: sequence,
    je_number: jeNumber(sequence),
    kind,
    source_type: text(entry.sourceType),
    source_id: numberValue(entry.sourceId),
    posting_date: postingDate,
    snapshot: entry,
    source_hash: sourceHash,
    gl_status: "PENDING",
    lifecycle: "ACTIVE",
    reverses_id: reversesId,
    created_by: actorId,
    created_at: manilaNow(),
    operation_request: requestId
  }, { signal });
  const id = positiveId(created.id);
  if (!id) throw new BankReconciliationRequestError(503, "Directus did not return the workbench journal.");
  return id;
}

async function currentEntry(periodId: number, key: string, signal?: AbortSignal, actorId: number | null = null): Promise<RawRow> {
  const posting = await getPosting(periodId, null, signal, true, actorId);
  const entries = Array.isArray(posting.entries) ? posting.entries as RawRow[] : [];
  const entry = entries.find(item => text(item.key) === key);
  if (!entry) throw new BankReconciliationRequestError(409, "The source is no longer an unposted adjustment. Refresh data.");
  if (entry.canPost !== true) {
    throw new BankReconciliationRequestError(409, "Complete the date, setup and account requirements before posting.");
  }
  return entry;
}

async function validateAccounts(entry: RawRow, reversal: boolean, signal?: AbortSignal) {
  const ids = [...new Set(entryLines(entry.lines).map(line => positiveId(lineAccount(line)?.id)).filter((value): value is number => value !== null))];
  if (ids.length === 0) throw new BankReconciliationRequestError(409, "A recorded journal has no accounts.");
  const accounts = await directusItems<RawRow>("chart_of_accounts", {
    "filter[coa_id][_in]": ids.join(","),
    fields: "coa_id,status",
    limit: "-1"
  }, { signal });
  if (accounts.length !== ids.length) {
    throw new BankReconciliationRequestError(409, "A recorded journal account no longer exists.");
  }
  if (!reversal && accounts.some(account => !["pending", "approved"].includes(text(account.status).toLowerCase()))) {
    throw new BankReconciliationRequestError(409, "One of the journal accounts is no longer Pending or Approved.");
  }
}

function contextMatches(period: ReconciliationPeriod, row: JournalRow): boolean {
  return Number(period.companyId) === numberValue(row.company_id)
    && numberValue(period.bank.companyId) === numberValue(row.company_id)
    && numberValue(period.bank.glCoaId) === numberValue(row.cash_coa_id)
    && text(period.currency) === text(row.currency)
    && text(period.bank.currency) === text(row.currency);
}

function checkDate(period: ReconciliationPeriod, row: JournalRow) {
  if (!period.periodEnd) throw new BankReconciliationRequestError(409, "Set the period end date first.");
  const date = journalDate(row);
  if (!date || date < `${period.periodEnd.slice(0, 7)}-01` || date > period.periodEnd) {
    throw new BankReconciliationRequestError(409, "The journal date falls outside the period. Withdraw the unposted attempt and prepare a valid date.");
  }
}

async function linkedAdjustingId(periodId: number, journalId: number, signal?: AbortSignal): Promise<number | null> {
  const rows = await directusItems<RawRow>("bank_reconciliation_gl_links", {
    "filter[period_id][_eq]": String(periodId),
    "filter[workbench_journal_id][_eq]": String(journalId),
    fields: "adjusting_entry_id",
    limit: "1"
  }, { signal });
  return positiveId(rows[0]?.adjusting_entry_id);
}

async function validateAttempt(period: ReconciliationPeriod, row: JournalRow, signal?: AbortSignal, actorId: number | null = null) {
  if (text(row.lifecycle) !== "ACTIVE") {
    throw new BankReconciliationRequestError(409, "This journal attempt has been withdrawn or superseded.");
  }
  if (!contextMatches(period, row)) {
    throw new BankReconciliationRequestError(409, "The recorded journal no longer matches the period's company, currency or Cash in Bank mapping.");
  }
  checkDate(period, row);
  if (text(row.kind) === "REVERSAL") {
    const originalId = positiveId(row.reverses_id);
    if (originalId === null) throw new BankReconciliationRequestError(409, "The reversal has no original journal.");
    const original = await journalRow(period.id, originalId, signal);
    if (text(original.lifecycle) !== "ACTIVE" || (await linkedAdjustingId(period.id, originalId, signal)) === null) {
      throw new BankReconciliationRequestError(409, "The original is no longer an active posted journal.");
    }
    await validateAccounts(snapshot(row), true, signal);
    return;
  }
  const key = `${text(row.source_type)}:${numberValue(row.source_id)}`;
  const fresh = await currentEntry(period.id, key, signal, actorId);
  await validateAccounts(fresh, false, signal);
  if (text(row.source_hash) !== text(fresh.sourceHash)) {
    throw new BankReconciliationRequestError(409, "The source or posting date changed. Withdraw the old attempt before preparing another journal.");
  }
}

async function reversalEntry(period: ReconciliationPeriod, original: JournalRow, signal?: AbortSignal, actorId: number | null = null): Promise<RawRow> {
  if (text(original.kind) !== "ADJUSTMENT" || text(original.lifecycle) !== "ACTIVE" || text(original.gl_status) !== "POSTED") {
    throw new BankReconciliationRequestError(409, "Only an active confirmed posting can be reversed.");
  }
  const adjustingId = await linkedAdjustingId(period.id, numberValue(original.id), signal);
  if (adjustingId === null) throw new BankReconciliationRequestError(409, "The original GL posting cannot be confirmed.");
  const existing = await directusItems<RawRow>("bank_reconciliation_journals", {
    "filter[period_id][_eq]": String(period.id),
    "filter[reverses_id][_eq]": String(numberValue(original.id)),
    "filter[lifecycle][_eq]": "ACTIVE",
    fields: "id",
    limit: "1"
  }, { signal });
  if (existing[0]) throw new BankReconciliationRequestError(409, "A reversal attempt already exists. Retry or withdraw that attempt first.");
  const posting = await getPosting(period.id, null, signal, false, actorId);
  const dates = posting.postingDate && typeof posting.postingDate === "object" ? posting.postingDate as RawRow : {};
  if (dates.valid !== true) throw new BankReconciliationRequestError(409, "Choose a valid posting date first.");
  const adjusting = await directusItem<RawRow>("adjusting_entries", adjustingId, {
    fields: "id,je_no,description",
    signal
  });
  if (!adjusting) throw new BankReconciliationRequestError(409, "The original GL posting cannot be confirmed.");
  const details = await directusItems<RawRow>("adjusting_entry_details", {
    "filter[aje_id][_eq]": String(adjustingId),
    fields: "id,coa_id,debit,credit,department_id",
    sort: "id",
    limit: "-1"
  }, { signal });
  const coaIds = [...new Set(details.map(detail => positiveId(detail.coa_id)).filter((value): value is number => value !== null))];
  const accounts = coaIds.length > 0
    ? await directusItems<RawRow>("chart_of_accounts", {
      "filter[coa_id][_in]": coaIds.join(","),
      fields: "coa_id,gl_code,account_title,status",
      limit: "-1"
    }, { signal })
    : [];
  const accountMap = new Map(accounts.map(account => [numberValue(account.coa_id), account]));
  const saved = snapshot(original);
  const lines = details.map(detail => {
    const account = accountMap.get(numberValue(detail.coa_id));
    return {
      account: account ? {
        id: numberValue(account.coa_id),
        code: text(account.gl_code),
        name: text(account.account_title),
        status: text(account.status),
        classification: ""
      } : null,
      debit: money(detail.credit) ?? "0.00",
      credit: money(detail.debit) ?? "0.00",
      departmentId: positiveId(detail.department_id),
      originalDetailId: numberValue(detail.id),
      role: null
    };
  });
  const entry: RawRow = {
    sourceType: text(original.source_type),
    sourceId: numberValue(original.source_id),
    sourceLabel: saved.sourceLabel ?? null,
    sourceDate: saved.sourceDate ?? null,
    date: dateOnly(dates.effective),
    explanation: `Reversal of ${journalNumber(original)}: ${text(adjusting.description)}`,
    issues: [],
    postedBy: null,
    postedAt: null,
    departmentId: period.departmentId,
    lines,
    reversesNumber: journalNumber(original)
  };
  entry.sourceHash = hash(entry);
  return entry;
}

async function prepare(
  periodId: number,
  action: PostingAction,
  command: PostingCommand,
  requestId: string,
  fingerprint: string,
  actorId: number,
  signal?: AbortSignal
) {
  const existing = await requestRow(periodId, requestId, signal);
  if (existing) {
    if (text(existing.request_hash) !== fingerprint) {
      throw new BankReconciliationRequestError(409, "This request ID was already used for a different command.");
    }
    return;
  }
  const period = await getPeriod(periodId, null, signal);
  if (command.version === null || command.version === undefined || Number(command.version) !== period.version) {
    throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
  }
  if (command.bankVersion === null || command.bankVersion === undefined || Number(command.bankVersion) !== period.bank.version) {
    throw new BankReconciliationRequestError(409, "Bank configuration changed. Refresh data before continuing.");
  }

  const ids: number[] = [];
  if (action === "POST" && (command.journalId === null || command.journalId === undefined)) {
    const keys = Array.isArray(command.sourceKeys) ? command.sourceKeys.map(value => text(value)).filter(Boolean) : [];
    if (keys.length === 0 || new Set(keys).size !== keys.length) {
      throw new BankReconciliationRequestError(400, "Select one or more distinct Ready entries.", { sourceKeys: "Select one or more distinct Ready entries." });
    }
    for (const key of keys) {
      const entry = await currentEntry(periodId, key, signal, actorId);
      await validateAccounts(entry, false, signal);
      const reserved = await directusItems<RawRow>("bank_reconciliation_journals", {
        "filter[period_id][_eq]": String(periodId),
        "filter[reservation_key][_eq]": key,
        fields: "id",
        limit: "1"
      }, { signal });
      if (reserved[0]) throw new BankReconciliationRequestError(409, "This source already has a pending, exported, or posted journal.");
      const failed = await directusItems<RawRow>("bank_reconciliation_journals", {
        "filter[period_id][_eq]": String(periodId),
        "filter[source_type][_eq]": text(entry.sourceType),
        "filter[source_id][_eq]": String(numberValue(entry.sourceId)),
        "filter[gl_status][_eq]": "FAILED",
        "filter[lifecycle][_eq]": "ACTIVE",
        fields: "id",
        limit: "-1"
      }, { signal });
      for (const row of failed) {
        const id = positiveId(row.id);
        if (id) {
          await directusUpdate("bank_reconciliation_journals", { id: { _eq: id } }, { lifecycle: "SUPERSEDED" }, { signal });
        }
      }
      ids.push(await reserveJournal(period, entry, "ADJUSTMENT", null, requestId, actorId, signal));
    }
  } else {
    const journalId = positiveId(command.journalId);
    if (journalId === null) throw new BankReconciliationRequestError(400, "Select a workbench journal.", { journalId: "Select a workbench journal." });
    const row = await journalRow(periodId, journalId, signal);
    if (action === "REVERSE") {
      const entry = await reversalEntry(period, row, signal, actorId);
      ids.push(await reserveJournal(period, entry, "REVERSAL", journalId, requestId, actorId, signal));
    } else if (action === "RETRY") {
      if (text(row.lifecycle) !== "ACTIVE" || text(row.gl_status) === "POSTED") {
        throw new BankReconciliationRequestError(409, "This attempt can no longer be posted or exported.");
      }
      if (action === "RETRY") {
        if (text(row.gl_status) === "EXPORTED") {
          throw new BankReconciliationRequestError(409, "Verify or withdraw the exported journal before attempting direct posting.");
        }
        const exporting = await directusItems<RawRow>("bank_reconciliation_posting_requests", {
          "filter[period_id][_eq]": String(periodId),
          "filter[action][_eq]": "EXPORT",
          "filter[state][_eq]": "PREPARED",
          fields: "journal_ids",
          limit: "-1"
        }, { signal });
        if (exporting.some(request => journalIds(request as RequestRow).includes(journalId))) {
          throw new BankReconciliationRequestError(409, "Verify or withdraw the exported journal before attempting direct posting.");
        }
      }
      if (text(row.gl_status) !== "EXPORTED") await validateAttempt(period, row, signal, actorId);
      await directusUpdate("bank_reconciliation_journals", { id: { _eq: journalId } }, {
        operation_request: requestId,
        gl_status: text(row.gl_status) === "EXPORTED" ? "EXPORTED" : "PENDING",
        last_error: null
      }, { signal });
      ids.push(journalId);
    } else if (action === "WITHDRAW") {
      if (text(row.lifecycle) !== "ACTIVE" || text(row.gl_status) === "POSTED") {
        throw new BankReconciliationRequestError(409, "Only an unconfirmed attempt can be withdrawn.");
      }
      if (command.acknowledgeWithdrawal !== true) {
        throw new BankReconciliationRequestError(400, "Confirm that this file has not been imported and must not be imported later.", {
          acknowledgeWithdrawal: "Confirm that this file has not been imported and must not be imported later."
        });
      }
      const expectedKey = uuidv5(`BR-JOURNAL:${journalId}`);
      const candidates = await directusItems<RawRow>("adjusting_entries", {
        "filter[_or][0][reference][_eq]": importReference(row),
        "filter[_or][1][source_transaction_ref][_eq]": importReference(row),
        fields: "id,status,reference,source_transaction_ref,creation_request_key",
        limit: "-1"
      }, { signal });
      const foreign = candidates.filter(candidate =>
        text(candidate.creation_request_key) !== expectedKey || text(candidate.status) === "Posted"
      );
      if (foreign.length > 0) {
        throw new BankReconciliationRequestError(409, "An ERP journal already uses this import reference. Verify or reconcile it before withdrawing.");
      }
      await directusUpdate("bank_reconciliation_journals", { id: { _eq: journalId } }, {
        lifecycle: "WITHDRAWN",
        operation_request: null
      }, { signal });
      ids.push(journalId);
      await audit(period, actorId, "JOURNAL_WITHDRAWN", { journal: journalNumber(row) }, { fileMustNotBeImported: true }, signal);
    } else {
      throw new BankReconciliationRequestError(400, "Unknown posting action.", { action: "Unknown posting action." });
    }
  }

  const state = receiptState(action);
  try {
    await directusCreate("bank_reconciliation_posting_requests", {
      period_id: periodId,
      request_id: requestId,
      action,
      request_hash: fingerprint,
      journal_ids: ids,
      state,
      actor_id: actorId,
      created_at: manilaNow(),
      updated_at: manilaNow(),
      last_error: null
    }, { signal });
  } catch (error) {
    const raced = await requestRow(periodId, requestId, signal).catch(() => null);
    if (raced) {
      if (text(raced.request_hash) !== fingerprint) {
        throw new BankReconciliationRequestError(409, "This request ID was already used for a different command.");
      }
      return;
    }
    throw error;
  }
  await touch(period, actorId, signal);
  if (state === "PENDING" || state === "PREPARED") {
    await audit(period, actorId, "JOURNALS_PREPARED", null, { requestId, journals: ids, action }, signal);
  }
}

async function ajeCall(path: string, method: string, body: unknown, signal?: AbortSignal): Promise<RawRow> {
  const response = await proxySpring(path, {
    method,
    body: JSON.stringify(body),
    signal
  }, undefined, 60000);
  const payload = await response.json().catch(() => null) as RawRow | null;
  if (!response.ok) {
    const message = text(payload?.message) || "The AJE service rejected the journal.";
    throw new BankReconciliationRequestError(response.status >= 500 ? 503 : response.status, message);
  }
  return payload ?? {};
}

async function existingAje(reference: string, signal?: AbortSignal): Promise<RawRow | null> {
  const rows = await directusItems<RawRow>("adjusting_entries", {
    "filter[reference][_eq]": reference,
    fields: "id,je_no,status,version,reference,transaction_date,creation_request_key",
    sort: "-id",
    limit: "1"
  }, { signal });
  return rows[0] ?? null;
}

async function postJournal(period: ReconciliationPeriod, row: JournalRow, actorId: number, signal?: AbortSignal) {
  const journalId = numberValue(row.id);
  if (await linkedAdjustingId(period.id, journalId, signal) !== null) {
    await directusUpdate("bank_reconciliation_journals", { id: { _eq: journalId } }, {
      gl_status: "POSTED",
      last_error: null,
      operation_request: null,
      verified_by: actorId,
      verified_at: manilaNow()
    }, { signal });
    return;
  }
  const saved = snapshot(row);
  const lines = entryLines(saved.lines);
  const kind = text(row.kind) === "REVERSAL" ? "REVERSAL" : "ADJUSTMENT";
  const isReversal = kind === "REVERSAL";
  let fallbackDepartment = isReversal ? null : (positiveId(saved.departmentId) ?? period.departmentId);
  if (!isReversal && fallbackDepartment === null) {
    fallbackDepartment = await actorDepartmentId(actorId, signal);
  }
  if (lines.some(line => requiresDepartment(line) && lineDepartment(line, fallbackDepartment) === null)) {
    throw new BankReconciliationRequestError(409, "No posting department is configured for this period.");
  }
  const reference = importReference(row);
  const originalId = isReversal ? positiveId(row.reverses_id) : null;
  const originalAdjustingId = originalId === null ? null : await linkedAdjustingId(period.id, originalId, signal);
  if (isReversal && originalAdjustingId === null) {
    throw new BankReconciliationRequestError(409, "The original GL posting cannot be confirmed.");
  }
  const details = lines.map(line => {
    const accountId = positiveId(lineAccount(line)?.id);
    if (accountId === null) throw new BankReconciliationRequestError(409, "A recorded journal has no account.");
    return {
      coaId: accountId,
      debit: Number(line.debit ?? 0),
      credit: Number(line.credit ?? 0),
      departmentId: isReversal ? positiveId(line.departmentId ?? line.department_id) : lineDepartment(line, fallbackDepartment),
      description: text(saved.explanation).slice(0, 1000) || null,
      ...(isReversal && line.originalDetailId != null ? { originalDetailId: numberValue(line.originalDetailId) } : {})
    };
  });
  const creationRequestKey = uuidv5(`BR-JOURNAL:${journalId}`);
  let aje = await existingAje(reference, signal);
  if (aje && text(aje.creation_request_key) !== creationRequestKey) {
    throw new BankReconciliationRequestError(409, "An ERP journal already uses this reference. Verify or reconcile it before posting.");
  }
  if (!aje) {
    aje = await ajeCall(AJE_ROOT, "POST", {
      transactionDate: journalDate(row),
      description: text(saved.explanation).slice(0, 255) || `Bank reconciliation ${journalNumber(row)}`,
      reference,
      entryKind: kind,
      ...(kind === "REVERSAL" ? { reversalMode: "FULL", originalEntryId: originalAdjustingId } : {}),
      creationRequestKey,
      departmentId: fallbackDepartment,
      details
    }, signal);
  }
  let id = positiveId(aje.id);
  if (id === null) throw new BankReconciliationRequestError(503, "The AJE service did not return the journal.");
  let version = Number(aje.version);
  let status = text(aje.status);
  if (status === "Cancelled" || status === "Rejected") {
    throw new BankReconciliationRequestError(409, "The AJE journal was cancelled or rejected. Withdraw this attempt and prepare a new journal.");
  }
  if (status !== "Posted" && status !== "Submitted" && status !== "Failed") {
    const submitted = await ajeCall(`${AJE_ROOT}/${id}/submit`, "POST", {
      version,
      ...(status === "For Revision" ? { reason: "Bank reconciliation posting" } : {})
    }, signal);
    version = Number(submitted.version);
    status = text(submitted.status);
  }
  if (status !== "Posted") {
    const posted = await ajeCall(`${AJE_ROOT}/${id}/post`, "POST", { version }, signal);
    status = text(posted.status);
    id = positiveId(posted.id) ?? id;
  }
  if (status !== "Posted") throw new BankReconciliationRequestError(503, "The AJE journal did not reach Posted status.");

  const links = await directusItems<RawRow>("bank_reconciliation_gl_links", {
    "filter[adjusting_entry_id][_eq]": String(id),
    fields: "id",
    limit: "1"
  }, { signal });
  if (!links[0]) {
    await directusCreate("bank_reconciliation_gl_links", {
      period_id: period.id,
      adjusting_entry_id: id,
      source_type: text(row.source_type),
      source_id: numberValue(row.source_id),
      workbench_journal_id: journalId
    }, { signal });
  }
  await directusUpdate("bank_reconciliation_journals", { id: { _eq: journalId } }, {
    gl_status: "POSTED",
    last_error: null,
    operation_request: null,
    verified_by: actorId,
    verified_at: manilaNow()
  }, { signal });
  if (kind === "REVERSAL" && originalId !== null) {
    await directusUpdate("bank_reconciliation_journals", { id: { _eq: originalId }, lifecycle: { _eq: "ACTIVE" } }, {
      lifecycle: "REVERSED",
      reversed_by_id: journalId
    }, { signal });
  }
  await audit(period, actorId, kind === "REVERSAL" ? "JOURNAL_REVERSED" : "JOURNAL_POSTED", null, {
    journal: journalNumber(row),
    glJournalId: id,
    sourceType: text(row.source_type),
    sourceId: numberValue(row.source_id)
  }, signal);
}

async function postPending(periodId: number, requestId: string, actorId: number, signal?: AbortSignal) {
  const request = await requestRow(periodId, requestId, signal);
  if (!request || text(request.state) !== "PENDING") return;
  const period = await getPeriod(periodId, null, signal);
  if (period.status !== "OPEN") throw new BankReconciliationRequestError(409, "The period is closed.");
  for (const journalId of journalIds(request)) {
    const row = await journalRow(periodId, journalId, signal);
    if (text(row.operation_request) !== requestId) {
      throw new BankReconciliationRequestError(409, "Another command now owns this attempt. Refresh its status.");
    }
    if (text(row.gl_status) === "POSTED") continue;
    await validateAttempt(period, row, signal, actorId);
    await postJournal(period, row, actorId, signal);
  }
  await directusUpdate("bank_reconciliation_posting_requests", { id: { _eq: numberValue(request.id) } }, {
    state: "POSTED",
    last_error: null,
    updated_at: manilaNow()
  }, { signal });
  await touch(period, actorId, signal);
}

async function failPending(periodId: number, requestId: string, actorId: number, error: unknown, signal?: AbortSignal) {
  const request = await requestRow(periodId, requestId, signal);
  if (!request || text(request.state) !== "PENDING") return;
  const message = error instanceof Error ? error.message : "The GL batch was rolled back.";
  const journals = await directusItems<RawRow>("bank_reconciliation_journals", {
    "filter[period_id][_eq]": String(periodId),
    "filter[operation_request][_eq]": requestId,
    "filter[gl_status][_eq]": "PENDING",
    fields: "id",
    limit: "-1"
  }, { signal });
  for (const row of journals) {
    const id = positiveId(row.id);
    if (id) {
      await directusUpdate("bank_reconciliation_journals", { id: { _eq: id } }, {
        gl_status: "FAILED",
        last_error: message,
        operation_request: null
      }, { signal });
    }
  }
  await directusUpdate("bank_reconciliation_posting_requests", { id: { _eq: numberValue(request.id) } }, {
    state: "FAILED",
    last_error: message,
    updated_at: manilaNow()
  }, { signal });
  const period = await getPeriod(periodId, null, signal);
  await touch(period, actorId, signal);
  await audit(period, actorId, "JOURNAL_POSTING_FAILED", null, {
    requestId,
    journalIds: journalIds(request)
  }, signal);
}

export async function executePosting(
  periodId: number,
  action: PostingAction,
  command: PostingCommand,
  actorId: number,
  signal?: AbortSignal
): Promise<PostingReceipt> {
  if (!command || typeof command !== "object") {
    throw new BankReconciliationRequestError(400, "Send a posting command.");
  }
  const requestId = uuid(command.requestId);
  const fingerprint = requestHash(action, command);
  await prepare(periodId, action, command, requestId, fingerprint, actorId, signal);
  if (action === "POST" || action === "REVERSE" || action === "RETRY") {
    try {
      await postPending(periodId, requestId, actorId, signal);
    } catch (error) {
      try {
        await failPending(periodId, requestId, actorId, error, signal);
      } catch {
        throw new BankReconciliationRequestError(503, "The posting outcome is not yet confirmed. Check this request before retrying.");
      }
      throw error;
    }
  }
  return receipt(periodId, requestId, signal, actorId);
}
