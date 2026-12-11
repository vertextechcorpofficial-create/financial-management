import type { ReconciliationPeriod } from "../setup-types";
import type {
  AgingBucketCount,
  LifecycleInfo,
  TransactionData,
  TransactionLine,
  TransactionPane,
  TransactionSide
} from "../transaction-types";
import { BankReconciliationDirectusError, directusItem, directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import {
  amount,
  dateOnly,
  flag,
  ledgerTreatment,
  lineState,
  locked,
  matchable,
  money,
  numberValue,
  offsetAccountReference,
  positiveId,
  queued,
  reconciliationSummary,
  staging,
  standaloneAdjustment,
  stateCounts,
  text,
  usableAccount,
  usableMemoAccount
} from "./state";

type RawRow = Record<string, unknown>;

interface MatchRow {
  id?: unknown;
  label?: unknown;
  difference?: unknown;
  difference_kind?: unknown;
  offset_account_id?: unknown;
}

interface MembershipRow {
  match_id?: unknown;
  line_id?: unknown;
}

interface AccountRow {
  coa_id?: unknown;
  gl_code?: unknown;
  account_title?: unknown;
  status?: unknown;
  bsis_code?: unknown;
  account_type?: unknown;
  balance_type?: unknown;
}

interface LookupRow {
  id?: unknown;
  bsis_code?: unknown;
  account_name?: unknown;
  balance_name?: unknown;
}

interface LinkRow {
  adjusting_entry_id?: unknown;
  source_type?: unknown;
  source_id?: unknown;
  workbench_journal_id?: unknown;
}

interface JournalRow {
  id?: unknown;
  kind?: unknown;
  lifecycle?: unknown;
  gl_status?: unknown;
  source_type?: unknown;
  source_id?: unknown;
}

interface PeriodRef {
  id?: unknown;
  status?: unknown;
  current_closure_id?: unknown;
}

interface ClosureRow {
  id?: unknown;
  period_id?: unknown;
  schema_version?: unknown;
  snapshot?: unknown;
}

const BANK_FIELDS = [
  "id", "period_id", "transaction_date", "reference", "description", "amount", "source",
  "queued_for_posting", "treatment", "offset_account_id"
].join(",");

// DEPLOY ORDER (live): apply migration
// V20261212_01__bank_reconciliation_ledger_journal_reference + expose the
// journal_reference field in Directus BEFORE reaching code that selects it.
// Directus rejects item queries naming an unexposed field (403), so the read
// below falls back to the pre-migration field list (rows then lack
// journal_reference, and the cash-only clear uses its feed fallback).
const LEDGER_FIELDS = [
  "id", "period_id", "source_key", "source_type", "source_id", "source_line_id", "source_leg",
  "source_journal_no", "journal_reference", "source_void_review", "transaction_date", "reference", "description",
  "amount", "origin", "is_current", "carried_from_period_id", "carried_from_line_id",
  "ledger_treatment", "offset_account_id", "queued_for_posting"
].join(",");
const LEDGER_FIELDS_WITHOUT_JOURNAL_REFERENCE = LEDGER_FIELDS
  .split(",")
  .filter(field => field !== "journal_reference")
  .join(",");

const MATCH_FIELDS = "id,label,difference,difference_kind,offset_account_id";
const JOURNAL_FIELDS = "id,kind,lifecycle,gl_status,source_type,source_id";

function objectValue(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function sourceJournal(row: RawRow): TransactionLine["sourceJournal"] {
  if (row.source_key == null || row.source_type == null || row.source_id == null || row.source_line_id == null) {
    return null;
  }
  return {
    type: text(row.source_type),
    journalId: String(row.source_id),
    lineId: String(row.source_line_id),
    leg: text(row.source_leg),
    journalNumber: row.source_journal_no == null ? null : String(row.source_journal_no)
  };
}

function sourceMatches(
  row: { source_type?: unknown; source_id?: unknown },
  matchId: number | null,
  bankLineId: number | null,
  ledgerLineId: number | null,
  bankMatchLines: Map<number, Set<number>>
): boolean {
  const type = text(row.source_type);
  const sourceId = Number(row.source_id);
  if (type === "MATCH" && matchId !== null && sourceId === matchId) return true;
  if (type === "BANK_LINE") {
    if (bankLineId !== null && sourceId === bankLineId) return true;
    if (matchId !== null && bankMatchLines.get(matchId)?.has(sourceId)) return true;
  }
  if (ledgerLineId !== null && type === "LEDGER_LINE" && sourceId === ledgerLineId) return true;
  return false;
}

function daysBefore(date: string, periodEnd: string): number {
  return Math.round((Date.parse(`${periodEnd}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
}

export function transactionLine(row: RawRow, side: TransactionSide, period: ReconciliationPeriod): TransactionLine {
  const ledgerSide = side === "LEDGER";
  const matched = row.match_id != null;
  const posted = flag(row.workbench_posted);
  const reserved = flag(row.workbench_reserved);
  const value = amount(row.amount);
  const date = dateOnly(row.transaction_date) ?? "";
  const standalone = standaloneAdjustment(row, ledgerSide);
  const state = lineState(row, period, ledgerSide);
  const treatment = ledgerSide ? ledgerTreatment(row) : (text(row.treatment) || null);
  const stale = ledgerSide
    && !matched
    && treatment === "OUTSTANDING_CHECK"
    && period.periodEnd !== null
    && date !== ""
    && daysBefore(date, period.periodEnd) > 180;
  const detail = treatment === "RECORD_IN_BOOKS"
    ? `${value > 0 ? "Credit memo" : "Debit memo"} · record in books`
    : treatment === "BOOK_ERROR"
      ? "Book error · record in books"
      : treatment === "BANK_ERROR"
        ? "Bank error"
        : treatment === "DEPOSIT_IN_TRANSIT"
          ? "Deposit in transit"
          : treatment === "OUTSTANDING_CHECK"
            ? "Outstanding check"
            : "";
  let status = matched
    ? `Matched ${text(row.match_label)}`
    : state === "UNMATCHED"
      ? "Unmatched"
      : state === "MATCHED"
        ? `Adjustment draft · ${detail}`
        : detail;
  const bookError = matched && text(row.match_kind) === "BOOK_ERROR";
  if (matched && row.match_kind != null) {
    status += ` (${bookError ? "Book error" : "Bank error"} ${money(row.match_difference) ?? "0.00"})`;
  }
  const accountNeeded = !posted && (
    (bookError && !usableAccount(row, period))
    || (!matched && standalone && !usableMemoAccount(row, period, value, ledgerSide))
  );
  if (accountNeeded) status += " - Needs account";
  if (reserved) status += " - Awaiting GL confirmation";
  if (ledgerSide && flag(row.source_void_review)) status += " - Void - reversal posted";
  if (stale) status += " · Stale, over 180 days";
  if (posted) status += " · Posted";
  if (row.carried_from_period_id != null) {
    status += ` · Carried from period #${row.carried_from_period_id}, line #${row.carried_from_line_id}`;
  }

  const editable = text(period.status) === "OPEN" && !locked(row);
  const rowStaging = staging(row, ledgerSide);
  const line: TransactionLine = {
    id: numberValue(row.id),
    date,
    reference: text(row.reference),
    description: text(row.description),
    amount: money(value) ?? "0.00",
    origin: text(row.origin_label) as TransactionLine["origin"],
    sourceKey: row.source_key == null ? null : String(row.source_key),
    status,
    lineState: state,
    matchId: row.match_id == null ? null : numberValue(row.match_id),
    workbenchPosted: posted,
    stale,
    offsetAccount: `${text(row.offset_code)} ${text(row.offset_name)}`.trim(),
    canDelete: editable && state === "UNMATCHED" && rowStaging && !flag(row.has_carried_copy),
    canMatch: editable && matchable(row),
    canUnmatch: editable && matched,
    canEditTreatment: editable && !matched && !queued(row),
    canClassifyBookError: ledgerSide && rowStaging,
    canEditOffset: editable && (bookError || (!matched && standalone && (!ledgerSide || rowStaging))),
    canResetTreatment: editable && !matched && !queued(row) && treatment !== null,
    canQueueAdjustment: editable && standalone && state === "CLASSIFIED",
    canUnqueueAdjustment: editable && !matched && queued(row),
    matchLabel: row.match_label == null ? null : text(row.match_label),
    matchDifference: matched ? (money(row.match_difference) ?? "0.00") : null,
    matchClassification: row.match_kind == null ? null : text(row.match_kind) as TransactionLine["matchClassification"],
    treatment: treatment as TransactionLine["treatment"],
    offsetAccountReference: offsetAccountReference(row),
    needsAccount: accountNeeded,
    carriedFromPeriodId: row.carried_from_period_id == null ? null : numberValue(row.carried_from_period_id),
    carriedFromLineId: row.carried_from_line_id == null ? null : numberValue(row.carried_from_line_id)
  };
  if (ledgerSide) {
    line.sourceJournal = sourceJournal(row);
    line.sourceVoidReview = flag(row.source_void_review);
  }
  return line;
}

function searchLine(line: TransactionLine, query: string): boolean {
  const haystack = `${line.date} ${line.reference} ${line.description} ${line.status} ${line.lineState} ${line.offsetAccount}`.toLowerCase();
  const value = Number(line.amount);
  const grouped = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(value));
  const amounts = `${value.toFixed(2)} ${Math.abs(value).toFixed(2)} ${value} ${Math.abs(value)} ${grouped}`;
  for (const token of query.toLowerCase().trim().split(/\s+/)) {
    const numeric = token.replace(/[,()₱\u2212]/g, "");
    if (!haystack.includes(token) && !(
      /^[+-]?[0-9]+(?:\.[0-9]+)?$/.test(numeric)
      && amounts.replace(/,/g, "").includes(numeric)
    )) return false;
  }
  return true;
}

function pane(
  lines: TransactionLine[],
  filter: string,
  query: string,
  page: number,
  pageSize: number
): TransactionPane {
  const matched = lines.filter(line => line.matchId !== null).length;
  const net = lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0);
  const visible = lines.filter(line => filter === "ALL" || filter === line.lineState).filter(line => searchLine(line, query));
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const current = Math.min(page, pages);
  const from = (current - 1) * pageSize;
  return {
    items: visible.slice(from, from + pageSize),
    total: lines.length,
    matched,
    open: lines.length - matched,
    net: (net / 100).toFixed(2),
    filtered: visible.length,
    page: current,
    pageSize,
    statusCounts: stateCounts(lines)
  };
}

const AGING_LABELS = ["0\u201330 days", "31\u201390 days", "91\u2013180 days", "Over 180"];

function outstandingCheckAging(ledger: TransactionLine[], periodEnd: string | null): AgingBucketCount[] {
  const counts = [0, 0, 0, 0];
  if (periodEnd) {
    for (const line of ledger) {
      if (line.matchId !== null || line.treatment !== "OUTSTANDING_CHECK" || !line.date) continue;
      const days = Math.max(0, daysBefore(line.date, periodEnd));
      counts[days <= 30 ? 0 : days <= 90 ? 1 : days <= 180 ? 2 : 3] += 1;
    }
  }
  return AGING_LABELS.map((label, index) => ({ label, count: counts[index] }));
}

function relationId(value: unknown): number | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    return positiveId(row.id ?? row.bank_id ?? row.disbursement_id);
  }
  return positiveId(value);
}

