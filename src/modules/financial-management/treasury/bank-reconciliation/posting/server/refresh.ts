import { createHash } from "node:crypto";
import type { BankConfiguration, ReconciliationPeriod } from "../setup-types";
import { withCommandLease } from "./commands";
import { getBankConfiguration } from "./configuration";
import { BankReconciliationDirectusError, directusCreate, directusDelete, directusItem, directusItems, directusUpdate } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import {
  dateOnly,
  flag,
  getPeriodBlockers,
  ledgerBookError,
  money,
  numberValue,
  positiveId,
  text,
  timingTreatment
} from "./state";
import { manilaNow } from "../../server/time";

type RawRow = Record<string, unknown>;

export interface LedgerFeed {
  start?: unknown;
  end?: unknown;
  coaId?: unknown;
  rows?: unknown;
}

interface FeedRow {
  source_key: string;
  source_type: string;
  source_id: string;
  source_line_id: string | null;
  source_leg: string;
  transaction_date: string;
  reference: string;
  description: string;
  coa_id: number;
  debit: string;
  credit: string;
  adjusting_entry_id: number | null;
  journal_no: string | null;
  journal_module: string | null;
  journal_event: string | null;
  journal_reference: string | null;
  reverses_je_no: string | null;
  cents: number;
  voidReview: number;
  origin: string;
}

interface Snapshot {
  opening: number;
  closing: number;
  all: FeedRow[];
  current: FeedRow[];
}

interface Copies {
  existing: Map<string, RawRow>;
  attach: Map<string, RawRow>;
  rows: RawRow[];
  deactivateIds: number[];
  carriedUpdates: Array<{ id: number; amountCents: number }>;
}

// DEPLOY ORDER (live): apply migration
// V20261212_01__bank_reconciliation_ledger_journal_reference + expose the
// journal_reference field in Directus BEFORE deploying code that selects or
// writes it. Directus rejects item queries naming an unexposed field (403),
// so reads retry once without it (see reconcileCopies); refresh writes fail
// closed (with restore) until the field exists.
const LEDGER_FIELDS = [
  "id", "period_id", "source_key", "source_type", "source_id", "source_line_id", "source_leg",
  "transaction_date", "reference", "description", "amount", "source_fingerprint", "is_current",
  "carried_from_period_id", "origin", "normalized_reference", "import_batch_id", "excel_row",
  "created_by", "created_at", "deleted_by", "deleted_at", "carried_from_line_id", "ledger_treatment",
  "offset_account_id", "source_journal_no", "journal_reference", "source_void_review", "queued_for_posting"
].join(",");
const LEDGER_FIELDS_WITHOUT_JOURNAL_REFERENCE = LEDGER_FIELDS
  .split(",")
  .filter(field => field !== "journal_reference")
  .join(",");

const PERIOD_FIELDS = [
  "id", "version", "ledger_before_adjustments", "ledger_feed_opening", "ledger_feed_expected_lines",
  "ledger_signature", "cash_coa_id", "bank_config_version", "ledger_as_of", "updated_by", "updated_at"
].join(",");

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function referenceKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

