import "server-only";

import { CREDIT_NATURE_OPTIONS, PAGE_SIZE } from "../constants";
import { POSTABLE_TRANSACTION_KINDS } from "../types";
import type { TransactionFilters, TransactionKind, TransactionRow, TransactionsPayload } from "../types";
import { listAccounts, listExpenseAccounts, toAccountOption } from "./accounts.service";
import {
  listDirectBankCollectionEntries,
  listPostedGatewayPayouts,
  resolvePayoutItems,
  type DirectBankCollectionEntry,
  type GatewayPayoutEntry,
} from "./collections.service";
import { asNumber, asString, DirectusError, listItems } from "./directus";
import { transferMappingState } from "./gl.service";
import { unmappedKeys } from "./repost.service";

/**
 * The combined Cash & Bank Transactions list.
 *
 * `bank_memos` and `bank_transfers` are separate collections with different columns, so the
 * lane reads both, flattens them to one row shape, sorts newest first and slices the page in
 * memory. Every read degrades to an empty list when a collection or a V2 column is missing:
 * the owner applies the DDL after this ships.
 */

const MEMO_FIELDS = [
  "id",
  "ref_no",
  "bank_account_id",
  "memo_type",
  "amount",
  "value_date",
  "description",
  "status",
  "journal_entry_id",
  "nature_key",
  "expense_coa_id",
  "interest_tax",
];

const TRANSFER_FIELDS = [
  "transfer_id",
  "transfer_no",
  "transfer_date",
  "value_date",
  "source_bank_id",
  "destination_bank_id",
  "amount",
  "transfer_fee",
  "status",
  "settled_at",
  "remarks",
  "journal_entry_id",
];

/** Before the V2 alters: no value_date, settled_at or journal_entry_id. */
const TRANSFER_LEGACY_FIELDS = [
  "transfer_id",
  "transfer_no",
  "transfer_date",
  "source_bank_id",
  "destination_bank_id",
  "amount",
  "transfer_fee",
  "status",
  "remarks",
];

const JE_FIELDS = ["id", "je_no"];
const MEMO_LIMIT = 1000;
const TRANSFER_LIMIT = 1000;
const CLEARING_LIMIT = 100;

type RawRow = Record<string, unknown>;

/** A row plus the journal-entry id that has not been resolved to a JE number yet. */
type MappedRow = { row: TransactionRow; journalEntryId: number | null; requiredKeys: string[] };

type ReadResult = { rows: MappedRow[]; total: number };

/** Builds the page: accounts, expense accounts, both collections, the clearing panel. */
export async function listTransactions(filters: TransactionFilters): Promise<TransactionsPayload> {
  const notices: string[] = [];
  const accountResult = await listAccounts();
  if (accountResult.notice) notices.push(accountResult.notice);
  const labels = new Map(accountResult.accounts.map((account) => [account.bankId, account.label]));
  const glToBank = new Map<number, number>();
  for (const account of accountResult.accounts) {
    if (account.glCoaId && account.bankId) glToBank.set(account.glCoaId, account.bankId);
  }

  const expenseAccounts = await readExpenseAccounts(notices);
  // The register filters by bank before account, so a bank choice narrows the collection query.
  const bankIds = filters.bankName
    ? accountResult.accounts.filter((account) => account.bankName === filters.bankName).map((account) => account.bankId)
    : null;
  const isMemoKind =
    filters.kind === "ALL" ||
    filters.kind === "CREDIT" ||
    filters.kind === "DEBIT" ||
    filters.kind === "INTEREST";
  const memoResult = isMemoKind
    ? await readMemos(filters, labels, bankIds, notices)
    : { rows: [], total: 0 };
  const transferResult = await readTransfers(filters, labels, bankIds, notices);
  const directBankResult =
    filters.kind === "ALL" || filters.kind === "DIRECT_BANK_COLLECTION"
      ? await readDirectBankCollections(filters, labels, glToBank, bankIds, notices)
      : { rows: [], total: 0 };
  const gatewayResult =
    filters.kind === "ALL" || filters.kind === "GATEWAY_PAYOUT"
      ? await readGatewayPayouts(filters, labels, bankIds, notices)
      : { rows: [], total: 0 };
  const clearing = await readPendingTransfers(labels, notices);
  const mappingMissing = clearing.length > 0 ? await transferMappingState() : [];

  const merged = [
    ...memoResult.rows,
    ...transferResult.rows,
    ...directBankResult.rows,
    ...gatewayResult.rows,
  ].sort((a, b) => {
    if (a.row.date !== b.row.date) return a.row.date < b.row.date ? 1 : -1;
    return b.row.id - a.row.id;
  });

  const page = Math.max(1, filters.page);
  const pageSize = filters.pageSize && filters.pageSize > 0 ? filters.pageSize : PAGE_SIZE;
  const slice = merged.slice((page - 1) * pageSize, page * pageSize);
  await resolveJeNumbers([...slice, ...clearing]);
  await resolveLegOneNumbers([...slice, ...clearing]);
  await markPostable(slice);
  await attachPayoutItems(slice);

  return {
    rows: slice.map((entry) => entry.row),
    page,
    pageSize,
    total: memoResult.total + transferResult.total + directBankResult.total + gatewayResult.total,
    accounts: accountResult.accounts.map(toAccountOption),
    expenseAccounts,
    clearing: clearing.map((entry) => entry.row),
    mappingMissing,
    kinds: [...new Set(merged.map((entry) => entry.row.kind))],
    notice: notices.length ? [...new Set(notices)].join(" ") : null,
  };
}