function infoCents(value: unknown): number {
  return Math.round(amount(value) * 100);
}

const LIFECYCLE_INFO_ITEM_CAP = 50;

async function loadLifecycleInfoTotals(
  period: ReconciliationPeriod,
  signal?: AbortSignal
): Promise<Pick<LifecycleInfo, "undepositedPreparedTotal" | "unreleasedChecksTotal" | "undepositedItems" | "unreleasedItems">> {
  const end = period.periodEnd;
  if (!end) return { undepositedPreparedTotal: "0.00", unreleasedChecksTotal: "0.00", undepositedItems: [], unreleasedItems: [] };
  const [prepared, payments] = await Promise.all([
    directusItems<RawRow>("bank_deposit", {
      fields: "id,status,deposit_date,deposit_no,total_cash",
      "filter[target_bank_id][_eq]": String(period.bankId),
      "filter[deposit_date][_lte]": end,
      limit: "-1"
    }, { signal }),
    directusItems<RawRow>("disbursement_payments", {
      fields: "id,disbursement_id,check_no,date,amount,released_date",
      "filter[bank_id][_eq]": String(period.bankId),
      "filter[date][_lte]": end,
      limit: "-1"
    }, { signal })
  ]);
  // Cash portion only (total_cash): prepared slips' E07 cash postings are excluded
  // from the book balance on refresh, so only the cash part explains that exclusion.
  // Totals cover every qualifying row; the per-item lists behind them are
  // capped at LIFECYCLE_INFO_ITEM_CAP (zero-amount rows contribute nothing to
  // the totals and are left out of the items).
  const undeposited: Array<{ depositNo: string; cents: number; depositDate: string }> = [];
  for (const slip of prepared) {
    const date = dateOnly(slip.deposit_date);
    if (text(slip.status).toUpperCase() !== "PREPARED" || !date || date > end) continue;
    undeposited.push({ depositNo: text(slip.deposit_no), cents: Math.max(0, infoCents(slip.total_cash)), depositDate: date });
  }
  const undepositedCents = undeposited.reduce((sum, item) => sum + item.cents, 0);
  const undepositedItems = undeposited
    .filter(item => item.cents > 0)
    .sort((left, right) => left.depositDate !== right.depositDate
      ? (left.depositDate < right.depositDate ? -1 : 1)
      : left.depositNo < right.depositNo ? -1 : left.depositNo > right.depositNo ? 1 : 0)
    .slice(0, LIFECYCLE_INFO_ITEM_CAP)
    .map(item => ({
      depositNo: item.depositNo,
      cashAmount: (item.cents / 100).toFixed(2),
      depositDate: item.depositDate
    }));
  const disbursementIds = [...new Set(
    payments.map(payment => relationId(payment.disbursement_id)).filter((value): value is number => value !== null)
  )];
  const headers: RawRow[] = [];
  for (let offset = 0; offset < disbursementIds.length; offset += 500) {
    headers.push(...await directusItems<RawRow>("disbursement", {
      "filter[id][_in]": disbursementIds.slice(offset, offset + 500).join(","),
      fields: "id,status,doc_no",
      limit: "-1"
    }, { signal }));
  }
  const known = new Set(headers.map(header => positiveId(header.id)).filter((value): value is number => value !== null));
  const deleted = new Set(
    headers
      .filter(header => text(header.status).toUpperCase() === "DELETED")
      .map(header => positiveId(header.id))
      .filter((value): value is number => value !== null)
  );
  const docNoById = new Map(
    headers
      .map(header => [positiveId(header.id), text(header.doc_no)] as const)
      .filter((entry): entry is readonly [number, string] => entry[0] !== null)
  );
  // Unreleased: check date on/before periodEnd, not released on/before periodEnd
  // (no released_date or a later one), header exists and is not Deleted.
  const unreleased: Array<{ checkNo: string; cents: number; checkDate: string; disbursementDocNo: string }> = [];
  for (const payment of payments) {
    const disbursementId = relationId(payment.disbursement_id);
    const checkDate = dateOnly(payment.date);
    const releasedDate = dateOnly(payment.released_date);
    if (!disbursementId || !known.has(disbursementId) || deleted.has(disbursementId)) continue;
    if (!checkDate || checkDate > end) continue;
    if (releasedDate && releasedDate <= end) continue;
    unreleased.push({
      checkNo: text(payment.check_no),
      cents: Math.max(0, infoCents(payment.amount)),
      checkDate,
      disbursementDocNo: docNoById.get(disbursementId) ?? ""
    });
  }
  const unreleasedCents = unreleased.reduce((sum, item) => sum + item.cents, 0);
  const unreleasedItems = unreleased
    .filter(item => item.cents > 0)
    .sort((left, right) => left.checkDate !== right.checkDate
      ? (left.checkDate < right.checkDate ? -1 : 1)
      : left.checkNo < right.checkNo ? -1 : left.checkNo > right.checkNo ? 1 : 0)
    .slice(0, LIFECYCLE_INFO_ITEM_CAP)
    .map(item => ({
      checkNo: item.checkNo,
      amount: (item.cents / 100).toFixed(2),
      checkDate: item.checkDate,
      disbursementDocNo: item.disbursementDocNo
    }));
  return {
    undepositedPreparedTotal: (undepositedCents / 100).toFixed(2),
    unreleasedChecksTotal: (unreleasedCents / 100).toFixed(2),
    undepositedItems,
    unreleasedItems
  };
}