function manilaDate(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw.slice(0, 10);
  return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function cents(value: unknown): number {
  return Math.round(numberValue(value) * 100);
}

function centsMoney(value: number): string {
  return (value / 100).toFixed(2);
}

function normalizeRow(row: RawRow): FeedRow {
  const debit = cents(row.debit);
  const credit = cents(row.credit);
  return {
    source_key: String(row.source_key ?? ""),
    source_type: String(row.source_type ?? ""),
    source_id: String(row.source_id ?? ""),
    source_line_id: row.source_line_id == null ? null : String(row.source_line_id),
    source_leg: String(row.source_leg ?? ""),
    transaction_date: manilaDate(row.transaction_date),
    reference: String(row.reference ?? ""),
    description: String(row.description ?? ""),
    coa_id: Number(row.coa_id),
    debit: centsMoney(debit),
    credit: centsMoney(credit),
    adjusting_entry_id: row.adjusting_entry_id == null ? null : Number(row.adjusting_entry_id),
    journal_no: row.journal_no == null ? null : String(row.journal_no),
    journal_module: row.journal_module == null ? null : String(row.journal_module),
    journal_event: row.journal_event == null ? null : String(row.journal_event),
    journal_reference: row.journal_reference == null ? null : String(row.journal_reference),
    reverses_je_no: row.reverses_je_no == null ? null : String(row.reverses_je_no),
    cents: debit - credit,
    voidReview: 0,
    origin: "GL"
  };
}

function signature(rows: FeedRow[]): string {
  const canonical = rows.map(row => {
    const value = {
      adjusting_entry_id: row.adjusting_entry_id,
      coa_id: row.coa_id,
      credit: row.credit,
      debit: row.debit,
      description: row.description,
      journal_event: row.journal_event,
      journal_module: row.journal_module,
      journal_no: row.journal_no,
      journal_reference: row.journal_reference,
      reference: row.reference,
      reverses_je_no: row.reverses_je_no,
      source_id: row.source_id,
      source_key: row.source_key,
      source_leg: row.source_leg,
      source_line_id: row.source_line_id,
      source_type: row.source_type,
      transaction_date: row.transaction_date
    };
    return Object.fromEntries(
      Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    );
  });
  return sha256(JSON.stringify(canonical));
}

function fingerprint(row: FeedRow): string {
  return sha256(`${row.source_key}|${row.transaction_date}|${row.reference}|${row.description}|${row.debit}|${row.credit}`);
}

function depositEvent(row: FeedRow, event: string): boolean {
  return row.journal_module === "deposit"
    && row.journal_event === event
    && Boolean(text(row.journal_reference));
}

function currentLines(all: FeedRow[], start: string): FeedRow[] {
  const journals = new Map<string, FeedRow[]>();
  for (const row of all) {
    if (row.source_type !== "BANK_JOURNAL") continue;
    const number = text(row.journal_no);
    if (!number) continue;
    if (!journals.has(number)) journals.set(number, []);
    journals.get(number)?.push(row);
  }
  const depositOriginals = new Map<string, string[]>();
  for (const [number, lines] of journals) {
    const header = lines[0];
    if (depositEvent(header, "E07")) {
      const reference = text(header.journal_reference);
      if (!depositOriginals.has(reference)) depositOriginals.set(reference, []);
      depositOriginals.get(reference)?.push(number);
    }
  }
  const reversals = new Map<string, string[]>();
  for (const [number, lines] of journals) {
    const header = lines[0];
    let original = text(header.reverses_je_no);
    if (!original && depositEvent(header, "E08")) {
      const candidates = depositOriginals.get(text(header.journal_reference)) ?? [];
      if (candidates.length === 1) original = candidates[0];
    }
    if (original && original !== number && journals.has(original)) {
      if (!reversals.has(original)) reversals.set(original, []);
      reversals.get(original)?.push(number);
    }
  }
  const reversalNumbers = new Set<string>();
  for (const values of reversals.values()) {
    for (const value of values) reversalNumbers.add(value);
  }
  const omitted = new Set<string>();
  const review = new Set<string>();
  for (const [original, candidates] of reversals) {
    if (candidates.length !== 1) continue;
    const reversal = candidates[0];
    if (reversals.has(reversal) || reversalNumbers.has(original)) continue;
    const originalLines = journals.get(original) ?? [];
    const reversalLines = journals.get(reversal) ?? [];
    const effect = originalLines.reduce((sum, row) => sum + row.cents, 0);
    if (effect === 0 || effect + reversalLines.reduce((sum, row) => sum + row.cents, 0) !== 0) continue;
    const originalInWindow = originalLines[0].transaction_date >= start;
    const reversalInWindow = reversalLines[0].transaction_date >= start;
    if (originalInWindow && reversalInWindow) {
      omitted.add(original);
      omitted.add(reversal);
    } else if (originalInWindow !== reversalInWindow) {
      review.add(originalInWindow ? original : reversal);
    }
  }
  return all
    .filter(row => row.transaction_date >= start && row.cents !== 0)
    .filter(row => {
      const journal = row.source_type === "BANK_JOURNAL" ? text(row.journal_no) : "";
      return !journal || !omitted.has(journal);
    })
    .map(row => {
      const journal = row.source_type === "BANK_JOURNAL" ? text(row.journal_no) : "";
      return { ...row, voidReview: journal && review.has(journal) ? 1 : 0 };
    });
}

function buildSnapshot(rows: FeedRow[], start: string): Snapshot {
  const keys = new Set<string>();
  for (const row of rows) {
    if (!row.transaction_date) {
      throw new BankReconciliationRequestError(400, "A posted cash line is missing its accounting date. Review the GL before refreshing.", { ledger: "A posted cash line is missing its accounting date. Review the GL before refreshing." });
    }
    if (keys.has(row.source_key)) {
      throw new BankReconciliationRequestError(400, "A GL source appears more than once. Review the ledger source before refreshing.", { ledger: "A GL source appears more than once. Review the ledger source before refreshing." });
    }
    keys.add(row.source_key);
  }
  const opening = rows.filter(row => row.transaction_date < start).reduce((sum, row) => sum + row.cents, 0);
  const closing = rows.reduce((sum, row) => sum + row.cents, 0);
  return { opening, closing, all: rows, current: currentLines(rows, start) };
}

function sourceKey(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function copyKey(row: RawRow, amount: number): string | null {
  const reference = referenceKey(text(row.reference));
  return reference ? `${dateOnly(row.transaction_date)}|${reference}|${money(amount / 100)}` : null;
}

function sourceCopyKey(row: FeedRow): string | null {
  const reference = referenceKey(row.reference);
  return reference ? `${row.transaction_date}|${reference}|${money(row.cents / 100)}` : null;
}

function sameCashMovement(existing: RawRow, source: FeedRow): boolean {
  return dateOnly(existing.transaction_date) === source.transaction_date
    && cents(existing.amount) === source.cents;
}

function movementKey(date: string, reference: string, centsValue: number): string | null {
  const key = referenceKey(reference);
  return key ? `${date}|${key}|${money(centsValue / 100)}` : null;
}

function relationIdValue(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const row = value as RawRow;
    return row.id ?? row.bank_id ?? row.disbursement_id ?? value;
  }
  return value;
}

function shiftDay(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

interface GlIndex {
  movements: Set<string>;
  depositJournals: Set<string>;
  clearedChecks: Set<string>;
  receivedCleared: Set<string>;
  receivedClearedByRef: Map<string, number[]>;
}

function glIndex(rows: FeedRow[]): GlIndex {
  const movements = new Set<string>();
  const depositJournals = new Set<string>();
  const clearedChecks = new Set<string>();
  const receivedCleared = new Set<string>();
  const receivedClearedByRef = new Map<string, number[]>();
  for (const row of rows) {
    for (const reference of [row.reference, row.journal_reference ?? ""]) {
      const key = movementKey(row.transaction_date, reference, row.cents);
      if (key) movements.add(key);
    }
    if (depositEvent(row, "E07")) {
      const reference = referenceKey(text(row.journal_reference));
      if (reference) depositJournals.add(reference);
    }
    if (row.journal_module === "checks" && row.journal_event === "E10") {
      for (const reference of [row.journal_reference ?? "", row.reference]) {
        const key = referenceKey(reference);
        if (key) clearedChecks.add(`${key}|${row.cents}`);
      }
    }
    if (row.journal_module === "checks" && row.journal_event === "E13" && row.cents > 0) {
      const keys = new Set(
        [row.journal_reference ?? "", row.reference].map(reference => referenceKey(reference)).filter(Boolean)
      );
      for (const key of keys) {
        receivedCleared.add(`${key}|${row.cents}`);
        if (!receivedClearedByRef.has(key)) receivedClearedByRef.set(key, []);
        receivedClearedByRef.get(key)?.push(row.cents);
      }
    }
  }
  return { movements, depositJournals, clearedChecks, receivedCleared, receivedClearedByRef };
}

async function fetchRowsByIds(collection: string, ids: number[], fields: string, signal?: AbortSignal): Promise<RawRow[]> {
  const rows: RawRow[] = [];
  for (let offset = 0; offset < ids.length; offset += 500) {
    rows.push(...await directusItems<RawRow>(collection, {
      "filter[id][_in]": ids.slice(offset, offset + 500).join(","),
      fields,
      limit: "-1"
    }, { signal }));
  }
  return rows;
}

interface DepositDetailInfo {
  amountCents: number | null;
  isCheck: boolean;
  bounced: boolean;
  checkNo: string;
}

async function fetchDepositDetails(slipIds: number[], signal?: AbortSignal): Promise<Map<number, DepositDetailInfo[]>> {
  const bySlip = new Map<number, DepositDetailInfo[]>();
  for (let offset = 0; offset < slipIds.length; offset += 500) {
    const chunk = slipIds.slice(offset, offset + 500);
    const details = await directusItems<RawRow>("bank_deposit_details", {
      "filter[bank_deposit_id][_in]": chunk.join(","),
      fields: "bank_deposit_id,amount,payment_method,check_no,deposit_status",
      limit: "-1"
    }, { signal });
    for (const detail of details) {
      const slipId = positiveId(detail.bank_deposit_id);
      if (!slipId) continue;
      const checkNo = text(detail.check_no);
      const method = numberValue(detail.payment_method);
      const status = text(detail.deposit_status).toUpperCase();
      if (!bySlip.has(slipId)) bySlip.set(slipId, []);
      bySlip.get(slipId)?.push({
        amountCents: detail.amount == null ? null : Math.abs(cents(detail.amount)),
        isCheck: method === 4 || (method !== 1 && checkNo !== ""),
        bounced: status === "BOUNCED" || status === "BOUNCED CHECK" || status === "RETURNED",
        checkNo
      });
    }
  }
  return bySlip;
}

function depositStatusEligible(status: string): boolean {
  return status !== "" && status !== "PREPARED" && status !== "CANCELLED" && status !== "BOUNCED";
}

interface DepositRemainders {
  cashCents: number;
  checksCents: number;
  date: string;
  depositNo: string;
  depositReference: string;
}

function cloneReceivedCleared(index: GlIndex): Map<string, number[]> {
  return new Map([...index.receivedClearedByRef].map(([key, values]) => [key, [...values]]));
}

function depositRemainders(
  slip: RawRow,
  details: DepositDetailInfo[],
  index: GlIndex,
  clearedRemaining: Map<string, number[]> = cloneReceivedCleared(index)
): DepositRemainders | null {
  const status = text(slip.status).toUpperCase();
  if (!depositStatusEligible(status)) return null;
  const date = manilaDate(slip.deposit_date);
  if (!date) return null;
  const depositNo = text(slip.deposit_no);
  const depositReference = text(slip.deposit_reference_no);
  const references = [depositNo, depositReference].filter(Boolean);
  const cashHeader = cents(slip.total_cash);
  const checksHeader = cents(slip.total_checks);
  const grandHeader = cashHeader + checksHeader;
  const nonBounced = details.filter(detail => !detail.bounced);
  const usable = details.length > 0 && nonBounced.every(detail => detail.amountCents !== null);
  const detailSum = (check: boolean) => nonBounced
    .filter(detail => detail.isCheck === check)
    .reduce((sum, detail) => sum + (detail.amountCents ?? 0), 0);
  let cashBase: number;
  let checksBase: number;
  if (status === "PARTIALLY_BOUNCED") {
    if (!usable) return null;
    cashBase = detailSum(false);
    checksBase = detailSum(true);
  } else if (usable) {
    cashBase = cashHeader;
    checksBase = details.some(detail => detail.isCheck) ? detailSum(true) : checksHeader;
  } else {
    cashBase = cashHeader;
    checksBase = checksHeader;
  }
  if (usable) {
    for (const detail of nonBounced.filter(detail => detail.isCheck)) {
      const key = referenceKey(detail.checkNo);
      if (!key || detail.amountCents === null) continue;
      const remaining = clearedRemaining.get(key);
      const at = remaining?.indexOf(detail.amountCents) ?? -1;
      if (remaining && at >= 0) {
        remaining.splice(at, 1);
        checksBase -= detail.amountCents;
      }
    }
  } else if (checksBase > 0) {
    const refs = new Set(details.map(detail => referenceKey(detail.checkNo)).filter(Boolean));
    for (const ref of refs) {
      const remaining = clearedRemaining.get(ref);
      if (!remaining) continue;
      for (const clearedCents of remaining) checksBase -= clearedCents;
      remaining.length = 0;
    }
  }
  checksBase = Math.max(0, checksBase);
  const wholePosted = grandHeader > 0 && references.some(reference => {
    const key = movementKey(date, reference, grandHeader);
    return key !== null && index.movements.has(key);
  });
  if (wholePosted) return { cashCents: 0, checksCents: 0, date, depositNo, depositReference };
  const hasE07 = references.some(reference => index.depositJournals.has(referenceKey(reference)));
  let cashCents = hasE07 ? 0 : cashBase;
  if (cashCents > 0 && references.some(reference => {
    const key = movementKey(date, reference, cashCents);
    return key !== null && index.movements.has(key);
  })) cashCents = 0;
  return { cashCents, checksCents: checksBase, date, depositNo, depositReference };
}

function releasedCheckCents(payment: RawRow, eligible: boolean, index: GlIndex): number {
  if (!eligible) return 0;
  const checkNo = text(payment.check_no);
  if (!checkNo) return 0;
  const amountCents = cents(payment.amount);
  if (amountCents <= 0) return 0;
  if (index.clearedChecks.has(`${referenceKey(checkNo)}|${-amountCents}`)) return 0;
  const releasedDate = manilaDate(payment.released_date);
  if (releasedDate) {
    const key = movementKey(releasedDate, checkNo, -amountCents);
    if (key && index.movements.has(key)) return 0;
  }
  const paymentDate = manilaDate(payment.date);
  if (paymentDate) {
    const key = movementKey(paymentDate, checkNo, -amountCents);
    if (key && index.movements.has(key)) return 0;
  }
  return amountCents;
}

async function eligibleDisbursementIds(disbursementIds: number[], signal?: AbortSignal): Promise<Set<number>> {
  const eligible = new Set<number>();
  const headers = await fetchRowsByIds("disbursement", disbursementIds, "id,status", signal);
  for (const header of headers) {
    const id = positiveId(header.id);
    const status = text(header.status).toUpperCase();
    if (id && (status === "RELEASED" || status === "PARTIALLY RELEASED" || status === "POSTED")) {
      eligible.add(id);
    }
  }
  return eligible;
}

async function preparedDepositRefs(
  period: ReconciliationPeriod,
  end: string,
  signal?: AbortSignal
): Promise<Set<string>> {
  const slips = await directusItems<RawRow>("bank_deposit", {
    fields: "id,status,deposit_date,deposit_no,deposit_reference_no",
    "filter[target_bank_id][_eq]": String(period.bankId),
    "filter[deposit_date][_lte]": end,
    limit: "-1"
  }, { signal });
  const refs = new Set<string>();
  for (const slip of slips) {
    if (text(slip.status).toUpperCase() !== "PREPARED") continue;
    const date = manilaDate(slip.deposit_date);
    if (!date || date > end) continue;
    for (const reference of [text(slip.deposit_no), text(slip.deposit_reference_no)]) {
      const key = referenceKey(reference);
      if (key) refs.add(key);
    }
  }
  return refs;
}

function excludePreparedDepositRows(rows: FeedRow[], preparedRefs: Set<string>): FeedRow[] {
  if (preparedRefs.size === 0) return rows;
  const excludedJournals = new Set<string>();
  for (const row of rows) {
    if (depositEvent(row, "E07") && preparedRefs.has(referenceKey(text(row.journal_reference)))) {
      const journal = text(row.journal_no);
      if (journal) excludedJournals.add(journal);
    }
  }
  return rows.filter(row => {
    const reference = referenceKey(text(row.journal_reference));
    const event = text(row.journal_event);
    if (event === "E07" && row.journal_module === "deposit" && reference && preparedRefs.has(reference)) return false;
    // Cancel/reversal postings for an excluded prepared deposit must not resurrect
    // the amount once its E07 original is omitted from the snapshot.
    if ((event === "E08" || event === "E14")
      && ((reference && preparedRefs.has(reference)) || excludedJournals.has(text(row.reverses_je_no)))) return false;
    return true;
  });
}

async function carriedSourceKeys(periodId: number, signal?: AbortSignal): Promise<Set<string>> {
  const rows = await directusItems<RawRow>("bank_reconciliation_ledger_lines", {
    "filter[period_id][_eq]": String(periodId),
    fields: "source_key,carried_from_period_id,is_current,deleted_at",
    limit: "-1"
  }, { signal });
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.carried_from_period_id == null || !flag(row.is_current) || row.deleted_at != null) continue;
    const key = sourceKey(row.source_key);
    if (key) keys.add(key);
  }
  return keys;
}