async function readExpenseAccounts(notices: string[]) {
  try {
    return await listExpenseAccounts();
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("The chart of accounts could not be read, so debit memos cannot pick an expense account yet.");
    return [];
  }
}

async function readMemos(
  filters: TransactionFilters,
  labels: Map<number, string>,
  bankIds: number[] | null,
  notices: string[],
): Promise<ReadResult> {
  if (filters.kind !== "ALL" && filters.kind !== "CREDIT" && filters.kind !== "DEBIT" && filters.kind !== "INTEREST") {
    return { rows: [], total: 0 };
  }
  try {
    const { rows, total } = await listItems<RawRow>("bank_memos", {
      fields: MEMO_FIELDS,
      filter: memoFilter(filters, bankIds),
      sort: "-value_date,-id",
      limit: MEMO_LIMIT,
    });
    return { rows: rows.map((row) => mapMemo(row, labels)), total };
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("Credit, debit and interest memos are not available yet: the memo table has not been created.");
    return { rows: [], total: 0 };
  }
}

async function readTransfers(
  filters: TransactionFilters,
  labels: Map<number, string>,
  bankIds: number[] | null,
  notices: string[],
): Promise<ReadResult> {
  if (filters.kind !== "ALL" && filters.kind !== "TRANSFER") return { rows: [], total: 0 };

  try {
    const { rows, total } = await listItems<RawRow>("bank_transfers", {
      fields: TRANSFER_FIELDS,
      filter: transferFilter(filters, "value_date", bankIds),
      sort: "-value_date,-transfer_id",
      limit: TRANSFER_LIMIT,
    });
    return { rows: rows.map((row) => mapTransfer(row, labels)), total };
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
  }

  try {
    const { rows, total } = await listItems<RawRow>("bank_transfers", {
      fields: TRANSFER_LEGACY_FIELDS,
      filter: transferFilter(filters, "transfer_date", bankIds),
      sort: "-transfer_date,-transfer_id",
      limit: TRANSFER_LIMIT,
    });
    notices.push("Transfers do not store a value date yet, so the transfer date is shown instead.");
    return { rows: rows.map((row) => mapTransfer(row, labels)), total };
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("Fund transfers are not available yet.");
    return { rows: [], total: 0 };
  }
}

async function readDirectBankCollections(
  filters: TransactionFilters,
  labels: Map<number, string>,
  glToBank: Map<number, number>,
  bankIds: number[] | null,
  notices: string[],
): Promise<ReadResult> {
  try {
    const entries = await listDirectBankCollectionEntries(glToBank);
    const rows = entries
      .filter((entry) =>
        matchesRegisterFilters(
          entry.date,
          entry.bankId,
          [entry.reference, entry.description, labels.get(entry.bankId) ?? ""].join(" "),
          filters,
          bankIds,
        ),
      )
      .map((entry) => mapDirectBankCollection(entry, labels));
    return { rows, total: rows.length };
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("Direct bank collection receipts could not be read.");
    return { rows: [], total: 0 };
  }
}

async function readGatewayPayouts(
  filters: TransactionFilters,
  labels: Map<number, string>,
  bankIds: number[] | null,
  notices: string[],
): Promise<ReadResult> {
  try {
    const payouts = await listPostedGatewayPayouts();
    const rows = payouts
      .filter((payout) =>
        matchesRegisterFilters(
          payout.payoutDate,
          payout.bankAccountId,
          [payout.payoutNo, payout.provider, payout.remarks ?? "", labels.get(payout.bankAccountId) ?? ""].join(" "),
          filters,
          bankIds,
        ),
      )
      .map((payout) => mapGatewayPayout(payout, labels));
    return { rows, total: rows.length };
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("Gateway payouts could not be read.");
    return { rows: [], total: 0 };
  }
}

