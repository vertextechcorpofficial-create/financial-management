import { createHash } from "node:crypto";
import type { ReconciliationPeriod } from "../setup-types";
import type { TransactionLine } from "../transaction-types";
import { actorDepartmentId } from "./actor-department";
import { withCommandLease } from "./commands";
import { directusCreate, directusCreateMany, directusDelete, directusItem, directusItems, directusUpdate } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import { getPosting } from "./posting";
import { refreshLedger, type LedgerFeed } from "./refresh";
import { getLifecycle } from "./snapshots";
import {
  amount,
  flag,
  ledgerTreatment,
  money,
  numberValue,
  positiveId,
  reconciliationSummary,
  text,
  timingItem
} from "./state";
import { manilaNow } from "../../server/time";
import { loadTransactionRows, transactionLine } from "./transactions";

type RawRow = Record<string, unknown>;

export interface LifecycleCommand {
  requestId?: unknown;
  version?: unknown;
  reason?: unknown;
}

export interface LifecycleReceipt {
  state: "CLOSED" | "OPEN" | "REVIEW_REQUIRED";
  periodId: number;
  version: number;
  closureId?: number;
  revision?: number;
  carriedCount?: number;
  blockers?: string[];
  message: string;
  beforeBalance?: string | null;
  afterBalance?: string | null;
}

interface ReceiptRow {
  action?: unknown;
  request_hash?: unknown;
  response?: unknown;
}

interface ClosureRow {
  id?: unknown;
  revision?: unknown;
  closed_by?: unknown;
  closed_by_name?: unknown;
  closed_at?: unknown;
  gl_signature?: unknown;
  snapshot?: unknown;
}

const RECEIPT_FIELDS = "action,request_hash,response";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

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
  return sha256(JSON.stringify(canonical(value)));
}

function objectValue(value: unknown): RawRow | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as RawRow;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as RawRow : null;
  } catch {
    return null;
  }
}

function uuid(value: unknown): string {
  const raw = text(value);
  if (!/^[a-fA-F0-9-]{36}$/.test(raw)) {
    throw new BankReconciliationRequestError(400, "Send a valid request UUID.", { requestId: "Send a valid request UUID." });
  }
  return raw;
}

function requestHash(action: string, command: LifecycleCommand): string {
  return hash({
    action,
    command: {
      requestId: command.requestId,
      version: command.version,
      reason: command.reason ?? null
    }
  });
}

async function findReceipt(periodId: number, requestId: string, signal?: AbortSignal): Promise<ReceiptRow | null> {
  const rows = await directusItems<ReceiptRow>("bank_reconciliation_lifecycle_requests", {
    "filter[period_id][_eq]": String(periodId),
    "filter[request_id][_eq]": requestId,
    fields: RECEIPT_FIELDS,
    limit: "1"
  }, { signal });
  return rows[0] ?? null;
}

function receiptResponse(receipt: ReceiptRow): LifecycleReceipt {
  const response = objectValue(receipt.response);
  if (!response) throw new BankReconciliationRequestError(503, "The lifecycle receipt is unavailable.");
  return response as unknown as LifecycleReceipt;
}

async function saveReceipt(
  periodId: number,
  requestId: string,
  action: string,
  requestHashValue: string,
  response: LifecycleReceipt,
  actorId: number,
  signal?: AbortSignal
): Promise<LifecycleReceipt> {
  try {
    await directusCreate("bank_reconciliation_lifecycle_requests", {
      period_id: periodId,
      request_id: requestId,
      action,
      request_hash: requestHashValue,
      response,
      actor_id: actorId,
      created_at: manilaNow()
    }, { signal });
    return response;
  } catch (error) {
    const existing = await findReceipt(periodId, requestId, signal).catch(() => null);
    if (existing) {
      if (text(existing.request_hash) !== requestHashValue) {
        throw new BankReconciliationRequestError(409, "This lifecycle request ID was used for another command.");
      }
      return receiptResponse(existing);
    }
    throw error;
  }
}