async function lifecycleFeedRows(
  period: ReconciliationPeriod,
  bank: BankConfiguration,
  start: string,
  end: string,
  glRows: FeedRow[],
  carriedKeys: Set<string>,
  signal?: AbortSignal
): Promise<FeedRow[]> {
  const index = glIndex(glRows);
  const rows: FeedRow[] = [];

  const slips = await directusItems<RawRow>("bank_deposit", {
    fields: "id,deposit_no,deposit_date,target_bank_id,total_cash,total_checks,status,deposit_reference_no",
    "filter[target_bank_id][_eq]": String(period.bankId),
    "filter[deposit_date][_lte]": end,
    limit: "-1"
  }, { signal });
  // Prior-period candidates (deposit_date before the window start) stay eligible
  // while their remainder is still open at periodEnd; they merge into the snapshot
  // below start so buildSnapshot counts them in the opening balance exactly once.
  slips.sort((left, right) => {
    const leftDate = manilaDate(left.deposit_date);
    const rightDate = manilaDate(right.deposit_date);
    if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
    return (positiveId(left.id) ?? 0) - (positiveId(right.id) ?? 0);
  });
  const candidateSlipIds = slips
    .filter(slip => depositStatusEligible(text(slip.status).toUpperCase()))
    .map(slip => positiveId(slip.id))
    .filter((value): value is number => value !== null);
  const detailsBySlip = await fetchDepositDetails(candidateSlipIds, signal);
  const clearedRemaining = cloneReceivedCleared(index);
  for (const slip of slips) {
    const slipId = positiveId(slip.id);
    if (!slipId) continue;
    const remainders = depositRemainders(slip, detailsBySlip.get(slipId) ?? [], index, clearedRemaining);
    if (!remainders || remainders.date > end) continue;
    const depositRow = (sourceKeyValue: string, amountCents: number, reference: string, description: string): FeedRow => ({
      source_key: sourceKeyValue,
      source_type: "BANK_DEPOSIT",
      source_id: String(slipId),
      source_line_id: null,
      source_leg: "",
      transaction_date: remainders.date,
      reference,
      description,
      coa_id: Number(bank.glCoaId),
      debit: centsMoney(amountCents),
      credit: "0.00",
      adjusting_entry_id: null,
      journal_no: null,
      journal_module: null,
      journal_event: null,
      journal_reference: null,
      reverses_je_no: null,
      cents: amountCents,
      voidReview: 0,
      origin: "LIFECYCLE"
    });
    // Carried keys take precedence only inside the window (prevents double
    // materialization); prior-period carried candidates (date < start) flow in
    // so the opening balance includes them exactly once.
    const carriedInWindow = remainders.date >= start;
    if (remainders.cashCents > 0) {
      const reference = remainders.depositReference || remainders.depositNo;
      if (!reference) continue;
      if (!(carriedInWindow && carriedKeys.has(`DEPOSIT:${slipId}`))) rows.push(depositRow(
        `DEPOSIT:${slipId}`,
        remainders.cashCents,
        reference,
        remainders.depositNo ? `Bank deposit ${remainders.depositNo}` : "Bank deposit"
      ));
    }
    if (remainders.checksCents > 0) {
      const reference = remainders.depositNo || remainders.depositReference;
      if (!reference) continue;
      if (!(carriedInWindow && carriedKeys.has(`DEPOSIT:${slipId}:CHK`))) rows.push(depositRow(
        `DEPOSIT:${slipId}:CHK`,
        remainders.checksCents,
        reference,
        remainders.depositNo ? `Bank deposit ${remainders.depositNo} checks` : "Bank deposit checks"
      ));
    }
  }

  const payments = await directusItems<RawRow>("disbursement_payments", {
    fields: "id,disbursement_id,bank_id,check_no,date,amount,remarks,released_date",
    "filter[bank_id][_eq]": String(period.bankId),
    "filter[released_date][_lte]": `${shiftDay(end, 2)}T23:59:59`,
    limit: "-1"
  }, { signal });
  const disbursementIds = [...new Set(
    payments.map(payment => positiveId(relationIdValue(payment.disbursement_id))).filter((value): value is number => value !== null)
  )];
  const eligibleDisbursements = await eligibleDisbursementIds(disbursementIds, signal);
  for (const payment of payments) {
    const paymentId = positiveId(payment.id);
    const disbursementId = positiveId(relationIdValue(payment.disbursement_id));
    if (!paymentId || !disbursementId) continue;
    const checkNo = text(payment.check_no);
    if (!checkNo) continue;
    const amountCents = releasedCheckCents(payment, eligibleDisbursements.has(disbursementId), index);
    if (amountCents <= 0) continue;
    const releasedDate = manilaDate(payment.released_date);
    if (!releasedDate || releasedDate > end) continue;
    if (releasedDate >= start && carriedKeys.has(`CHECK:${paymentId}`)) continue;
    rows.push({
      source_key: `CHECK:${paymentId}`,
      source_type: "DISBURSEMENT_PAYMENT",
      source_id: String(paymentId),
      source_line_id: null,
      source_leg: "",
      transaction_date: releasedDate,
      reference: checkNo,
      description: text(payment.remarks) || `Disbursement check ${checkNo}`,
      coa_id: Number(bank.glCoaId),
      debit: "0.00",
      credit: centsMoney(amountCents),
      adjusting_entry_id: null,
      journal_no: null,
      journal_module: null,
      journal_event: null,
      journal_reference: null,
      reverses_je_no: null,
      cents: -amountCents,
      voidReview: 0,
      origin: "LIFECYCLE"
    });
  }

  rows.sort((left, right) => left.transaction_date < right.transaction_date ? -1
    : left.transaction_date > right.transaction_date ? 1
      : left.source_key < right.source_key ? -1
        : left.source_key > right.source_key ? 1 : 0);
  return rows;
}