function matchesRegisterFilters(
  date: string,
  bankId: number,
  searchText: string,
  filters: TransactionFilters,
  bankIds: number[] | null,
): boolean {
  if (bankIds && !bankIds.includes(bankId)) return false;
  if (filters.bankAccountId && filters.bankAccountId !== bankId) return false;
  if (filters.status && filters.status.toUpperCase() !== "POSTED") return false;
  if (filters.from && (!date || date < filters.from)) return false;
  if (filters.to && (!date || date > filters.to)) return false;
  const needle = filters.q.trim().toLowerCase();
  if (needle && !searchText.toLowerCase().includes(needle)) return false;
  return true;
}

function mapDirectBankCollection(entry: DirectBankCollectionEntry, labels: Map<number, string>): MappedRow {
  return {
    journalEntryId: null,
    requiredKeys: [],
    row: {
      key: `collection-detail-${entry.id}`,
      id: entry.id,
      kind: "DIRECT_BANK_COLLECTION",
      refNo: entry.reference,
      date: entry.date,
      valueDate: entry.date,
      accountLabel: labels.get(entry.bankId) ?? "Bank account",
      counterpartLabel: null,
      amount: entry.amount,
      fee: 0,
      direction: "IN",
      status: "POSTED",
      jeNo: null,
      jeNoLeg1: null,
      description: entry.description || null,
      canPost: false,
      missingEntryKeys: [],
    },
  };
}

function mapGatewayPayout(entry: GatewayPayoutEntry, labels: Map<number, string>): MappedRow {
  const descriptionParts = ["Gateway payout"];
  if (entry.provider) descriptionParts.push(entry.provider);
  if (entry.remarks) descriptionParts.push(entry.remarks);
  return {
    journalEntryId: null,
    requiredKeys: [],
    row: {
      key: `gateway-payout-${entry.id}`,
      id: entry.id,
      kind: "GATEWAY_PAYOUT",
      refNo: entry.payoutNo || `Payout ${entry.id}`,
      date: entry.payoutDate,
      valueDate: entry.payoutDate,
      accountLabel: labels.get(entry.bankAccountId) ?? "Bank account",
      counterpartLabel: null,
      amount: entry.netAmount,
      fee: entry.feeAmount,
      direction: "IN",
      status: "POSTED",
      jeNo: null,
      jeNoLeg1: null,
      description: descriptionParts.join(" · "),
      canPost: false,
      missingEntryKeys: [],
    },
  };
}

/** PENDING transfers still sitting in transfer-in-transit, oldest value date first. */
async function readPendingTransfers(labels: Map<number, string>, notices: string[]): Promise<MappedRow[]> {
  try {
    const { rows } = await listItems<RawRow>("bank_transfers", {
      fields: TRANSFER_FIELDS,
      filter: { status: { _eq: "PENDING" } },
      sort: "value_date",
      limit: CLEARING_LIMIT,
    });
    return rows.map((row) => mapTransfer(row, labels));
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
  }

  try {
    const { rows } = await listItems<RawRow>("bank_transfers", {
      fields: TRANSFER_LEGACY_FIELDS,
      filter: { status: { _eq: "PENDING" } },
      sort: "transfer_date",
      limit: CLEARING_LIMIT,
    });
    return rows.map((row) => mapTransfer(row, labels));
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("Transfers in clearing could not be read.");
    return [];
  }
}

function memoFilter(filters: TransactionFilters, bankIds: number[] | null): Record<string, unknown> | undefined {
  const and: Record<string, unknown>[] = [];
  if (filters.kind === "CREDIT" || filters.kind === "DEBIT" || filters.kind === "INTEREST") {
    and.push({ memo_type: { _eq: filters.kind } });
  }
  if (bankIds) and.push({ bank_account_id: { _in: bankIds } });
  if (filters.bankAccountId) and.push({ bank_account_id: { _eq: filters.bankAccountId } });
  if (filters.status) and.push({ status: { _eq: filters.status } });
  if (filters.from) and.push({ value_date: { _gte: filters.from } });
  if (filters.to) and.push({ value_date: { _lte: filters.to } });
  if (filters.q) {
    and.push({ _or: [{ ref_no: { _contains: filters.q } }, { description: { _contains: filters.q } }] });
  }
  return and.length ? { _and: and } : undefined;
}