async function audit(
  period: ReconciliationPeriod,
  actorId: number,
  action: string,
  before: unknown,
  after: unknown,
  signal?: AbortSignal
) {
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

async function lifecycleState(period: ReconciliationPeriod, signal?: AbortSignal) {
  return getLifecycle({
    id: period.id,
    bank_id: period.bankId,
    status: period.status,
    previous_period_id: period.lifecycle?.previousPeriodId ?? null
  }, false, signal);
}

async function currentClosure(periodId: number, closureId: number, signal?: AbortSignal): Promise<ClosureRow> {
  const row = await directusItem<ClosureRow>("bank_reconciliation_closures", closureId, {
    fields: "id,revision,closed_by,closed_by_name,closed_at,gl_signature,snapshot",
    signal
  });
  if (!row || numberValue(row.id) !== closureId) {
    throw new BankReconciliationRequestError(404, "Closure revision not found.");
  }
  return row;
}

function pane(lines: Array<TransactionLine & { jeNumber: string }>) {
  const matched = lines.filter(line => line.matchId !== null).length;
  const net = lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0);
  return {
    items: lines,
    total: lines.length,
    matched,
    open: lines.length - matched,
    net: (net / 100).toFixed(2)
  };
}

function journalName(journals: Map<string, Set<string>>, key: string): string {
  return [...(journals.get(key) ?? [])].join(", ");
}

function filename(period: ReconciliationPeriod, entity: RawRow | null): string {
  const raw = text(entity?.name).trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  const name = (raw || "Entity-not-set").slice(0, 100);
  return `Bank-rec_${name}_${period.periodEnd ?? "Undated"}_Reconcile.xlsx`;
}

export async function buildReconcileModel(
  period: ReconciliationPeriod,
  actorId: number,
  actorName: string,
  signal?: AbortSignal
) {
  const [bankRows, ledgerRows, links] = await Promise.all([
    loadTransactionRows(period, "BANK", true, signal),
    loadTransactionRows(period, "LEDGER", period.ledgerBalance !== null, signal),
    directusItems<RawRow>("bank_reconciliation_gl_links", {
      "filter[period_id][_eq]": String(period.id),
      fields: "adjusting_entry_id,source_type,source_id",
      limit: "-1"
    }, { signal })
  ]);
  const adjustingIds = [...new Set(links.map(link => positiveId(link.adjusting_entry_id)).filter((value): value is number => value !== null))];
  const adjusting = adjustingIds.length > 0
    ? await directusItems<RawRow>("adjusting_entries", {
      "filter[id][_in]": adjustingIds.join(","),
      fields: "id,je_no,status",
      limit: "-1"
    }, { signal })
    : [];
  const adjustingMap = new Map(adjusting.map(row => [numberValue(row.id), row]));
  const journals = new Map<string, Set<string>>();
  for (const link of links) {
    const row = adjustingMap.get(numberValue(link.adjusting_entry_id));
    if (!row || text(row.status) !== "Posted" || !text(row.je_no)) continue;
    const key = `${text(link.source_type)}:${numberValue(link.source_id)}`;
    if (!journals.has(key)) journals.set(key, new Set());
    journals.get(key)?.add(text(row.je_no));
  }
  const groupJournals = new Map<string, Set<string>>();
  for (const row of bankRows) {
    if (row.match_id == null) continue;
    const key = `MATCH:${numberValue(row.match_id)}`;
    const refs = new Set(journals.get(key) ?? []);
    for (const value of journals.get(`BANK_LINE:${numberValue(row.id)}`) ?? []) refs.add(value);
    groupJournals.set(key, refs);
  }
  for (const [key, value] of groupJournals) journals.set(key, value);

  const bank = bankRows.map(row => ({
    ...transactionLine(row, "BANK", period),
    jeNumber: journalName(journals, row.match_id == null ? `BANK_LINE:${numberValue(row.id)}` : `MATCH:${numberValue(row.match_id)}`)
  }));
  const ledger = ledgerRows.map(row => ({
    ...transactionLine(row, "LEDGER", period),
    jeNumber: journalName(journals, row.match_id == null ? `LEDGER_LINE:${numberValue(row.id)}` : `MATCH:${numberValue(row.match_id)}`)
  }));

  const groups = new Map<number, RawRow>();
  for (const row of bankRows) {
    if (row.match_id != null) {
      const id = numberValue(row.match_id);
      if (!groups.has(id)) groups.set(id, row);
    }
  }
  const bankMembers = new Map<number, typeof bank>();
  const ledgerMembers = new Map<number, typeof ledger>();
  for (const line of bank) {
    if (line.matchId === null) continue;
    if (!bankMembers.has(line.matchId)) bankMembers.set(line.matchId, []);
    bankMembers.get(line.matchId)?.push(line);
  }
  for (const line of ledger) {
    if (line.matchId === null) continue;
    if (!ledgerMembers.has(line.matchId)) ledgerMembers.set(line.matchId, []);
    ledgerMembers.get(line.matchId)?.push(line);
  }
  const matches = [...groups.entries()]
    .sort(([left], [right]) => left - right)
    .map(([matchId, row]) => {
      const bankLines = bankMembers.get(matchId) ?? [];
      const ledgerLines = ledgerMembers.get(matchId) ?? [];
      const bankCents = bankLines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0);
      const ledgerCents = ledgerLines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0);
      return {
        id: matchId,
        label: row.match_label ?? null,
        bankReferences: bankLines.map(line => line.reference),
        ledgerReferences: ledgerLines.map(line => line.reference),
        bankAmount: (bankCents / 100).toFixed(2),
        ledgerAmount: (ledgerCents / 100).toFixed(2),
        difference: money(row.match_difference) ?? "0.00",
        treatment: row.match_kind == null ? "Exact" : text(row.match_kind) === "BOOK_ERROR" ? "Book error" : "Bank error",
        offsetAccount: `${text(row.offset_code)} ${text(row.offset_name)}`.trim(),
        jeNumber: journalName(journals, `MATCH:${matchId}`)
      };
    });

  const company = period.companyId === null ? null : await directusItem<RawRow>("company_list", period.companyId, {
    fields: "company_id,company_code,company_name",
    signal
  });
  const entity = company ? { id: company.company_id, code: company.company_code, name: company.company_name } : null;
  return {
    period,
    entity,
    bank: pane(bank),
    ledger: pane(ledger),
    matches,
    reconciliation: reconciliationSummary(period, bankRows, ledgerRows),
    generatedAt: `${manilaNow()}+08:00`,
    generatedBy: { id: actorId, name: actorName },
    filename: filename(period, entity)
  };
}