async function reconcileCopies(
  period: ReconciliationPeriod,
  snapshot: Snapshot,
  glRows: FeedRow[],
  signal?: AbortSignal
): Promise<Copies> {
  // Pre-migration fallback (see LEDGER_FIELDS deploy-order note): retry once
  // without journal_reference when Directus rejects it as unexposed (403).
  const fetchLedgerLines = async (): Promise<RawRow[]> => {
    try {
      return await directusItems<RawRow>("bank_reconciliation_ledger_lines", {
        "filter[period_id][_eq]": String(period.id),
        fields: LEDGER_FIELDS,
        sort: "id",
        limit: "-1"
      }, { signal });
    } catch (error) {
      if (error instanceof BankReconciliationDirectusError && error.status === 403) {
        return directusItems<RawRow>("bank_reconciliation_ledger_lines", {
          "filter[period_id][_eq]": String(period.id),
          fields: LEDGER_FIELDS_WITHOUT_JOURNAL_REFERENCE,
          sort: "id",
          limit: "-1"
        }, { signal });
      }
      throw error;
    }
  };
  const [rows, matches] = await Promise.all([
    fetchLedgerLines(),
    directusItems<RawRow>("bank_reconciliation_matches", {
      "filter[period_id][_eq]": String(period.id),
      "filter[unmatched_at][_null]": "true",
      fields: "id,label",
      limit: "-1"
    }, { signal })
  ]);
  const matchIds = matches.map(match => positiveId(match.id)).filter((value): value is number => value !== null);
  const memberships = matchIds.length > 0
    ? await directusItems<RawRow>("bank_reconciliation_match_ledger_lines", {
      "filter[match_id][_in]": matchIds.join(","),
      fields: "match_id,line_id",
      limit: "-1"
    }, { signal })
    : [];
  const labels = new Map(matches.map(match => [numberValue(match.id), text(match.label)]));
  const labelByLine = new Map<number, string>();
  for (const membership of memberships) {
    const label = labels.get(numberValue(membership.match_id));
    if (label) labelByLine.set(numberValue(membership.line_id), label);
  }

  const history = new Map(snapshot.all.map(row => [row.source_key, row]));
  const incoming = new Map(snapshot.current.map(row => [row.source_key, row]));
  const bySource = new Map<string, RawRow>();
  const candidates = new Map<string, RawRow[]>();
  const affected = new Set<string>();
  for (const row of rows) {
    const key = sourceKey(row.source_key);
    if (key) {
      bySource.set(key, row);
      const carriedLifecycle = row.carried_from_period_id != null && text(row.origin) === "LIFECYCLE";
      if (row.carried_from_period_id != null && flag(row.is_current) && row.deleted_at == null) {
        if (!carriedLifecycle) {
          const original = history.get(key);
          if (!original || !sameCashMovement(row, original) || incoming.has(key)) {
            throw new BankReconciliationRequestError(400, "A carried GL source changed or disappeared after its closed snapshot. Review the source correction before refreshing.", { ledger: "A carried GL source changed or disappeared after its closed snapshot. Review the source correction before refreshing." });
          }
        }
        // Carried LIFECYCLE lines are revalidated below against their sources.
      } else if (!carriedLifecycle) {
        const label = labelByLine.get(numberValue(row.id));
        if (label) {
          const source = incoming.get(key);
          if (!source || !sameCashMovement(row, source)) affected.add(label);
        }
      }
    } else if (flag(row.is_current) && row.deleted_at == null && row.carried_from_period_id == null && !ledgerBookError(row)) {
      const candidate = copyKey(row, cents(row.amount));
      if (candidate) {
        if (!candidates.has(candidate)) candidates.set(candidate, []);
        candidates.get(candidate)?.push(row);
      }
    }
  }
  const deactivateIds: number[] = [];
  const carriedUpdates: Array<{ id: number; amountCents: number }> = [];
  const carriedLifecycleRows = rows.filter(row =>
    row.carried_from_period_id != null
    && flag(row.is_current)
    && row.deleted_at == null
    && text(row.origin) === "LIFECYCLE"
    && sourceKey(row.source_key) !== ""
  );
  if (carriedLifecycleRows.length > 0) {
    const index = glIndex(glRows);
    interface CarriedRef { row: RawRow; kind: "CASH" | "CHECKS" | "PAYMENT" | null; sourceId: number | null }
    const refs: CarriedRef[] = carriedLifecycleRows.map(row => {
      const match = /^(DEPOSIT|CHECK):(\d+)(:CHK)?$/.exec(sourceKey(row.source_key));
      if (!match) return { row, kind: null, sourceId: null };
      const sourceId = positiveId(match[2]);
      return {
        row,
        kind: match[1] === "CHECK" ? "PAYMENT" : match[3] ? "CHECKS" : "CASH",
        sourceId
      };
    });
    const slipIds = [...new Set(refs.filter(ref => ref.kind === "CASH" || ref.kind === "CHECKS").map(ref => ref.sourceId).filter((value): value is number => value !== null))];
    const paymentIds = [...new Set(refs.filter(ref => ref.kind === "PAYMENT").map(ref => ref.sourceId).filter((value): value is number => value !== null))];
    const [slipRows, paymentRows, detailsBySlip] = await Promise.all([
      fetchRowsByIds("bank_deposit", slipIds, "id,deposit_no,deposit_date,target_bank_id,total_cash,total_checks,status,deposit_reference_no", signal),
      fetchRowsByIds("disbursement_payments", paymentIds, "id,disbursement_id,bank_id,check_no,date,amount,remarks,released_date", signal),
      fetchDepositDetails(slipIds, signal)
    ]);
    const slipsById = new Map(slipRows.map(slip => [positiveId(slip.id), slip] as const));
    const paymentsById = new Map(paymentRows.map(payment => [positiveId(payment.id), payment] as const));
    const carriedDisbursementIds = [...new Set(
      paymentRows.map(payment => positiveId(relationIdValue(payment.disbursement_id))).filter((value): value is number => value !== null)
    )];
    const eligibleCarried = await eligibleDisbursementIds(carriedDisbursementIds, signal);
    const carriedClearedRemaining = cloneReceivedCleared(index);
    const remaindersBySlip = new Map<number, DepositRemainders | null>();
    for (const ref of refs) {
      const row = ref.row;
      const lineCents = cents(row.amount);
      const lineDate = dateOnly(row.transaction_date);
      let magnitudeCents: number | null = null;
      let signedCents: number | null = null;
      let dateMatches = false;
      if (ref.sourceId !== null && (ref.kind === "CASH" || ref.kind === "CHECKS")) {
        const slip = slipsById.get(ref.sourceId);
        if (slip && positiveId(relationIdValue(slip.target_bank_id)) === period.bankId) {
          if (!remaindersBySlip.has(ref.sourceId)) {
            remaindersBySlip.set(ref.sourceId, depositRemainders(slip, detailsBySlip.get(ref.sourceId) ?? [], index, carriedClearedRemaining));
          }
          const remainders = remaindersBySlip.get(ref.sourceId) ?? null;
          const remainderCents = ref.kind === "CASH" ? remainders?.cashCents : remainders?.checksCents;
          if (remainders != null && remainderCents != null) {
            magnitudeCents = remainderCents;
            signedCents = remainderCents;
            dateMatches = lineDate === remainders.date;
          }
        }
      } else if (ref.sourceId !== null && ref.kind === "PAYMENT") {
        const payment = paymentsById.get(ref.sourceId);
        if (payment && positiveId(relationIdValue(payment.bank_id)) === period.bankId) {
          const disbursementId = positiveId(relationIdValue(payment.disbursement_id));
          const remainderCents = disbursementId === null ? 0 : releasedCheckCents(payment, eligibleCarried.has(disbursementId), index);
          magnitudeCents = remainderCents;
          signedCents = -remainderCents;
          dateMatches = lineDate === manilaDate(payment.released_date);
        }
      }
      const label = labelByLine.get(numberValue(row.id));
      if (magnitudeCents !== null && signedCents !== null && magnitudeCents > 0 && dateMatches) {
        if (magnitudeCents === Math.abs(lineCents)) {
          // Still eligible at the carried amount: keep untouched.
        } else if (label) {
          affected.add(label);
        } else {
          const id = numberValue(row.id);
          if (id > 0) carriedUpdates.push({ id, amountCents: signedCents });
        }
      } else if (label) {
        affected.add(label);
      } else {
        const id = numberValue(row.id);
        if (id > 0) deactivateIds.push(id);
      }
    }
  }
  const byReference = new Map<string, string[]>();
  for (const [key, row] of incoming) {
    const candidate = sourceCopyKey(row);
    if (!candidate) continue;
    if (!byReference.has(candidate)) byReference.set(candidate, []);
    byReference.get(candidate)?.push(key);
  }
  const attach = new Map<string, RawRow>();
  for (const [candidate, keys] of byReference) {
    const copies = candidates.get(candidate) ?? [];
    if (keys.length !== 1 || copies.length !== 1 || bySource.has(keys[0])) continue;
    const key = keys[0];
    const copy = copies[0];
    const source = incoming.get(key);
    if (!source) continue;
    const label = labelByLine.get(numberValue(copy.id));
    if (label && (text(copy.reference) !== source.reference || text(copy.description) !== source.description)) {
      affected.add(label);
    } else {
      attach.set(key, copy);
    }
  }
  if (affected.size > 0) {
    throw new BankReconciliationRequestError(400, `Refresh stopped: matched ledger sources would change or disappear in ${[...affected].sort().join(", ")}. Unmatch affected groups before refreshing. Posted groups must be reversed first.`, { ledger: `Refresh stopped: matched ledger sources would change or disappear in ${[...affected].sort().join(", ")}. Unmatch affected groups before refreshing. Posted groups must be reversed first.` });
  }
  return { existing: bySource, attach, rows, deactivateIds, carriedUpdates };
}

