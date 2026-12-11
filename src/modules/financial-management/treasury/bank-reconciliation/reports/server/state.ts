import type { AccountReference } from "../../reference-types";
import type { ReconciliationSummary } from "../transaction-types";
import type { BankConfiguration, LedgerCheck, ReconciliationPeriod } from "../setup-types";

export type LineState = "UNMATCHED" | "CLASSIFIED" | "MATCHED" | "RECONCILED";

export interface PeriodRow {
  id?: unknown;
  bank_id?: unknown;
  company_id?: unknown;
  department_id?: unknown;
  currency?: unknown;
  period_end?: unknown;
  statement_opening?: unknown;
  statement_ending?: unknown;
  status?: unknown;
  version?: unknown;
  cash_coa_id?: unknown;
  ledger_before_adjustments?: unknown;
  ledger_as_of?: unknown;
  bank_config_version?: unknown;
  updated_at?: unknown;
  ledger_signature?: unknown;
  previous_period_id?: unknown;
  current_closure_id?: unknown;
  ledger_feed_opening?: unknown;
  ledger_feed_expected_lines?: unknown;
}

export interface PeriodLifecycle {
  previousPeriodId: number | null;
  successorId: number | null;
  currentOpenPeriodId: number | null;
  canReopen: boolean;
  canStartNext: boolean;
  historical: boolean;
  nextAllowedMonth?: string;
  closureId?: number;
  revision?: number;
  closedAt?: string;
  closedBy?: { id: number; name: string };
}

export function numberValue(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function positiveId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : String(value ?? "").trim() || fallback;
}

export function flag(value: unknown): boolean {
  return value === true || Number(value) === 1 || value === "1";
}

export function money(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toFixed(2) : null;
}

