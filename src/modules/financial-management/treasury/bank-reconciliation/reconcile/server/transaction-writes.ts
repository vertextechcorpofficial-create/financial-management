import { createHash } from "node:crypto";
import type { ReconciliationPeriod } from "../setup-types";
import type { TransactionSide } from "../transaction-types";
import { withCommandLease } from "./commands";
import { directusCreate, directusDelete, directusItem, directusUpdate } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import {
  amount,
  bankMemoOffsetPrompt,
  classified,
  locked,
  memoOffsetSide,
  numberValue,
  positiveId,
  queued,
  reconciliationSummary,
  staging,
  standaloneAdjustment,
  text,
  timingTreatment,
  usableMemoAccount
} from "./state";
import { manilaNow } from "../../server/time";
import { loadTransactionRows, transactionLine } from "./transactions";

type RawRow = Record<string, unknown>;

export interface LineDraft {
  version?: unknown;
  date?: unknown;
  reference?: unknown;
  description?: unknown;
  amount?: unknown;
  treatment?: unknown;
  offsetAccountId?: unknown;
}

export interface TreatmentDraft {
  version?: unknown;
  treatment?: unknown;
  offsetAccountId?: unknown;
}

export interface AdjustmentQueueDraft {
  version?: unknown;
  queued?: unknown;
}

function fieldError(field: string, message: string) {
  return new BankReconciliationRequestError(400, message, { [field]: message });
}

function sideValue(value: string): TransactionSide {
  if (value !== "BANK" && value !== "LEDGER") throw fieldError("side", "Choose BANK or LEDGER.");
  return value;
}

function tableFor(side: TransactionSide): string {
  return side === "BANK" ? "bank_reconciliation_bank_lines" : "bank_reconciliation_ledger_lines";
}

function bounded(value: unknown, field: string, max: number): string {
  const result = text(value);
  if (result.length > max) throw fieldError(field, `Use at most ${max} characters for ${field}.`);
  return result;
}

function lineDate(value: unknown): string {
  const raw = text(value);
  if (!raw) throw fieldError("date", "date is missing");
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) throw fieldError("date", "date isn't valid");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || year > 9999
    || parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day) {
    throw fieldError("date", "date isn't valid");
  }
  return raw;
}

function lineAmount(value: unknown): string {
  const raw = text(value);
  if (!/^[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?$/.test(raw)) {
    throw fieldError("amount", "amount isn't a number");
  }
  const normalized = raw.replace(/,/g, "");
  const fraction = normalized.split(".")[1] ?? "";
  if (fraction.length > 2) throw fieldError("amount", "use at most two decimal places");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) throw fieldError("amount", "amount isn't a number");
  if (parsed === 0) throw fieldError("amount", "no amount; enter a nonzero amount");
  if (normalized.replace(/^[+-]/, "").replace(/^0+/, "").replace(".", "").length > 18) {
    throw fieldError("amount", "amount is too large");
  }
  return parsed.toFixed(2);
}

function referenceKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

function commandId(prefix: string, ...parts: unknown[]): string {
  return createHash("sha256")
    .update([prefix, ...parts.map(part => part == null ? "" : String(part))].join("|"))
    .digest("hex")
    .slice(0, 36);
}

function editable(period: ReconciliationPeriod, version: unknown) {
  if (period.status !== "OPEN") throw new BankReconciliationRequestError(409, "This reconciliation period is closed.");
  if (version === null || version === undefined || Number(version) !== period.version) {
    throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
  }
}