export function previewRefresh(feed: LedgerFeed) {
  const start = manilaDate(feed.start);
  const end = manilaDate(feed.end);
  const rows = Array.isArray(feed.rows) ? feed.rows as RawRow[] : [];
  const snapshot = buildSnapshot(rows.map(normalizeRow), start);
  return {
    start,
    end,
    opening: centsMoney(snapshot.opening),
    closing: centsMoney(snapshot.closing),
    current: snapshot.current.map(row => ({
      source_key: row.source_key,
      transaction_date: row.transaction_date,
      amount: centsMoney(row.cents),
      voidReview: row.voidReview
    }))
  };
}

async function restore(
  periodId: number,
  periodBefore: RawRow,
  rows: RawRow[],
  createdIds: number[],
  signal?: AbortSignal
) {
  for (const id of createdIds) {
    await directusDelete("bank_reconciliation_ledger_lines", id, { signal }).catch(() => undefined);
  }
  for (const row of rows) {
    const id = numberValue(row.id);
    if (!id) continue;
    const payload = { ...row };
    delete payload.id;
    await directusUpdate("bank_reconciliation_ledger_lines", { id: { _eq: id } }, payload, { signal }).catch(() => undefined);
  }
  await directusUpdate(
    "bank_reconciliation_periods",
    { id: { _eq: periodId } },
    {
      version: periodBefore.version,
      ledger_before_adjustments: periodBefore.ledger_before_adjustments ?? null,
      ledger_feed_opening: periodBefore.ledger_feed_opening ?? null,
      ledger_feed_expected_lines: periodBefore.ledger_feed_expected_lines ?? null,
      ledger_signature: periodBefore.ledger_signature ?? null,
      cash_coa_id: periodBefore.cash_coa_id ?? null,
      bank_config_version: periodBefore.bank_config_version ?? null,
      ledger_as_of: periodBefore.ledger_as_of ?? null,
      updated_by: periodBefore.updated_by ?? null,
      updated_at: periodBefore.updated_at ?? null
    },
    { signal }
  ).catch(() => undefined);
}