function panes(
  period: ReconciliationPeriod,
  bank: TransactionLine[],
  ledger: TransactionLine[],
  filter: string,
  query: string,
  bankPage: number,
  ledgerPage: number,
  pageSize: number,
  proof: unknown,
  infoTotals?: Pick<LifecycleInfo, "undepositedPreparedTotal" | "unreleasedChecksTotal" | "undepositedItems" | "unreleasedItems">
): TransactionData {
  const lines = [...bank, ...ledger];
  const matched = lines.filter(line => line.matchId !== null).length;
  return {
    period,
    bank: pane(bank, filter, query, bankPage, pageSize),
    ledger: pane(ledger, filter, query, ledgerPage, pageSize),
    counts: { all: lines.length, matched, toReview: lines.length - matched },
    statusCounts: stateCounts(lines),
    canUndoMatches: lines.some(line => line.canUnmatch),
    reconciliation: proof as TransactionData["reconciliation"],
    lifecycleInfo: {
      undepositedPreparedTotal: infoTotals?.undepositedPreparedTotal ?? "0.00",
      unreleasedChecksTotal: infoTotals?.unreleasedChecksTotal ?? "0.00",
      outstandingCheckAging: outstandingCheckAging(ledger, period.periodEnd),
      // Frozen closure snapshots have no per-item detail: default to empty.
      undepositedItems: infoTotals?.undepositedItems ?? [],
      unreleasedItems: infoTotals?.unreleasedItems ?? []
    }
  };
}