export function amount(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function dateOnly(value: unknown): string | null {
  const raw = text(value);
  return raw ? raw.slice(0, 10) : null;
}

export function timestamp(value: unknown): string | null {
  const raw = text(value);
  return raw ? raw.replace(" ", "T") : null;
}

export function accountReference(row: Record<string, unknown> | null | undefined): AccountReference | null {
  const id = positiveId(row?.coa_id);
  if (!id) return null;
  return {
    id,
    code: text(row?.gl_code),
    name: text(row?.account_title),
    status: text(row?.status).toLowerCase(),
    classification: text(row?.classification)
  };
}

export function suitableCashAccount(bank: BankConfiguration): boolean {
  return Boolean(
    bank.account
    && ["pending", "approved"].includes(bank.account.status.toLowerCase())
    && bank.account.classification === "BS / CURRENT ASSETS"
  );
}

function statementCheck(
  period: PeriodRow,
  bankLines: Array<{ amount?: unknown }>
): ReconciliationPeriod["statementCheck"] {
  const opening = period.statement_opening;
  const ending = period.statement_ending;
  if (opening === null || opening === undefined || ending === null || ending === undefined || bankLines.length === 0) {
    return {
      state: "NOT_AVAILABLE",
      message: "Enter the opening balance and statement lines to check the ending balance."
    };
  }
  const calculatedCents = Math.round(amount(opening) * 100)
    + bankLines.reduce((sum, row) => sum + Math.round(amount(row.amount) * 100), 0);
  const differenceCents = Math.round(amount(ending) * 100) - calculatedCents;
  const agrees = differenceCents === 0;
  return {
    state: agrees ? "AGREES" : "WARNING",
    message: agrees
      ? "Opening balance plus all statement lines agrees with the ending balance."
      : "A statement line may be missing. This warning does not block your work.",
    calculated: (calculatedCents / 100).toFixed(2),
    difference: (differenceCents / 100).toFixed(2)
  };
}

interface BuildPeriodInput {
  period: PeriodRow;
  bank: BankConfiguration;
  lifecycle: PeriodLifecycle;
  ledgerCheck: LedgerCheck;
  bankLines: Array<{ amount?: unknown }>;
}

export function getPeriodBlockers(period: PeriodRow, bank: BankConfiguration): string[] {
  const blockers: string[] = [];
  if (period.company_id === null || period.company_id === undefined) blockers.push("Select an entity.");
  if (!bank.companyId) blockers.push("Set this bank account's company in Bank Account Onboarding.");
  else if (Number(period.company_id) !== bank.companyId) blockers.push("The bank's company differs from this period. Review the setup.");
  if (!suitableCashAccount(bank)) blockers.push("Set a valid dedicated Cash in Bank GL account in Bank Account Onboarding.");
  if (!bank.isActive) blockers.push("The bank account is inactive.");
  if (text(bank.currency) !== text(period.currency)) blockers.push("The bank currency changed. Review the setup.");
  if (!dateOnly(period.period_end)) blockers.push("Set the period end date.");
  return blockers;
}

export function isPeriodFresh(period: PeriodRow, bank: BankConfiguration): boolean {
  const periodCash = period.cash_coa_id == null ? null : Number(period.cash_coa_id);
  const periodVersion = period.bank_config_version == null ? null : Number(period.bank_config_version);
  return getPeriodBlockers(period, bank).length === 0
    && periodCash === bank.glCoaId
    && periodVersion === bank.version;
}

export function buildPeriod(input: BuildPeriodInput): ReconciliationPeriod {
  const { period, bank, lifecycle, ledgerCheck, bankLines } = input;
  const periodEnd = dateOnly(period.period_end);
  const blockers = getPeriodBlockers(period, bank);
  const fresh = isPeriodFresh(period, bank);

  const result: ReconciliationPeriod = {
    id: Number(period.id),
    version: numberValue(period.version),
    bankId: Number(period.bank_id),
    companyId: positiveId(period.company_id),
    departmentId: positiveId(period.department_id),
    currency: text(period.currency),
    periodEnd,
    statementOpening: money(period.statement_opening),
    statementEnding: money(period.statement_ending),
    status: text(period.status) === "CLOSED" ? "CLOSED" : "OPEN",
    bank,
    ledgerBlockers: blockers,
    ledgerBalance: fresh ? money(period.ledger_before_adjustments) : null,
    ledgerAsOf: fresh ? timestamp(period.ledger_as_of) : null,
    updatedAt: timestamp(period.updated_at) || "",
    ledgerCheck,
    lifecycle,
    statementCheck: statementCheck(period, bankLines),
    ledgerSignature: fresh ? (period.ledger_signature == null ? null : String(period.ledger_signature)) : null
  };

  if (period.statement_ending === null || period.statement_ending === undefined) {
    result.setupWarning = "Enter the statement ending balance.";
  }
  return result;
}

export function ledgerCheckNotAvailable(message = "Ledger feed not loaded. Refresh ledger after completing setup, or use the Ledger Excel template."): LedgerCheck {
  return { state: "NOT_AVAILABLE", message };
}

const MEMO_INCOME_TYPES = new Set(["SALES", "REVENUE/SALES", "OTHER INCOME"]);
const MEMO_EXPENSE_TYPES = new Set([
  "COST OF SALES", "COST OF SERVICE", "GENERAL AND ADMINISTRATIVE EXPENSES", "FINANCE COST"
]);

export function cashAccount(period: ReconciliationPeriod): number | null {
  return period.bank.glCoaId;
}

export function offsetAccountReference(row: Record<string, unknown>): AccountReference | null {
  const id = positiveId(row.offset_id);
  if (!id) return null;
  return {
    id,
    code: text(row.offset_code),
    name: text(row.offset_name),
    status: text(row.offset_status),
    classification: text(row.offset_classification)
  };
}

export function usableAccount(row: Record<string, unknown>, period: ReconciliationPeriod): boolean {
  const id = positiveId(row.offset_id);
  return id !== null
    && id !== cashAccount(period)
    && ["pending", "approved"].includes(text(row.offset_status).toLowerCase());
}

export function memoOffsetSide(signed: number): "DEBIT" | "CREDIT" {
  return signed < 0 ? "DEBIT" : "CREDIT";
}

export function memoOffsetMatches(row: Record<string, unknown>, signed: number): boolean {
  return memoOffsetSide(signed) === text(row.offset_normal_balance).toUpperCase();
}

export function bankMemoOffsetMatches(row: Record<string, unknown>, signed: number): boolean {
  const credit = signed >= 0;
  const statement = text(row.offset_statement).toUpperCase();
  const type = text(row.offset_account_type).toUpperCase();
  if (statement === "IS") {
    const allowed = credit ? MEMO_INCOME_TYPES : MEMO_EXPENSE_TYPES;
    return allowed.has(type) && memoOffsetMatches(row, signed);
  }
  if (statement !== "BS" || text(row.offset_normal_balance).toUpperCase() !== "DEBIT") return false;
  const asset = type === "CURRENT ASSETS" || (credit && type === "NON-CURRENT ASSETS");
  const title = text(row.offset_name).toUpperCase();
  const receivable = credit ? "NOTES RECEIVABLE" : "ACCOUNTS RECEIVABLE";
  return asset && (title === receivable || title.startsWith(`${receivable} `) || title.startsWith(`${receivable}-`));
}

export function bankMemoOffsetPrompt(signed: number): string {
  return signed < 0
    ? "Choose an eligible expense or Accounts Receivable offset account in Reconcile."
    : "Choose an eligible revenue, income, or Notes Receivable offset account in Reconcile.";
}

export function usableMemoAccount(
  row: Record<string, unknown>,
  period: ReconciliationPeriod,
  signed: number,
  ledger: boolean
): boolean {
  return usableAccount(row, period) && (ledger ? memoOffsetMatches(row, signed) : bankMemoOffsetMatches(row, signed));
}

export function ledgerBookError(row: Record<string, unknown>): boolean {
  return text(row.ledger_treatment) === "BOOK_ERROR";
}

export function staging(row: Record<string, unknown>, ledger: boolean): boolean {
  return ["MANUAL", "IMPORT"].includes(text(ledger ? row.origin : row.source))
    && (!ledger || (
      flag(row.is_current)
      && row.source_key == null
      && row.carried_from_period_id == null
      && row.carried_from_line_id == null
    ));
}

export function timingItem(treatment: unknown): boolean {
  return treatment === "DEPOSIT_IN_TRANSIT" || treatment === "OUTSTANDING_CHECK";
}

export function timingTreatment(signed: number): string {
  return signed > 0 ? "DEPOSIT_IN_TRANSIT" : "OUTSTANDING_CHECK";
}

export function ledgerTreatment(row: Record<string, unknown>): string | null {
  if (!("queued_for_posting" in row) && row.ledger_treatment == null) {
    return timingTreatment(amount(row.amount));
  }
  return text(row.ledger_treatment) || null;
}

export function locked(row: Record<string, unknown>): boolean {
  return flag(row.workbench_posted) || flag(row.workbench_reserved);
}

export function queued(row: Record<string, unknown>): boolean {
  return flag(row.queued_for_posting);
}

export function standaloneAdjustment(row: Record<string, unknown>, ledger: boolean): boolean {
  return ledger ? ledgerBookError(row) : text(row.treatment) === "RECORD_IN_BOOKS";
}

export function classified(row: Record<string, unknown>, period: ReconciliationPeriod, ledger: boolean): boolean {
  if (standaloneAdjustment(row, ledger)) return usableMemoAccount(row, period, amount(row.amount), ledger);
  return ledger
    ? timingTreatment(amount(row.amount)) === ledgerTreatment(row)
    : text(row.treatment) === "BANK_ERROR";
}

export function lineState(row: Record<string, unknown>, period: ReconciliationPeriod, ledger: boolean): LineState {
  if (text(period.status) === "CLOSED" || flag(row.workbench_posted)) return "RECONCILED";
  if (row.match_id != null || queued(row) || flag(row.workbench_reserved)) return "MATCHED";
  return classified(row, period, ledger) ? "CLASSIFIED" : "UNMATCHED";
}

export function matchable(row: Record<string, unknown>): boolean {
  return row.match_id == null && !locked(row) && !queued(row) && !ledgerBookError(row);
}

export function stateCounts(lines: Array<{ lineState: LineState }>): Record<LineState, number> {
  const counts: Record<LineState, number> = { UNMATCHED: 0, CLASSIFIED: 0, MATCHED: 0, RECONCILED: 0 };
  for (const line of lines) counts[line.lineState] += 1;
  return counts;
}

function cents(value: unknown): number {
  return Math.round(amount(value) * 100);
}

function centsMoney(value: number): string {
  return (value / 100).toFixed(2);
}

export function reconciliationSummary(
  period: ReconciliationPeriod,
  bankRows: Array<Record<string, unknown>>,
  ledgerRows: Array<Record<string, unknown>>
): ReconciliationSummary {
  let dit = 0;
  let oc = 0;
  let bankErrors = 0;
  let creditMemos = 0;
  let debitMemos = 0;
  let bookErrors = 0;
  let requirements = 0;
  let missing = 0;
  let unposted = 0;
  let matched = 0;
  let unmatched = 0;
  let unqueued = 0;
  const groups = new Map<number, Record<string, unknown>>();

  for (const row of ledgerRows) {
    if (row.match_id != null) {
      matched += 1;
      groups.set(Number(row.match_id), row);
      continue;
    }
    const value = cents(row.amount);
    if (lineState(row, period, true) === "UNMATCHED") {
      unmatched += 1;
      if (ledgerBookError(row)) missing += 1;
    } else if (ledgerBookError(row)) {
      bookErrors += value;
      requirements += 1;
      if (!flag(row.workbench_posted)) {
        unposted += 1;
        if (!usableMemoAccount(row, period, value / 100, true)) missing += 1;
        if (!queued(row)) unqueued += 1;
      }
    } else if (ledgerTreatment(row) === "DEPOSIT_IN_TRANSIT") {
      dit += value;
    } else if (ledgerTreatment(row) === "OUTSTANDING_CHECK") {
      oc += value;
    }
  }

  for (const row of bankRows) {
    if (row.match_id != null) {
      matched += 1;
      groups.set(Number(row.match_id), row);
      continue;
    }
    const value = cents(row.amount);
    if (lineState(row, period, false) === "UNMATCHED") {
      unmatched += 1;
      if (standaloneAdjustment(row, false)) missing += 1;
    } else if (text(row.treatment) === "BANK_ERROR") {
      bankErrors -= value;
    } else if (standaloneAdjustment(row, false)) {
      if (value > 0) creditMemos += value;
      else debitMemos += value;
      requirements += 1;
      if (!flag(row.workbench_posted)) {
        unposted += 1;
        if (!usableMemoAccount(row, period, value / 100, false)) missing += 1;
        if (!queued(row)) unqueued += 1;
      }
    }
  }

  for (const row of groups.values()) {
    const value = cents(row.match_difference);
    if (text(row.match_kind) === "BANK_ERROR") {
      bankErrors -= value;
    } else if (text(row.match_kind) === "BOOK_ERROR" && value !== 0) {
      bookErrors += value;
      requirements += 1;
      if (!flag(row.workbench_posted)) {
        unposted += 1;
        if (!usableAccount(row, period)) missing += 1;
      }
    }
  }

  const adjustedBank = period.statementEnding == null
    ? null
    : cents(period.statementEnding) + dit + oc + bankErrors;
  const adjustedBook = period.ledgerBalance == null
    ? null
    : cents(period.ledgerBalance) + creditMemos + debitMemos + bookErrors;
  const difference = adjustedBank === null || adjustedBook === null ? null : adjustedBank - adjustedBook;
  const status: ReconciliationSummary["status"] = difference === null
    ? null
    : difference !== 0 || unmatched > 0
      ? "UNRECONCILED"
      : missing > 0
        ? "BALANCED_NEEDS_ACCOUNT"
        : "RECONCILED";
  const statusLabel = status === null
    ? "Complete setup"
    : status === "UNRECONCILED"
      ? (unmatched > 0 ? `Unreconciled · review ${unmatched} unmatched` : "Unreconciled")
      : status === "BALANCED_NEEDS_ACCOUNT"
        ? `Balances · ${missing} to resolve`
        : "Reconciled";

  return {
    adjustedBankBalance: adjustedBank === null ? null : centsMoney(adjustedBank),
    adjustedBookBalance: adjustedBook === null ? null : centsMoney(adjustedBook),
    difference: difference === null ? null : centsMoney(difference),
    status,
    statusLabel,
    needsAccountCount: missing,
    unpostedCount: unposted,
    adjustmentCount: requirements,
    matchedLines: matched,
    totalLines: bankRows.length + ledgerRows.length,
    unmatchedCount: unmatched,
    unqueuedAdjustmentCount: unqueued,
    ditTotal: centsMoney(dit),
    outstandingCheckTotal: centsMoney(oc),
    bankErrorCorrection: centsMoney(bankErrors),
    creditMemoTotal: centsMoney(creditMemos),
    debitMemoTotal: centsMoney(debitMemos),
    bookErrorCorrection: centsMoney(bookErrors)
  };
}