async function touch(period: ReconciliationPeriod, actorId: number, signal?: AbortSignal): Promise<number> {
  const next = period.version + 1;
  const updated = await directusUpdate(
    "bank_reconciliation_periods",
    { id: { _eq: period.id }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
    { version: next, updated_by: actorId, updated_at: manilaNow() },
    { signal }
  );
  if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
  return next;
}

async function restoreVersion(period: ReconciliationPeriod, nextVersion: number, signal?: AbortSignal) {
  await directusUpdate(
    "bank_reconciliation_periods",
    { id: { _eq: period.id }, version: { _eq: nextVersion } },
    { version: period.version },
    { signal }
  ).catch(() => undefined);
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

async function lookupAccount(id: number, signal?: AbortSignal): Promise<RawRow | null> {
  const account = await directusItem<RawRow>("chart_of_accounts", id, {
    fields: "coa_id,status,account_title,balance_type,bsis_code,account_type",
    signal
  });
  if (!account) return null;
  const [balance, bsis, type] = await Promise.all([
    account.balance_type == null ? null : directusItem<RawRow>("balance_type", Number(account.balance_type), { fields: "id,balance_name", signal }),
    account.bsis_code == null ? null : directusItem<RawRow>("bsis_types", Number(account.bsis_code), { fields: "id,bsis_code", signal }),
    account.account_type == null ? null : directusItem<RawRow>("account_types", Number(account.account_type), { fields: "id,account_name", signal })
  ]);
  const statement = text(bsis?.bsis_code);
  const accountType = text(type?.account_name);
  return {
    offset_id: account.coa_id,
    offset_status: account.status,
    offset_name: account.account_title,
    offset_normal_balance: text(balance?.balance_name),
    offset_statement: statement,
    offset_account_type: accountType,
    offset_classification: `${statement} / ${accountType}`
  };
}

async function validateTreatment(
  ledger: boolean,
  lineStaging: boolean,
  treatment: string | null,
  offset: number | null,
  signed: number,
  period: ReconciliationPeriod,
  signal?: AbortSignal
) {
  const adjustment = (ledger ? "BOOK_ERROR" : "RECORD_IN_BOOKS") === treatment;
  if (adjustment) {
    if (ledger && !lineStaging) {
      throw fieldError("treatment", "Use a standalone staging line for a book correction.");
    }
    if (offset === null) throw fieldError("offsetAccountId", "Choose an offset account before saving this treatment.");
    const account = await lookupAccount(offset, signal);
    if (!account || !usableMemoAccount(account, period, signed, ledger)) {
      const message = ledger
        ? `Choose a Pending or Approved ${memoOffsetSide(signed).toLowerCase()}-normal account different from Cash in Bank.`
        : bankMemoOffsetPrompt(signed);
      throw fieldError("offsetAccountId", message);
    }
    return;
  }
  if (treatment !== null) {
    const expected = ledger ? timingTreatment(signed) : "BANK_ERROR";
    if (treatment !== expected) {
      throw fieldError("treatment", ledger
        ? "Use Deposit in transit for a positive amount or Outstanding check for a negative amount."
        : "Choose Record in books or Bank error.");
    }
  }
  if (offset !== null) {
    throw fieldError("offsetAccountId", "Only a treatment that creates an adjustment uses an offset account.");
  }
}

async function findLine(
  period: ReconciliationPeriod,
  side: TransactionSide,
  lineId: number,
  signal?: AbortSignal
): Promise<RawRow> {
  const rows = await loadTransactionRows(period, side, period.ledgerBalance !== null, signal);
  const row = rows.find(item => numberValue(item.id) === lineId);
  if (!row) throw new BankReconciliationRequestError(404, "Transaction line not found.");
  return row;
}

async function writeTreatment(
  periodId: number,
  side: TransactionSide,
  lineId: number,
  treatment: string | null,
  offset: number | null,
  signal?: AbortSignal
) {
  const updated = await directusUpdate(
    tableFor(side),
    { id: { _eq: lineId }, period_id: { _eq: periodId } },
    side === "LEDGER"
      ? { ledger_treatment: treatment, offset_account_id: offset }
      : { treatment, offset_account_id: offset },
    { signal }
  );
  if (updated.length === 0) throw new BankReconciliationRequestError(409, "The line changed. Reload the transactions.");
}

async function reconciliation(period: ReconciliationPeriod, signal?: AbortSignal) {
  const bankRows = await loadTransactionRows(period, "BANK", true, signal);
  const ledgerRows = await loadTransactionRows(period, "LEDGER", period.ledgerBalance !== null, signal);
  return reconciliationSummary(period, bankRows, ledgerRows);
}

export async function addLine(
  periodId: number,
  sideValueInput: string,
  draft: LineDraft,
  actorId: number,
  signal?: AbortSignal
) {
  const side = sideValue(sideValueInput);
  if (!draft || typeof draft !== "object") throw new BankReconciliationRequestError(400, "Enter the transaction line.");
  const requestId = commandId("LINE_ADD", periodId, side, draft.version, draft.date, draft.reference, draft.description, draft.amount, draft.treatment, draft.offsetAccountId);
  return withCommandLease({ periodId, requestId, action: "LINE_ADD", payload: draft }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, draft.version);
    const reference = bounded(draft.reference, "reference", 255);
    const description = bounded(draft.description, "description", 1000);
    const date = lineDate(draft.date);
    const amountValue = lineAmount(draft.amount);
    const signed = Number(amountValue);
    const treatment = draft.treatment == null || draft.treatment === "" ? null : text(draft.treatment);
    const offset = draft.offsetAccountId == null || draft.offsetAccountId === "" ? null : Number(draft.offsetAccountId);
    const offsetId = offset !== null && Number.isSafeInteger(offset) && offset > 0 ? offset : null;
    if (offset !== null && offsetId === null) throw fieldError("offsetAccountId", "Choose an offset account before saving this treatment.");

    if (side === "LEDGER") {
      await validateTreatment(true, true, treatment, offsetId, signed, period, signal);
    } else if (treatment !== null || offsetId !== null) {
      throw fieldError("treatment", "Use the bank line treatment action after adding a bank line.");
    }

    const now = manilaNow();
    const created = await directusCreate<RawRow>(tableFor(side), {
      period_id: periodId,
      transaction_date: date,
      reference,
      normalized_reference: referenceKey(reference),
      description,
      amount: amountValue,
      ...(side === "BANK" ? { source: "MANUAL" } : { origin: "MANUAL" }),
      created_by: actorId,
      created_at: now
    }, { signal });
    const lineId = positiveId(created.id);
    if (!lineId) throw new BankReconciliationRequestError(503, "Directus did not return the created line.");
    let nextVersion: number | null = null;
    try {
      if (side === "LEDGER" && treatment !== null) {
        await writeTreatment(periodId, side, lineId, treatment, offsetId, signal);
      }
      nextVersion = await touch(period, actorId, signal);
      await audit(period, actorId, "LINE_ADDED", null, {
        side, lineId, date, reference, description, amount: amountValue
      }, signal);
      if (side === "LEDGER" && treatment !== null) {
        await audit(period, actorId, "LEDGER_TREATMENT_CHANGED", {}, {
          sourceType: "LEDGER_LINE", sourceId: lineId, lineId, treatment, offsetAccountId: offsetId
        }, signal);
      }
      return { period: await getPeriod(periodId, null, signal), lineId };
    } catch (error) {
      await directusDelete(tableFor(side), lineId, { signal }).catch(() => undefined);
      if (nextVersion !== null) await restoreVersion(period, nextVersion, signal);
      throw error;
    }
  });
}