async function loadOffsetAccounts(ids: number[], signal?: AbortSignal): Promise<Map<number, RawRow>> {
  const unique = [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))];
  if (unique.length === 0) return new Map();
  const [accounts, bsisRows, typeRows, balanceRows] = await Promise.all([
    directusItems<AccountRow>("chart_of_accounts", {
      "filter[coa_id][_in]": unique.join(","),
      fields: "coa_id,gl_code,account_title,status,bsis_code,account_type,balance_type",
      limit: "-1"
    }, { signal }),
    directusItems<LookupRow>("bsis_types", { fields: "id,bsis_code", limit: "-1" }, { signal }),
    directusItems<LookupRow>("account_types", { fields: "id,account_name", limit: "-1" }, { signal }),
    directusItems<LookupRow>("balance_type", { fields: "id,balance_name", limit: "-1" }, { signal })
  ]);
  const bsis = new Map(bsisRows.map(row => [Number(row.id), text(row.bsis_code)]));
  const types = new Map(typeRows.map(row => [Number(row.id), text(row.account_name)]));
  const balances = new Map(balanceRows.map(row => [Number(row.id), text(row.balance_name)]));
  return new Map(accounts.map(account => {
    const statement = bsis.get(Number(account.bsis_code)) ?? "";
    const type = types.get(Number(account.account_type)) ?? "";
    return [Number(account.coa_id), {
      offset_id: account.coa_id,
      offset_code: account.gl_code,
      offset_name: account.account_title,
      offset_status: account.status,
      offset_normal_balance: balances.get(Number(account.balance_type)) ?? "",
      offset_statement: statement,
      offset_account_type: type,
      offset_classification: `${statement} / ${type}`
    }];
  }));
}

