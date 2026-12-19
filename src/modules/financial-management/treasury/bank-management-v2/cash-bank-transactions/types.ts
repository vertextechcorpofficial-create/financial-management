/**
 * View models for the Cash & Bank Transactions lane (FSD 1.2).
 *
 * The list mixes two source collections — `bank_memos` and `bank_transfers` — so both are
 * flattened into one `TransactionRow` before they reach a component. Amounts are numbers,
 * dates are PHT wall-clock `YYYY-MM-DD`.
 */

export type TransactionKind =
  | "CREDIT"
  | "DEBIT"
  | "INTEREST"
  | "TRANSFER"
  | "DIRECT_BANK_COLLECTION"
  | "GATEWAY_PAYOUT";

/** Kinds this lane creates and posts itself; collection receipts and payouts are read-only. */
export const POSTABLE_TRANSACTION_KINDS: readonly TransactionKind[] = [
  "CREDIT",
  "DEBIT",
  "INTEREST",
  "TRANSFER",
] as const;

/** Which way the row moved the bank account's balance. */
export type TransactionDirection = "IN" | "OUT";

export type MemoType = "CREDIT" | "DEBIT" | "INTEREST";

export interface PayoutItemSummary {
  id: number;
  collectionInvoiceId: number | null;
  collectionDetailId: number | null;
  grossAmount: number;
  reference: string | null;
}

export interface TransactionRow {
  /** Stable React key: `memo-12` or `transfer-7`. */
  key: string;
  id: number;
  kind: TransactionKind;
  refNo: string;
  /** Value date (PHT) — the date the bank applied the transaction. */
  date: string;
  valueDate: string;
  accountLabel: string;
  /** Destination account for transfers. */
  counterpartLabel: string | null;
  amount: number;
  fee: number;
  direction: TransactionDirection;
  status: string;
  jeNo: string | null;
  /**
   * Transfer only: the sending leg's entry. `journal_entry_id` is overwritten by the
   * settlement, so a completed transfer carries leg 2 in `jeNo` and leg 1 here.
   */
  jeNoLeg1: string | null;
  description: string | null;
  /** Saved, live and without a journal entry: the row's entry can still be posted. */
  canPost: boolean;
  /** Mapping keys that row's entry needs and this instance has not mapped yet. */
  missingEntryKeys: string[];
  /** Gateway payouts only: the collection payment lines the payout covered. */
  payoutItems?: PayoutItemSummary[];
}

export interface AccountOption {
  bankId: number;
  /** Drawn from `bank_accounts.bank_name`; the list filters by bank, not only by account. */
  bankName: string;
  /** The two halves of `label`, so a picker prints the number over the bank name (QA3). */
  accountNumber: string | null;
  label: string;
  currency: string;
  bookBalance: number;
}

export interface ExpenseAccountOption {
  coaId: number;
  glCode: string;
  title: string;
}

export interface TransactionsPayload {
  rows: TransactionRow[];
  page: number;
  pageSize: number;
  total: number;
  accounts: AccountOption[];
  expenseAccounts: ExpenseAccountOption[];
  /** PENDING transfers still parked in TRANSFER_IN_TRANSIT. */
  clearing: TransactionRow[];
  /** GL mapping keys a transfer settlement needs and this instance has not mapped. */
  mappingMissing: string[];
  /** Document kinds the current result set actually holds, so the filter never offers a dead option. */
  kinds: TransactionKind[];
  /** Set when a not-yet-created collection made part of the page unavailable. */
  notice: string | null;
}

export interface TransactionFilters {
  kind: "ALL" | TransactionKind;
  bankName: string | null;
  bankAccountId: number | null;
  status: string;
  from: string;
  to: string;
  q: string;
  page: number;
  /** Rows per page; the server falls back to `PAGE_SIZE` when it is missing. */
  pageSize?: number;
}

// ---------------------------------------------------------------------------
// Gateway payout register (unmatched gateway collections, posted payouts, clearing summary)
// ---------------------------------------------------------------------------

export interface GatewayPaymentCandidate {
  collectionDetailId: number;
  collectionId: number;
  collectionInvoiceId: number | null;
  paymentMethodId: number;
  paymentMethodLabel: string;
  date: string;
  reference: string;
  customer: string | null;
  amount: number;
}

export interface GatewayPayoutSummary {
  /** Every posted, non-cancelled gateway collection payment line on record. */
  totalGatewayCollections: number;
  /** Gross amount of collection payment lines already covered by posted gateway payouts. */
  grossPayoutsMatched: number;
  /** Gateway collections not yet matched to a payout (clearing balance to zero out). */
  remainingClearingBalance: number;
  unmatchedCount: number;
  unmatchedAmount: number;
  payoutCount: number;
}

export interface GatewayPayoutRecord {
  id: number;
  payoutNo: string;
  provider: string;
  paymentMethodId: number | null;
  bankAccountId: number;
  payoutDate: string;
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  status: string;
  journalEntryId: number | null;
  remarks: string | null;
  items: PayoutItemSummary[];
}

export interface GatewayPayoutsPayload {
  candidates: GatewayPaymentCandidate[];
  payouts: GatewayPayoutRecord[];
  summary: GatewayPayoutSummary;
  notice: string | null;
}

// ---------------------------------------------------------------------------
// Journal entry plumbing (shared shapes for the posting engine)
// ---------------------------------------------------------------------------

/** One leg of a proposed journal entry, before GL codes are resolved. */
export interface JournalLineDraft {
  mappingKey: string;
  debit: number;
  credit: number;
  memo?: string;
}

export interface JournalEntryDraft {
  eventCode: string;
  sourceModule: string;
  sourceRef: string;
  postingDate: string;
  description: string;
  lines: JournalLineDraft[];
}

export interface ResolvedJournalLine {
  lineNo: number;
  coaId: number | null;
  glCode: string | null;
  accountTitle: string | null;
  debit: number;
  credit: number;
  memo: string | null;
}

export interface ResolvedJournalEntry {
  eventCode: string;
  sourceModule: string;
  sourceRef: string;
  postingDate: string;
  description: string;
  lines: ResolvedJournalLine[];
  totalDebit: number;
  totalCredit: number;
  missingMappingKeys: string[];
}

export interface PostedJournalEntry extends ResolvedJournalEntry {
  id: number;
  jeNo: string;
  status: "POSTED" | "REVERSED";
  reversesJeNo: string | null;
  createdAt: string;
}

export interface GlMappingRow {
  mappingKey: string;
  coaId: number | null;
  glCode: string | null;
  accountTitle: string | null;
  updatedAt: string | null;
}