export async function deleteLine(
  periodId: number,
  sideValueInput: string,
  lineId: number,
  version: unknown,
  actorId: number,
  signal?: AbortSignal
) {
  const side = sideValue(sideValueInput);
  const requestId = commandId("LINE_DELETE", periodId, side, lineId, version);
  return withCommandLease({ periodId, requestId, action: "LINE_DELETE" }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, version);
    const row = await findLine(period, side, lineId, signal);
    const before = transactionLine(row, side, period);
    if (!before.canDelete) {
      throw new BankReconciliationRequestError(409, "Only unmatched manual or Excel staging lines can be deleted.");
    }
    const original = await directusItem<RawRow>(tableFor(side), lineId, { signal });
    await directusDelete(tableFor(side), lineId, { signal });
    let nextVersion: number | null = null;
    try {
      nextVersion = await touch(period, actorId, signal);
      await audit(period, actorId, "LINE_DELETED", { side, line: before }, null, signal);
      return { period: await getPeriod(periodId, null, signal), deletedLineId: lineId, side };
    } catch (error) {
      if (original) {
        await directusCreate(tableFor(side), { id: lineId, ...original }).catch(() => undefined);
      }
      if (nextVersion !== null) await restoreVersion(period, nextVersion, signal);
      throw error;
    }
  });
}

async function changeTreatment(
  periodId: number,
  sideValueInput: string,
  lineId: number,
  draft: TreatmentDraft,
  offsetOnly: boolean,
  actorId: number,
  signal?: AbortSignal
) {
  const side = sideValue(sideValueInput);
  const requestId = commandId("TREATMENT", periodId, side, lineId, draft.version, draft.treatment, draft.offsetAccountId, offsetOnly);
  return withCommandLease({ periodId, requestId, action: "TREATMENT", payload: draft }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, draft.version);
    const row = await findLine(period, side, lineId, signal);
    const ledger = side === "LEDGER";
    const prior = ledger ? (row.ledger_treatment == null ? null : text(row.ledger_treatment)) : (row.treatment == null ? null : text(row.treatment));
    const treatment = draft.treatment == null || draft.treatment === "" ? null : text(draft.treatment);
    const offset = draft.offsetAccountId == null || draft.offsetAccountId === "" ? null : Number(draft.offsetAccountId);
    const offsetId = offset !== null && Number.isSafeInteger(offset) && offset > 0 ? offset : null;
    if (offset !== null && offsetId === null) throw fieldError("offsetAccountId", "Choose an offset account before saving this treatment.");
    if (locked(row) || row.match_id != null || (queued(row) && prior !== treatment)) {
      throw new BankReconciliationRequestError(409, "Resolve the match, posting reservation, or adjustment queue before changing the treatment.");
    }
    if (offsetOnly && prior === "BANK_ERROR") {
      throw new BankReconciliationRequestError(409, "Choose Record in books before selecting an offset account.");
    }
    await validateTreatment(ledger, staging(row, ledger), treatment, offsetId, amount(row.amount), period, signal);
    const before = { treatment: prior, offsetAccountId: row.offset_account_id ?? null };
    await writeTreatment(periodId, side, lineId, treatment, offsetId, signal);
    let nextVersion: number | null = null;
    try {
      nextVersion = await touch(period, actorId, signal);
      if (offsetOnly) {
        await audit(period, actorId, "OFFSET_ACCOUNT_CHANGED", {
          ...before, sourceId: lineId
        }, {
          sourceId: lineId, sourceType: "BANK_LINE", offsetAccountId: offsetId
        }, signal);
      } else {
        await audit(period, actorId, ledger ? "LEDGER_TREATMENT_CHANGED" : "TREATMENT_CHANGED", before, {
          sourceType: `${side}_LINE`, sourceId: lineId, lineId, treatment, offsetAccountId: offsetId
        }, signal);
      }
      const updated = await getPeriod(periodId, null, signal);
      return { period: updated, reconciliation: await reconciliation(updated, signal) };
    } catch (error) {
      await writeTreatment(periodId, side, lineId, prior, positiveId(row.offset_account_id), signal).catch(() => undefined);
      if (nextVersion !== null) await restoreVersion(period, nextVersion, signal);
      throw error;
    }
  });
}