export async function loadTransactionRows(
  period: ReconciliationPeriod,
  side: TransactionSide,
  ledgerReady: boolean,
  signal?: AbortSignal
): Promise<RawRow[]> {
  const id = period.id;
  const ledgerSide = side === "LEDGER";
  // Pre-migration fallback (see LEDGER_FIELDS deploy-order note): an
  // unexposed journal_reference field makes Directus reject the query with
  // 403; retry once without it so reads keep working until the field lands.
  const fetchLedgerLines = async (): Promise<RawRow[]> => {
    const params = {
      "filter[period_id][_eq]": String(id),
      "filter[deleted_at][_null]": "true",
      limit: "-1"
    };
    try {
      return await directusItems<RawRow>("bank_reconciliation_ledger_lines", { ...params, fields: LEDGER_FIELDS }, { signal });
    } catch (error) {
      if (error instanceof BankReconciliationDirectusError && error.status === 403) {
        return directusItems<RawRow>("bank_reconciliation_ledger_lines", { ...params, fields: LEDGER_FIELDS_WITHOUT_JOURNAL_REFERENCE }, { signal });
      }
      throw error;
    }
  };
  const [rawLines, matches] = await Promise.all([
    ledgerSide
      ? fetchLedgerLines()
      : directusItems<RawRow>("bank_reconciliation_bank_lines", {
        "filter[period_id][_eq]": String(id),
        "filter[deleted_at][_null]": "true",
        fields: BANK_FIELDS,
        limit: "-1"
      }, { signal }),
    directusItems<MatchRow>("bank_reconciliation_matches", {
      "filter[period_id][_eq]": String(id),
      "filter[unmatched_at][_null]": "true",
      fields: MATCH_FIELDS,
      limit: "-1"
    }, { signal })
  ]);

  const matchMap = new Map<number, MatchRow>();
  for (const match of matches) {
    const matchId = positiveId(match.id);
    if (matchId) matchMap.set(matchId, match);
  }
  const matchIds = [...matchMap.keys()];
  const [bankMemberships, ledgerMemberships] = matchIds.length === 0
    ? [[], []] as [MembershipRow[], MembershipRow[]]
    : await Promise.all([
      directusItems<MembershipRow>("bank_reconciliation_match_bank_lines", {
        "filter[match_id][_in]": matchIds.join(","),
        fields: "match_id,line_id",
        limit: "-1"
      }, { signal }),
      directusItems<MembershipRow>("bank_reconciliation_match_ledger_lines", {
        "filter[match_id][_in]": matchIds.join(","),
        fields: "match_id,line_id",
        limit: "-1"
      }, { signal })
    ]);

  const matchByLine = new Map<number, MatchRow>();
  const memberships = ledgerSide ? ledgerMemberships : bankMemberships;
  for (const membership of memberships) {
    const matchId = positiveId(membership.match_id);
    const lineId = positiveId(membership.line_id);
    const match = matchId === null ? undefined : matchMap.get(matchId);
    if (lineId && match) matchByLine.set(lineId, match);
  }
  const bankMatchLines = new Map<number, Set<number>>();
  for (const membership of bankMemberships) {
    const matchId = positiveId(membership.match_id);
    const lineId = positiveId(membership.line_id);
    if (!matchId || !lineId) continue;
    if (!bankMatchLines.has(matchId)) bankMatchLines.set(matchId, new Set());
    bankMatchLines.get(matchId)?.add(lineId);
  }

  const filtered = rawLines.filter(line => {
    if (!ledgerSide) return true;
    const match = matchByLine.get(Number(line.id));
    if (!flag(line.is_current) && !match) return false;
    return line.source_key == null
      || line.carried_from_period_id != null
      || ledgerReady
      || match !== undefined;
  });

  const lineIds = filtered.map(line => positiveId(line.id)).filter((value): value is number => value !== null);
  const carriedCopies = ledgerSide && lineIds.length > 0
    ? await directusItems<{ carried_from_line_id?: unknown }>("bank_reconciliation_ledger_lines", {
      "filter[carried_from_line_id][_in]": lineIds.join(","),
      fields: "carried_from_line_id",
      limit: "-1"
    }, { signal })
    : [];
  const carried = new Set(carriedCopies.map(row => Number(row.carried_from_line_id)));

  const offsetIds: number[] = [];
  for (const line of filtered) {
    const match = matchByLine.get(Number(line.id));
    const offsetId = positiveId(match ? match.offset_account_id : line.offset_account_id);
    if (offsetId) offsetIds.push(offsetId);
  }
  for (const match of matches) {
    const offsetId = positiveId(match.offset_account_id);
    if (offsetId) offsetIds.push(offsetId);
  }
  const accounts = await loadOffsetAccounts(offsetIds, signal);

  const [links, journals] = await Promise.all([
    directusItems<LinkRow>("bank_reconciliation_gl_links", {
      "filter[period_id][_eq]": String(id),
      fields: "adjusting_entry_id,source_type,source_id,workbench_journal_id",
      limit: "-1"
    }, { signal }),
    directusItems<JournalRow>("bank_reconciliation_journals", {
      "filter[period_id][_eq]": String(id),
      fields: JOURNAL_FIELDS,
      limit: "-1"
    }, { signal })
  ]);

  const adjustingIds = [...new Set(links.map(link => positiveId(link.adjusting_entry_id)).filter((value): value is number => value !== null))];
  const adjustingRows = adjustingIds.length > 0
    ? await directusItems<{ id?: unknown; status?: unknown }>("adjusting_entries", {
      "filter[id][_in]": adjustingIds.join(","),
      fields: "id,status",
      limit: "-1"
    }, { signal })
    : [];
  const adjustingStatus = new Map(adjustingRows.map(row => [Number(row.id), text(row.status)]));
  const journalMap = new Map<number, JournalRow>();
  for (const journal of journals) {
    const journalId = positiveId(journal.id);
    if (journalId) journalMap.set(journalId, journal);
  }
  const reservedJournals = journals.filter(journal =>
    text(journal.kind) === "ADJUSTMENT"
    && text(journal.lifecycle) === "ACTIVE"
    && ["PENDING", "EXPORTED"].includes(text(journal.gl_status))
  );

  return filtered.map<RawRow>((line): RawRow => {
    const lineId = numberValue(line.id);
    const match = matchByLine.get(lineId);
    const matchId = match ? numberValue(match.id) : null;
    const bankLineId = ledgerSide ? null : lineId;
    const ledgerLineId = ledgerSide ? lineId : null;

    const posted = links.some(link => {
      if (adjustingStatus.get(Number(link.adjusting_entry_id)) !== "Posted") return false;
      if (!sourceMatches(link, matchId, bankLineId, ledgerLineId, bankMatchLines)) return false;
      if (link.workbench_journal_id == null) return true;
      const journal = journalMap.get(Number(link.workbench_journal_id));
      return Boolean(journal
        && text(journal.kind) === "ADJUSTMENT"
        && text(journal.lifecycle) === "ACTIVE"
        && text(journal.gl_status) === "POSTED");
    });
    const reserved = reservedJournals.some(journal => sourceMatches(journal, matchId, bankLineId, ledgerLineId, bankMatchLines));
    const offsetId = positiveId(match ? match.offset_account_id : line.offset_account_id);
    const offset = offsetId === null ? undefined : accounts.get(offsetId);

    return {
      ...line,
      origin_label: ledgerSide ? line.origin : line.source,
      source_key: ledgerSide && line.source_key != null ? String(line.source_key) : null,
      match_id: matchId,
      match_label: match?.label ?? null,
      match_difference: match?.difference ?? null,
      match_kind: match?.difference_kind ?? null,
      match_account_id: match?.offset_account_id ?? null,
      has_carried_copy: ledgerSide ? carried.has(lineId) : false,
      offset_id: offset?.offset_id ?? null,
      offset_code: offset?.offset_code ?? "",
      offset_name: offset?.offset_name ?? "",
      offset_status: offset?.offset_status ?? "",
      offset_normal_balance: offset?.offset_normal_balance ?? "",
      offset_statement: offset?.offset_statement ?? "",
      offset_account_type: offset?.offset_account_type ?? "",
      offset_classification: offset?.offset_classification ?? "",
      workbench_posted: posted,
      workbench_reserved: reserved
    };
  }).sort((left, right) => {
    const leftDate = text(left.transaction_date);
    const rightDate = text(right.transaction_date);
    if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
    return numberValue(left.id) - numberValue(right.id);
  });
}