async function markClosed(
  period: ReconciliationPeriod,
  closure: ClosureRow,
  actorId: number,
  signal?: AbortSignal
) {
  const version = period.version + 1;
  const updated = await directusUpdate(
    "bank_reconciliation_periods",
    { id: { _eq: period.id }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
    {
      status: "CLOSED",
      closed_by: numberValue(closure.closed_by),
      closed_at: text(closure.closed_at),
      current_closure_id: numberValue(closure.id),
      version,
      updated_by: actorId,
      updated_at: manilaNow()
    },
    { signal }
  );
  if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before closing.");
  return version;
}

export async function closePeriod(
  periodId: number,
  command: LifecycleCommand,
  actorId: number,
  actorName: string,
  feed: LedgerFeed,
  signal?: AbortSignal
): Promise<LifecycleReceipt> {
  const requestId = uuid(command.requestId);
  const requestHashValue = requestHash("CLOSE", command);
  const existing = await findReceipt(periodId, requestId, signal);
  if (existing) {
    if (text(existing.request_hash) !== requestHashValue) {
      throw new BankReconciliationRequestError(409, "This lifecycle request ID was used for another command.");
    }
    return receiptResponse(existing);
  }

  const period = await getPeriod(periodId, null, signal);
  if (period.status === "CLOSED" && period.lifecycle?.closureId) {
    const closure = await currentClosure(periodId, period.lifecycle.closureId, signal);
    return saveReceipt(periodId, requestId, "CLOSE", requestHashValue, {
      state: "CLOSED",
      periodId,
      closureId: numberValue(closure.id),
      revision: numberValue(closure.revision),
      version: period.version,
      message: "Period closed. Its financial snapshot is preserved."
    }, actorId, signal);
  }
  if (command.version === null || command.version === undefined || Number(command.version) !== period.version) {
    throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
  }

  const latest = await directusItems<ClosureRow>("bank_reconciliation_closures", {
    "filter[period_id][_eq]": String(periodId),
    fields: "id,revision,closed_by,closed_by_name,closed_at,gl_signature,snapshot",
    sort: "-revision",
    limit: "1"
  }, { signal });
  const recovery = latest[0];
  const recoverySnapshot = recovery ? objectValue(recovery.snapshot) : null;
  const recoveryPeriod = objectValue(recoverySnapshot?.period);
  if (recovery && recoveryPeriod && Number(recoveryPeriod.version) === period.version + 1) {
    const version = await markClosed(period, recovery, actorId, signal);
    const response: LifecycleReceipt = {
      state: "CLOSED",
      periodId,
      closureId: numberValue(recovery.id),
      revision: numberValue(recovery.revision),
      version,
      message: "Period closed. Its financial snapshot is preserved."
    };
    await saveReceipt(periodId, requestId, "CLOSE", requestHashValue, response, actorId, signal);
    await audit(period, actorId, "PERIOD_CLOSED", null, response, signal);
    return response;
  }

  const before = period;
  const refreshed = await refreshLedger(periodId, command.version, feed, actorId, signal);
  const posting = await getPosting(periodId, null, signal, false, actorId);
  const eligibility = objectValue(posting.closureEligibility);
  const blockers = Array.isArray(eligibility?.blockers) ? (eligibility?.blockers as unknown[]).map(value => text(value)) : [];
  const changed = before.ledgerSignature !== refreshed.ledgerSignature
    || before.ledgerBalance !== refreshed.ledgerBalance
    || JSON.stringify(before.ledgerCheck) !== JSON.stringify(refreshed.ledgerCheck);
  if (changed) {
    const response: LifecycleReceipt = {
      state: "REVIEW_REQUIRED",
      periodId,
      version: refreshed.version,
      beforeBalance: before.ledgerBalance,
      afterBalance: refreshed.ledgerBalance,
      blockers,
      message: "The ledger feed changed during closure validation. Review the refreshed reconciliation, then close again."
    };
    await saveReceipt(periodId, requestId, "CLOSE", requestHashValue, response, actorId, signal);
    await audit(period, actorId, "CLOSE_REVIEW_REQUIRED", null, response, signal);
    return response;
  }
  if (!eligibility || eligibility.canClose !== true) {
    return saveReceipt(periodId, requestId, "CLOSE", requestHashValue, {
      state: "REVIEW_REQUIRED",
      periodId,
      version: refreshed.version,
      blockers,
      message: "Resolve the closure requirements before trying again."
    }, actorId, signal);
  }

  return withCommandLease({ periodId, requestId, action: "CLOSE", payload: command }, async () => {
    const current = await getPeriod(periodId, null, signal);
    if (current.status !== "OPEN" || current.version !== refreshed.version) {
      throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
    }
    const reconcile = await buildReconcileModel(current, actorId, actorName, signal);
    const livePosting = await getPosting(periodId, null, signal, false, actorId);
    const savedPeriod: ReconciliationPeriod = { ...current, status: "CLOSED", version: current.version + 1 };
    reconcile.period = savedPeriod;
    livePosting.period = savedPeriod;
    const rawLedger = await loadTransactionRows(current, "LEDGER", true, signal);
    const closedAt = manilaNow();
    const latestRevision = await directusItems<RawRow>("bank_reconciliation_closures", {
      "filter[period_id][_eq]": String(periodId),
      fields: "revision",
      sort: "-revision",
      limit: "1"
    }, { signal });
    const revision = numberValue(latestRevision[0]?.revision ?? 0) + 1;
    const snapshot = {
      schemaVersion: 1,
      period: savedPeriod,
      reconcile,
      posting: livePosting,
      rawLedger,
      closedBy: { id: actorId, name: actorName },
      closedAt
    };
    const created = await directusCreate<RawRow>("bank_reconciliation_closures", {
      period_id: periodId,
      revision,
      schema_version: 1,
      closed_by: actorId,
      closed_by_name: actorName,
      closed_at: closedAt,
      gl_signature: current.ledgerSignature ?? "",
      snapshot
    }, { signal });
    const closureId = positiveId(created.id);
    if (!closureId) throw new BankReconciliationRequestError(503, "Directus did not return the closure.");
    const version = await markClosed(current, { ...created, id: closureId, revision, closed_by: actorId, closed_at: closedAt }, actorId, signal);
    const response: LifecycleReceipt = {
      state: "CLOSED",
      periodId,
      closureId,
      revision,
      version,
      message: "Period closed. Its financial snapshot is preserved."
    };
    await saveReceipt(periodId, requestId, "CLOSE", requestHashValue, response, actorId, signal);
    await audit(current, actorId, "PERIOD_CLOSED", null, response, signal);
    return response;
  });
}

export async function reopenPeriod(
  periodId: number,
  command: LifecycleCommand,
  actorId: number,
  signal?: AbortSignal
): Promise<LifecycleReceipt> {
  const requestId = uuid(command.requestId);
  const requestHashValue = requestHash("REOPEN", command);
  const existing = await findReceipt(periodId, requestId, signal);
  if (existing) {
    if (text(existing.request_hash) !== requestHashValue) {
      throw new BankReconciliationRequestError(409, "This lifecycle request ID was used for another command.");
    }
    return receiptResponse(existing);
  }
  const period = await getPeriod(periodId, null, signal);
  if (command.version === null || command.version === undefined || Number(command.version) !== period.version) {
    throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
  }
  if (period.status === "OPEN" && period.lifecycle?.closureId == null) {
    return saveReceipt(periodId, requestId, "REOPEN", requestHashValue, {
      state: "OPEN",
      periodId,
      version: period.version,
      message: "Period reopened. Previous closure revisions remain read-only."
    }, actorId, signal);
  }
  const state = await lifecycleState(period, signal);
  if (!state.canReopen) {
    throw new BankReconciliationRequestError(409, "Only the latest closed period without a successor can be reopened or followed by a new period. Record earlier corrections in the current open period.");
  }
  const closureId = period.lifecycle?.closureId ?? null;
  if (closureId === null) {
    throw new BankReconciliationRequestError(409, "This closed period has no preserved snapshot. Its history cannot be reconstructed from current GL data.");
  }
  const reason = text(command.reason);
  if (!reason) throw new BankReconciliationRequestError(400, "Enter a written reason for reopening.", { reason: "Enter a written reason for reopening." });

  return withCommandLease({ periodId, requestId, action: "REOPEN", payload: command }, async () => {
    const current = await getPeriod(periodId, null, signal);
    if (current.version !== period.version || current.status !== "CLOSED") {
      throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
    }
    const updated = await directusUpdate(
      "bank_reconciliation_periods",
      { id: { _eq: periodId }, version: { _eq: current.version }, status: { _eq: "CLOSED" } },
      {
        status: "OPEN",
        closed_by: null,
        closed_at: null,
        current_closure_id: null,
        version: current.version + 1,
        updated_by: actorId,
        updated_at: manilaNow()
      },
      { signal }
    );
    if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
    const response: LifecycleReceipt = {
      state: "OPEN",
      periodId,
      version: current.version + 1,
      message: "Period reopened. Previous closure revisions remain read-only."
    };
    await saveReceipt(periodId, requestId, "REOPEN", requestHashValue, response, actorId, signal);
    await audit(current, actorId, "PERIOD_REOPENED", { closureId }, { reason, version: response.version }, signal);
    return response;
  });
}

export async function nextPeriod(
  periodId: number,
  command: LifecycleCommand,
  actorId: number,
  signal?: AbortSignal
): Promise<LifecycleReceipt> {
  const requestId = uuid(command.requestId);
  const requestHashValue = requestHash("NEXT", command);
  const existing = await findReceipt(periodId, requestId, signal);
  if (existing) {
    if (text(existing.request_hash) !== requestHashValue) {
      throw new BankReconciliationRequestError(409, "This lifecycle request ID was used for another command.");
    }
    return receiptResponse(existing);
  }
  const period = await getPeriod(periodId, null, signal);
  if (command.version === null || command.version === undefined || Number(command.version) !== period.version) {
    throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
  }
  const childRows = await directusItems<RawRow>("bank_reconciliation_periods", {
    "filter[previous_period_id][_eq]": String(periodId),
    fields: "id",
    limit: "1"
  }, { signal });
  if (childRows[0]) {
    const childId = numberValue(childRows[0].id);
    const carried = await directusItems<RawRow>("bank_reconciliation_ledger_lines", {
      "filter[period_id][_eq]": String(childId),
      "filter[carried_from_period_id][_eq]": String(periodId),
      fields: "id",
      limit: "-1"
    }, { signal });
    return saveReceipt(periodId, requestId, "NEXT", requestHashValue, {
      state: "OPEN",
      periodId: childId,
      version: 0,
      carriedCount: carried.length,
      message: "Next period already started."
    }, actorId, signal);
  }
  const state = await lifecycleState(period, signal);
  if (!state.canStartNext) {
    throw new BankReconciliationRequestError(409, "Only the latest closed period without a successor can be reopened or followed by a new period. Record earlier corrections in the current open period.");
  }
  if (!period.bank.isActive) {
    throw new BankReconciliationRequestError(409, "Reactivate the bank account before starting its next period.");
  }
  const closureId = period.lifecycle?.closureId ?? null;
  if (closureId === null) {
    throw new BankReconciliationRequestError(409, "This closed period has no preserved snapshot. Its history cannot be reconstructed from current GL data.");
  }
  const closure = await currentClosure(periodId, closureId, signal);
  const snapshot = objectValue(closure.snapshot);
  const rawLedger = Array.isArray(snapshot?.rawLedger) ? snapshot.rawLedger as RawRow[] : [];

  return withCommandLease({ periodId, requestId, action: "NEXT", payload: command }, async () => {
    const current = await getPeriod(periodId, null, signal);
    if (current.version !== period.version || current.status !== "CLOSED") {
      throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
    }
    const now = manilaNow();
    const departmentId = current.departmentId ?? await actorDepartmentId(actorId, signal);
    const child = await directusCreate<RawRow>("bank_reconciliation_periods", {
      bank_id: current.bankId,
      company_id: current.companyId,
      department_id: departmentId,
      currency: current.currency,
      previous_period_id: periodId,
      statement_opening: current.statementEnding,
      created_by: actorId,
      created_at: now,
      updated_by: actorId,
      updated_at: now
    }, { signal });
    const childId = positiveId(child.id);
    if (!childId) throw new BankReconciliationRequestError(503, "Directus did not return the next period.");
    const carried: RawRow[] = [];
    try {
      const lines = rawLedger.filter(row =>
        timingItem(ledgerTreatment(row))
        && row.match_id == null
        && row.deleted_at == null
        && flag(row.is_current)
        && amount(row.amount) !== 0
      );
      if (lines.length > 0) {
        const created = await directusCreateMany<RawRow>("bank_reconciliation_ledger_lines", lines.map(row => ({
          period_id: childId,
          source_key: row.source_key,
          source_type: row.source_type,
          source_id: row.source_id,
          source_line_id: row.source_line_id,
          source_leg: row.source_leg,
          transaction_date: row.transaction_date,
          reference: row.reference,
          description: row.description,
          amount: row.amount,
          source_fingerprint: row.source_fingerprint,
          is_current: 1,
          carried_from_period_id: periodId,
          carried_from_line_id: row.id,
          origin: row.origin,
          normalized_reference: row.normalized_reference,
          import_batch_id: row.import_batch_id,
          excel_row: row.excel_row,
          created_by: actorId,
          created_at: now,
          source_journal_no: row.source_journal_no,
          // Persisted feed reference (null for LIFECYCLE lines and for
          // pre-migration snapshots that predate the field).
          journal_reference: row.journal_reference ?? null,
          source_void_review: flag(row.source_void_review) ? 1 : 0,
          ledger_treatment: ledgerTreatment(row)
        })), { signal });
        for (let index = 0; index < created.length; index += 1) {
          carried.push({ lineId: created[index].id, fromLineId: lines[index].id });
        }
      }
      const touched = await directusUpdate(
        "bank_reconciliation_periods",
        { id: { _eq: periodId }, version: { _eq: current.version }, status: { _eq: "CLOSED" } },
        { version: current.version + 1, updated_by: actorId, updated_at: now },
        { signal }
      );
      if (touched.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before continuing.");
      const response: LifecycleReceipt = {
        state: "OPEN",
        periodId: childId,
        version: 0,
        carriedCount: lines.length,
        message: "Next period started with blank dates and ending balance. The opening balance was carried forward from the previous period."
      };
      await saveReceipt(periodId, requestId, "NEXT", requestHashValue, response, actorId, signal);
      await audit(current, actorId, "NEXT_PERIOD_STARTED", null, { ...response, departmentId }, signal);
      await audit({ ...current, id: childId }, actorId, "CARRIED_FORWARD", null, {
        previousPeriodId: periodId,
        lines: carried
      }, signal);
      return response;
    } catch (error) {
      const leftovers = await directusItems<RawRow>("bank_reconciliation_ledger_lines", {
        "filter[period_id][_eq]": String(childId),
        fields: "id",
        limit: "-1"
      }, { signal }).catch(() => []);
      for (const row of leftovers) {
        const id = positiveId(row.id);
        if (id) await directusDelete("bank_reconciliation_ledger_lines", id, { signal }).catch(() => undefined);
      }
      await directusDelete("bank_reconciliation_periods", childId, { signal }).catch(() => undefined);
      throw error;
    }
  });
}

export async function getLifecycleReceipt(
  periodId: number,
  requestIdInput: unknown,
  signal?: AbortSignal
): Promise<{ action: string; response: LifecycleReceipt }> {
  const requestId = uuid(requestIdInput);
  const receipt = await findReceipt(periodId, requestId, signal);
  if (!receipt) throw new BankReconciliationRequestError(404, "Lifecycle request not found.");
  return { action: text(receipt.action), response: receiptResponse(receipt) };
}