export async function bankTreatment(periodId: number, lineId: number, draft: TreatmentDraft, actorId: number, signal?: AbortSignal) {
  return changeTreatment(periodId, "BANK", lineId, draft, false, actorId, signal);
}

export async function ledgerTreatment(periodId: number, lineId: number, draft: TreatmentDraft, actorId: number, signal?: AbortSignal) {
  return changeTreatment(periodId, "LEDGER", lineId, draft, false, actorId, signal);
}

export async function bankOffsetAccount(periodId: number, lineId: number, draft: TreatmentDraft, actorId: number, signal?: AbortSignal) {
  const offset = draft.offsetAccountId == null || draft.offsetAccountId === "" ? null : Number(draft.offsetAccountId);
  return changeTreatment(periodId, "BANK", lineId, {
    version: draft.version,
    treatment: offset === null ? null : "RECORD_IN_BOOKS",
    offsetAccountId: draft.offsetAccountId
  }, true, actorId, signal);
}

export async function adjustmentQueue(
  periodId: number,
  sideValueInput: string,
  lineId: number,
  draft: AdjustmentQueueDraft,
  actorId: number,
  signal?: AbortSignal
) {
  const side = sideValue(sideValueInput);
  const requestId = commandId("ADJUSTMENT_QUEUE", periodId, side, lineId, draft.version, draft.queued);
  return withCommandLease({ periodId, requestId, action: "ADJUSTMENT_QUEUE", payload: draft }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, draft.version);
    if (draft.queued === null || draft.queued === undefined) throw fieldError("queued", "Choose whether to queue the adjustment.");
    if (typeof draft.queued !== "boolean") throw fieldError("queued", "Choose whether to queue the adjustment.");
    const row = await findLine(period, side, lineId, signal);
    const ledger = side === "LEDGER";
    const before = queued(row);
    const after = draft.queued;
    if (locked(row) || row.match_id != null || !standaloneAdjustment(row, ledger)) {
      throw new BankReconciliationRequestError(409, "Only standalone, unposted adjustments can change the queue.");
    }
    if (after && !classified(row, period, ledger)) {
      throw fieldError("offsetAccountId", "Save a valid treatment and offset account before queuing.");
    }
    if (before !== after) {
      const updated = await directusUpdate(
        tableFor(side),
        { id: { _eq: lineId }, period_id: { _eq: periodId } },
        { queued_for_posting: after },
        { signal }
      );
      if (updated.length === 0) throw new BankReconciliationRequestError(409, "The line changed. Reload the transactions.");
      let nextVersion: number | null = null;
      try {
        nextVersion = await touch(period, actorId, signal);
        await audit(period, actorId, after ? "ADJUSTMENT_QUEUED" : "ADJUSTMENT_UNQUEUED", {
          sourceType: `${side}_LINE`, sourceId: lineId, queued: before
        }, {
          sourceType: `${side}_LINE`, sourceId: lineId, reference: text(row.reference), queued: after
        }, signal);
      } catch (error) {
        await directusUpdate(
          tableFor(side),
          { id: { _eq: lineId }, period_id: { _eq: periodId } },
          { queued_for_posting: before },
          { signal }
        ).catch(() => undefined);
        if (nextVersion !== null) await restoreVersion(period, nextVersion, signal);
        throw error;
      }
    }
    return { period: await getPeriod(periodId, null, signal) };
  });
}