async function closureReconcile(
  periodId: number,
  period: PeriodRef,
  closureId: number | null,
  signal?: AbortSignal
): Promise<{ period: ReconciliationPeriod; reconcile: Record<string, unknown> }> {
  const chosen = closureId ?? positiveId(period.current_closure_id);
  if (chosen === null) {
    throw new BankReconciliationRequestError(
      409,
      "This closed period has no preserved snapshot. Its history cannot be reconstructed from current GL data."
    );
  }
  const closure = await directusItem<ClosureRow>("bank_reconciliation_closures", chosen, {
    fields: "id,period_id,schema_version,snapshot",
    signal
  });
  if (!closure || positiveId(closure.period_id) !== periodId) {
    throw new BankReconciliationRequestError(404, "Closure revision not found.");
  }
  if (Number(closure.schema_version) !== 1) {
    throw new BankReconciliationRequestError(409, "This closure snapshot version is not supported.");
  }
  const snapshot = objectValue(closure.snapshot);
  const reconcile = objectValue(snapshot?.reconcile);
  if (!reconcile) throw new BankReconciliationRequestError(503, "This closure snapshot is invalid.");
  const periodValue = await getPeriod(periodId, closureId, signal);
  const canFlags = [
    "canDelete", "canMatch", "canUnmatch", "canEditTreatment", "canEditOffset",
    "canResetTreatment", "canQueueAdjustment", "canUnqueueAdjustment"
  ];
  for (const side of ["bank", "ledger"]) {
    const paneValue = objectValue(reconcile[side]);
    const items = paneValue?.items;
    if (Array.isArray(items)) {
      for (const item of items as RawRow[]) {
        item.lineState = "RECONCILED";
        for (const key of canFlags) item[key] = false;
      }
    }
  }
  reconcile.period = periodValue;
  return { period: periodValue, reconcile };
}