export async function refreshLedger(
  periodId: number,
  version: unknown,
  feed: LedgerFeed,
  actorId: number,
  signal?: AbortSignal
): Promise<ReconciliationPeriod & { changedSources: number }> {
  const requestId = createHash("sha256").update(`LEDGER_REFRESH|${periodId}|${version}`).digest("hex").slice(0, 36);
  return withCommandLease({ periodId, requestId, action: "LEDGER_REFRESH", payload: { version } }, async () => {
    const period = await getPeriod(periodId, null, signal);
    if (period.status !== "OPEN") throw new BankReconciliationRequestError(409, "This reconciliation period is closed.");
    if (version === null || version === undefined || Number(version) !== period.version) {
      throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
    }
    const bank = await getBankConfiguration(period.bankId, signal);
    const blockers = getPeriodBlockers({ ...period, id: period.id, bank_id: period.bankId, company_id: period.companyId, currency: period.currency, period_end: period.periodEnd, cash_coa_id: null, bank_config_version: null }, bank);
    if (blockers.length > 0) {
      throw new BankReconciliationRequestError(400, blockers.join(" "), { ledger: blockers.join(" ") });
    }
    const start = manilaDate(feed.start);
    const end = manilaDate(feed.end);
    const coaId = positiveId(feed.coaId);
    if (!start || !end || !coaId) throw new BankReconciliationRequestError(503, "The GL feed response is invalid.");
    if (coaId !== bank.glCoaId) throw new BankReconciliationRequestError(409, "The GL feed changed. Reload the period.");
    const rows = Array.isArray(feed.rows) ? feed.rows as RawRow[] : [];
    const preparedRefs = await preparedDepositRefs(period, end, signal);
    const normalized = excludePreparedDepositRows(rows.map(normalizeRow), preparedRefs);
    const carriedKeys = await carriedSourceKeys(periodId, signal);
    const lifecycleRows = await lifecycleFeedRows(period, bank, start, end, normalized, carriedKeys, signal);
    const snapshot = buildSnapshot([...normalized, ...lifecycleRows], start);
    const copies = await reconcileCopies(period, snapshot, normalized, signal);
    const periodBefore = await directusItem<RawRow>("bank_reconciliation_periods", periodId, {
      fields: PERIOD_FIELDS,
      signal
    });
    if (!periodBefore) throw new BankReconciliationRequestError(404, "Period not found.");

    const createdIds: number[] = [];
    const changedIds = [...new Set([
      ...copies.rows
        .filter(row => row.source_key != null && row.carried_from_period_id == null)
        .map(row => numberValue(row.id)),
      ...copies.deactivateIds
    ].filter(id => id > 0))];
    try {
      if (changedIds.length > 0) {
        await directusUpdate(
          "bank_reconciliation_ledger_lines",
          { id: { _in: changedIds.join(",") }, period_id: { _eq: periodId } },
          { is_current: 0 },
          { signal }
        );
      }
      for (const update of copies.carriedUpdates) {
        await directusUpdate(
          "bank_reconciliation_ledger_lines",
          { id: { _eq: update.id }, period_id: { _eq: periodId } },
          { amount: centsMoney(update.amountCents) },
          { signal }
        );
      }
      let changed = 0;
      let restored = 0;
      const now = manilaNow();
      for (const row of snapshot.current) {
        const key = row.source_key;
        const existing = copies.existing.get(key);
        if (existing && existing.carried_from_period_id != null) continue;
        const hash = fingerprint(row);
        if (existing && hash !== text(existing.source_fingerprint)) changed += 1;
        if (existing && existing.deleted_at != null) restored += 1;
        const copy = copies.attach.get(key);
        let target = existing ?? copy;
        if (copy) {
          await directusUpdate(
            "bank_reconciliation_ledger_lines",
            { id: { _eq: numberValue(copy.id) } },
            {
              source_key: row.source_key,
              source_type: row.source_type,
              source_id: row.source_id,
              source_line_id: row.source_line_id,
              source_leg: row.source_leg,
              source_fingerprint: hash
            },
            { signal }
          );
          await directusCreate("bank_reconciliation_audit_events", {
            period_id: periodId,
            bank_id: period.bankId,
            actor_id: actorId,
            action: "GL_SOURCE_ATTACHED",
            occurred_at: now,
            before_data: copy,
            after_data: { lineId: copy.id, sourceKey: key }
          }, { signal });
          target = copy;
        }
        // journal_reference: feed value for GL lines, null for LIFECYCLE rows
        // (lifecycleFeedRows sets it null). Requires the migration + Directus
        // field deployed first (see LEDGER_FIELDS deploy-order note).
        const payload: RawRow = {
          source_key: row.source_key,
          source_type: row.source_type,
          source_id: row.source_id,
          source_line_id: row.source_line_id,
          source_leg: row.source_leg,
          transaction_date: row.transaction_date,
          reference: row.reference,
          description: row.description,
          amount: centsMoney(row.cents),
          source_fingerprint: hash,
          is_current: 1,
          normalized_reference: referenceKey(row.reference),
          source_journal_no: row.journal_no,
          journal_reference: row.journal_reference,
          source_void_review: row.voidReview,
          ...(row.origin === "LIFECYCLE" ? { origin: "LIFECYCLE", ledger_treatment: timingTreatment(row.cents) } : {}),
          deleted_at: null,
          deleted_by: null
        };
        if (target) {
          await directusUpdate(
            "bank_reconciliation_ledger_lines",
            { id: { _eq: numberValue(target.id) }, period_id: { _eq: periodId } },
            payload,
            { signal }
          );
        } else {
          const created = await directusCreate<RawRow>("bank_reconciliation_ledger_lines", {
            ...payload,
            period_id: periodId,
            origin: row.origin,
            created_by: actorId,
            created_at: now
          }, { signal });
          const id = positiveId(created.id);
          if (!id) throw new BankReconciliationRequestError(503, "Directus did not return the created ledger line.");
          createdIds.push(id);
        }
      }
      const newSignature = signature(snapshot.all);
      const nextVersion = period.version + 1;
      const updated = await directusUpdate(
        "bank_reconciliation_periods",
        { id: { _eq: periodId }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
        {
          ledger_before_adjustments: centsMoney(snapshot.closing),
          ledger_feed_opening: centsMoney(snapshot.opening),
          ledger_feed_expected_lines: snapshot.current.length,
          ledger_signature: newSignature,
          cash_coa_id: bank.glCoaId,
          bank_config_version: bank.version,
          ledger_as_of: now,
          version: nextVersion,
          updated_by: actorId,
          updated_at: now
        },
        { signal }
      );
      if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: periodId,
        bank_id: period.bankId,
        actor_id: actorId,
        action: "LEDGER_REFRESHED",
        occurred_at: now,
        before_data: null,
        after_data: {
          rows: snapshot.current.length,
          lifecycleRows: lifecycleRows.length,
          preparedDepositRefs: preparedRefs.size,
          changedSources: changed,
          restoredSources: restored,
          balance: centsMoney(snapshot.closing),
          openingGlBalance: centsMoney(snapshot.opening),
          from: start,
          through: end
        }
      }, { signal });
      const result = await getPeriod(periodId, null, signal);
      return Object.assign(result, { changedSources: changed });
    } catch (error) {
      await restore(periodId, periodBefore, copies.rows, createdIds, signal);
      throw error;
    }
  });
}