function transferFilter(
  filters: TransactionFilters,
  dateField: string,
  bankIds: number[] | null,
): Record<string, unknown> | undefined {
  const and: Record<string, unknown>[] = [];
  if (bankIds) {
    and.push({
      _or: [{ source_bank_id: { _in: bankIds } }, { destination_bank_id: { _in: bankIds } }],
    });
  }
  if (filters.bankAccountId) {
    and.push({
      _or: [
        { source_bank_id: { _eq: filters.bankAccountId } },
        { destination_bank_id: { _eq: filters.bankAccountId } },
      ],
    });
  }
  if (filters.status) and.push({ status: { _eq: filters.status } });
  if (filters.from) and.push({ [dateField]: { _gte: filters.from } });
  if (filters.to) and.push({ [dateField]: { _lte: filters.to } });
  if (filters.q) {
    and.push({ _or: [{ transfer_no: { _contains: filters.q } }, { remarks: { _contains: filters.q } }] });
  }
  return and.length ? { _and: and } : undefined;
}

function mapMemo(raw: RawRow, labels: Map<number, string>): MappedRow {
  const stored = asString(raw.memo_type).toUpperCase();
  const kind: TransactionKind = stored === "DEBIT" ? "DEBIT" : stored === "INTEREST" ? "INTEREST" : "CREDIT";
  const valueDate = asString(raw.value_date);
  const bankId = asNumber(raw.bank_account_id);

  return {
    journalEntryId: asNumber(raw.journal_entry_id) || null,
    requiredKeys: memoEntryKeys(raw, kind),
    row: {
      key: `memo-${asNumber(raw.id)}`,
      id: asNumber(raw.id),
      kind,
      refNo: asString(raw.ref_no),
      date: valueDate,
      valueDate,
      accountLabel: labels.get(bankId) ?? "Bank account",
      counterpartLabel: null,
      amount: asNumber(raw.amount),
      fee: 0,
      direction: kind === "DEBIT" ? "OUT" : "IN",
      status: asString(raw.status).toUpperCase() || "POSTED",
      jeNo: null,
    jeNoLeg1: null,
      description: asString(raw.description) || null,
      canPost: false,
      missingEntryKeys: [],
    },
  };
}

/**
 * The mapping keys a memo's entry resolves, mirroring the builders in `events.ts`. Only the
 * memo-type keys are listed here: an account's own linked GL always resolves, and the shared
 * cash key is left to the post route, which answers with the exact key it is missing.
 */
function memoEntryKeys(raw: RawRow, kind: TransactionKind): string[] {
  if (kind === "DEBIT") return ["BANK_CHARGES_EXPENSE"];
  if (kind === "INTEREST") {
    return asNumber(raw.interest_tax) > 0 ? ["INTEREST_INCOME", "FINAL_TAX_EXPENSE"] : ["INTEREST_INCOME"];
  }
  const nature = CREDIT_NATURE_OPTIONS.find((option) => option.value === asString(raw.nature_key));
  return nature ? [nature.mappingKey] : CREDIT_NATURE_OPTIONS.map((option) => option.mappingKey);
}

function mapTransfer(raw: RawRow, labels: Map<number, string>): MappedRow {
  const sourceId = asNumber(raw.source_bank_id);
  const destinationId = asNumber(raw.destination_bank_id);
  const valueDate = asString(raw.value_date) || asString(raw.transfer_date);

  return {
    journalEntryId: asNumber(raw.journal_entry_id) || null,
    requiredKeys: transferEntryKeys(raw),
    row: {
      key: `transfer-${asNumber(raw.transfer_id)}`,
      id: asNumber(raw.transfer_id),
      kind: "TRANSFER",
      refNo: asString(raw.transfer_no),
      date: valueDate,
      valueDate,
      accountLabel: labels.get(sourceId) ?? "Bank account",
      counterpartLabel: labels.get(destinationId) ?? "Bank account",
      amount: asNumber(raw.amount),
      fee: asNumber(raw.transfer_fee),
      direction: "OUT",
      status: asString(raw.status).toUpperCase() || "PREPARED",
      jeNo: null,
    jeNoLeg1: null,
      description: asString(raw.remarks) || null,
      canPost: false,
      missingEntryKeys: [],
    },
  };
}