export interface TransactionQuery {
  filter?: string | null;
  search?: string | null;
  bankPage?: string | null;
  ledgerPage?: string | null;
  pageSize?: string | null;
  closureId?: number | null;
}

function integerParam(value: string | null | undefined, fallback: number): number {
  if (value === null || value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new BankReconciliationRequestError(400, "Invalid transaction pagination.", { page: "Invalid transaction pagination." });
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new BankReconciliationRequestError(400, "Invalid transaction pagination.", { page: "Invalid transaction pagination." });
  return parsed;
}

export async function getTransactions(
  id: number,
  query: TransactionQuery,
  signal?: AbortSignal
): Promise<TransactionData> {
  let filter = text(query.filter) || "ALL";
  if (filter === "TO_REVIEW") filter = "UNMATCHED";
  if (!["ALL", "UNMATCHED", "CLASSIFIED", "MATCHED", "RECONCILED"].includes(filter)) {
    throw new BankReconciliationRequestError(400, "Choose a valid line status.", { filter: "Choose a valid line status." });
  }
  const search = text(query.search);
  if (search.length > 200) {
    throw new BankReconciliationRequestError(400, "Use at most 200 characters for search.", { search: "Use at most 200 characters for search." });
  }
  const bankPage = integerParam(query.bankPage, 1);
  const ledgerPage = integerParam(query.ledgerPage, 1);
  const pageSize = integerParam(query.pageSize, 25);
  if (bankPage < 1 || ledgerPage < 1 || pageSize < 1 || pageSize > 100) {
    throw new BankReconciliationRequestError(400, "Invalid transaction pagination.", { page: "Invalid transaction pagination." });
  }

  const raw = await directusItem<PeriodRef>("bank_reconciliation_periods", id, {
    fields: "id,status,current_closure_id",
    signal
  });
  if (!raw) throw new BankReconciliationRequestError(404, "Period not found.");

  const closureId = query.closureId ?? null;
  if (closureId !== null || text(raw.status) === "CLOSED") {
    const frozen = await closureReconcile(id, raw, closureId, signal);
    const bankPane = objectValue(frozen.reconcile.bank);
    const ledgerPane = objectValue(frozen.reconcile.ledger);
    const bank = Array.isArray(bankPane?.items) ? bankPane.items as TransactionLine[] : [];
    const ledger = Array.isArray(ledgerPane?.items) ? ledgerPane.items as TransactionLine[] : [];
    return panes(frozen.period, bank, ledger, filter, search, bankPage, ledgerPage, pageSize, frozen.reconcile.reconciliation);
  }

  const period = await getPeriod(id, null, signal);
  const bankRows = await loadTransactionRows(period, "BANK", true, signal);
  const ledgerRows = await loadTransactionRows(period, "LEDGER", period.ledgerBalance !== null, signal);
  const bank = bankRows.map(row => transactionLine(row, "BANK", period));
  const ledger = ledgerRows.map(row => transactionLine(row, "LEDGER", period));
  const infoTotals = await loadLifecycleInfoTotals(period, signal);
  return panes(period, bank, ledger, filter, search, bankPage, ledgerPage, pageSize, reconciliationSummary(period, bankRows, ledgerRows), infoTotals);
}