/** Leg 1 of a later-dated transfer and leg 2 both park money in transfer-in-transit. */
function transferEntryKeys(raw: RawRow): string[] {
  const pending = asString(raw.status).toUpperCase() === "PENDING";
  const settled = Boolean(asString(raw.settled_at));
  const sameDay = asString(raw.value_date) === asString(raw.transfer_date);
  return pending || settled || !sameDay ? ["TRANSFER_IN_TRANSIT"] : [];
}

/** A row with no resolvable entry is postable; its missing keys come from one mapping read. */
async function markPostable(rows: MappedRow[]): Promise<void> {
  const candidates = rows.filter(
    (entry) =>
      POSTABLE_TRANSACTION_KINDS.includes(entry.row.kind) &&
      entry.row.jeNo === null &&
      entry.row.status !== "REVERSED" &&
      entry.row.status !== "CANCELLED",
  );
  if (!candidates.length) return;

  const unmapped = await unmappedKeys();
  for (const entry of candidates) {
    entry.row.canPost = true;
    entry.row.missingEntryKeys = entry.requiredKeys.filter((key) => unmapped.has(key));
  }
}

/**
 * A settled transfer's `journal_entry_id` points at leg 2, so leg 1's number has to be
 * looked up by its own source ref. Without it the dialog could only say "Posted" and
 * leave the reader unable to verify the sending entry (T2).
 */
async function resolveLegOneNumbers(rows: MappedRow[]): Promise<void> {
  const settled = rows.filter(
    (entry) => entry.row.kind === "TRANSFER" && entry.row.status !== "PENDING" && entry.row.jeNo !== null,
  );
  if (!settled.length) return;

  const refs = settled.map((entry) => entry.row.refNo);
  try {
    const { rows: entries } = await listItems<{ je_no: string; source_ref: string }>("bank_journal_entries", {
      fields: ["je_no", "source_ref"],
      filter: {
        // E05 is the legacy same-day path: it posted one entry for the whole transfer, so it is
        // leg 1 as far as the dialog is concerned.
        _and: [
          { event_code: { _in: ["E05", "E06"] } },
          { source_ref: { _in: [...refs.map((ref) => `${ref}-L1`), ...refs] } },
        ],
      },
      limit: refs.length * 2,
    });
    const byRef = new Map<string, string>();
    for (const entry of entries) {
      const sourceRef = asString(entry.source_ref);
      // Legacy transfers used the bare number; `-L1` wins when both exist.
      const base = sourceRef.endsWith("-L1") ? sourceRef.slice(0, -3) : sourceRef;
      if (!byRef.has(base) || sourceRef.endsWith("-L1")) byRef.set(base, asString(entry.je_no));
    }
    for (const entry of settled) entry.row.jeNoLeg1 = byRef.get(entry.row.refNo) ?? null;
  } catch (error) {
    // Only the leg-1 link is lost; the page still renders.
    if (!(error instanceof DirectusError)) throw error;
    console.warn(`[cash-bank-transactions] leg-1 entry numbers unavailable: ${error.status}`);
  }
}

/** Loads the covered collection lines for the gateway payout rows on this page. */
async function attachPayoutItems(rows: MappedRow[]): Promise<void> {
  const payoutRows = rows.filter((entry) => entry.row.kind === "GATEWAY_PAYOUT");
  if (!payoutRows.length) return;

  try {
    const itemsByPayout = await resolvePayoutItems(payoutRows.map((entry) => entry.row.id));
    for (const entry of payoutRows) {
      entry.row.payoutItems = itemsByPayout.get(entry.row.id) ?? [];
    }
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    console.warn(`[cash-bank-transactions] gateway payout items unavailable: ${error.status}`);
  }
}

/** Replaces the stored journal-entry ids with the entry numbers the list shows. */
async function resolveJeNumbers(rows: MappedRow[]): Promise<void> {
  const ids = [...new Set(rows.map((entry) => entry.journalEntryId).filter((id): id is number => id !== null))];
  if (!ids.length) return;

  try {
    const { rows: entries } = await listItems<{ id: number; je_no: string }>("bank_journal_entries", {
      fields: JE_FIELDS,
      filter: { id: { _in: ids } },
      limit: ids.length,
    });
    const byId = new Map(entries.map((entry) => [asNumber(entry.id), asString(entry.je_no)]));
    for (const entry of rows) {
      if (entry.journalEntryId !== null) entry.row.jeNo = byId.get(entry.journalEntryId) ?? null;
    }
  } catch (error) {
    // A missing number only costs the JE column, not the page.
    if (!(error instanceof DirectusError)) throw error;
    console.warn(`[cash-bank-transactions] journal numbers unavailable: ${error.status}`);
  }
}
