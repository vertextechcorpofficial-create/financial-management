import "server-only";

import type { PayoutItemSummary } from "../types";
import { asNumber, asNumberOrNull, asString, DirectusError, listItems, roundMoney } from "./directus";

/**
 * Collection receipts and gateway payouts that reach a bank account without a
 * `bank_memos` / `bank_transfers` row.
 *
 * Direct-bank tender lines live in `collection_details` with `payment_method` 3, 6 or 9 and
 * `type` holding the bank account's GL `coa_id`; they are booked once the parent `collection`
 * is posted and not cancelled. Gateway payouts are written by the ERP to
 * `bank_gateway_payouts` when a payment gateway settles collected funds into a bank account.
 */

export const DIRECT_BANK_PAYMENT_METHOD_IDS = [3, 6, 9] as const;
export const GATEWAY_PAYMENT_METHOD_IDS = [2, 5] as const;

const PAYMENT_METHOD_LABELS: Record<number, string> = {
  2: "Credit Card",
  3: "Bank Transfer",
  5: "Online Payment",
  6: "Wire Transfer",
  9: "Online Banking",
};

export function paymentMethodLabel(methodId: number): string {
  return PAYMENT_METHOD_LABELS[methodId] ?? `Payment method ${methodId}`;
}

/**
 * Directus may hand MySQL BIT/tinyint columns back as booleans, numbers, strings, a Buffer
 * object or an array; plain truthiness reads a zero-byte Buffer as true.
 */
export function asFlag(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "1" || normalized === "true";
  }
  if (typeof value === "object") {
    const buffered = value as { type?: unknown; data?: unknown };
    if (buffered.type === "Buffer" && Array.isArray(buffered.data)) {
      return buffered.data.some((byte) => Number(byte) !== 0);
    }
    if (Array.isArray(value)) return value.some((item) => Number(item) !== 0);
  }
  return false;
}

/** Stored stamps are PHT wall clock; keep the calendar date without shifting the zone. */
export function dateOnly(value: unknown): string {
  const raw = asString(value);
  if (!raw) return "";
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return match ? match[1] : "";
}

/** Cashiering writes its internal temp id into `collection_details.remarks`; never show it as a note. */
export function readableRemarks(value: unknown): string {
  const raw = asString(value);
  if (!raw) return "";
  if (/^(chk|adj|ewt)-/i.test(raw)) return "";
  if (raw.toUpperCase() === "CASH_SUMMARY") return "";
  return raw;
}

export interface CollectionHeaderRow {
  id: number;
  collection_date: string | null;
  date_posted?: string | null;
  collection_receipt_no: string | null;
  docNo: string | null;
  isPosted: unknown;
  isCancelled: unknown;
}

const COLLECTION_FIELDS = [
  "id",
  "collection_date",
  "date_posted",
  "collection_receipt_no",
  "docNo",
  "isPosted",
  "isCancelled",
];

const COLLECTION_FIELDS_WITHOUT_POSTED = [
  "id",
  "collection_date",
  "collection_receipt_no",
  "docNo",
  "isPosted",
  "isCancelled",
];

/** Posted, non-cancelled collection headers by id, read in chunks Directus accepts. */
export async function loadPostedCollections(collectionIds: number[]): Promise<Map<number, CollectionHeaderRow>> {
  const unique = [...new Set(collectionIds.filter((id) => Number.isInteger(id) && id > 0))];
  const byId = new Map<number, CollectionHeaderRow>();
  let includePostedDate = true;

  for (let start = 0; start < unique.length; start += 200) {
    const chunk = unique.slice(start, start + 200);
    let rows: CollectionHeaderRow[];
    try {
      ({ rows } = await listItems<CollectionHeaderRow>("collection", {
        fields: includePostedDate ? COLLECTION_FIELDS : COLLECTION_FIELDS_WITHOUT_POSTED,
        filter: { id: { _in: chunk } },
        limit: chunk.length,
      }));
    } catch (error) {
      if (!(error instanceof DirectusError) || !includePostedDate) throw error;
      includePostedDate = false;
      ({ rows } = await listItems<CollectionHeaderRow>("collection", {
        fields: COLLECTION_FIELDS_WITHOUT_POSTED,
        filter: { id: { _in: chunk } },
        limit: chunk.length,
      }));
    }
    for (const row of rows) {
      if (asFlag(row.isPosted) && !asFlag(row.isCancelled)) byId.set(asNumber(row.id), row);
    }
  }

  return byId;
}

export interface DirectBankCollectionEntry {
  id: number;
  collectionId: number;
  bankId: number;
  paymentMethodId: number;
  methodLabel: string;
  date: string;
  reference: string;
  description: string;
  amount: number;
  customerCode: string | null;
}

type DirectBankDetailRow = {
  id: number | string | null;
  collection_id: number | string | null;
  type: number | string | null;
  payment_method: number | string | null;
  check_no: string | null;
  amount: number | string | null;
  remarks: string | null;
  customer_code: string | null;
};

type PreparedDetail = {
  id: number;
  collectionId: number;
  bankId: number;
  paymentMethodId: number;
  checkNo: string;
  remarks: string;
  customerCode: string | null;
  amount: number;
};

export async function listDirectBankCollectionEntries(
  glToBankId: Map<number, number>,
): Promise<DirectBankCollectionEntry[]> {
  if (!glToBankId.size) return [];

  const { rows } = await listItems<DirectBankDetailRow>("collection_details", {
    fields: ["id", "collection_id", "type", "payment_method", "check_no", "amount", "remarks", "customer_code"],
    filter: { payment_method: { _in: [...DIRECT_BANK_PAYMENT_METHOD_IDS] } },
    sort: "-id",
    limit: 1000,
  });

  const prepared: PreparedDetail[] = [];
  for (const row of rows) {
    const collectionId = asNumber(row.collection_id);
    const bankId = glToBankId.get(asNumber(row.type));
    const paymentMethodId = asNumber(row.payment_method);
    if (!collectionId || !bankId || !(DIRECT_BANK_PAYMENT_METHOD_IDS as readonly number[]).includes(paymentMethodId)) {
      continue;
    }
    const amount = roundMoney(Math.abs(asNumber(row.amount)));
    if (amount <= 0) continue;
    prepared.push({
      id: asNumber(row.id),
      collectionId,
      bankId,
      paymentMethodId,
      checkNo: asString(row.check_no),
      remarks: readableRemarks(row.remarks),
      customerCode: asString(row.customer_code) || null,
      amount,
    });
  }
  if (!prepared.length) return [];

  const collections = await loadPostedCollections(prepared.map((item) => item.collectionId));
  const entries: DirectBankCollectionEntry[] = [];

  for (const item of prepared) {
    const collection = collections.get(item.collectionId);
    if (!collection) continue;

    const receiptNo = asString(collection.collection_receipt_no) || asString(collection.docNo);
    const methodLabel = paymentMethodLabel(item.paymentMethodId);
    const date = dateOnly(collection.collection_date) || dateOnly(collection.date_posted);
    const reference =
      item.checkNo || receiptNo || item.remarks || `Collection detail ${item.id}`;
    const descriptionParts = [methodLabel];
    if (receiptNo) descriptionParts.push(`Receipt ${receiptNo}`);
    if (item.customerCode) descriptionParts.push(item.customerCode);
    if (item.remarks) descriptionParts.push(item.remarks);

    entries.push({
      id: item.id,
      collectionId: item.collectionId,
      bankId: item.bankId,
      paymentMethodId: item.paymentMethodId,
      methodLabel,
      date,
      reference,
      description: descriptionParts.join(" · "),
      amount: item.amount,
      customerCode: item.customerCode,
    });
  }

  return entries;
}

export interface GatewayPayoutEntry {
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
}

type GatewayPayoutRow = {
  id?: unknown;
  payout_no?: unknown;
  provider?: unknown;
  payment_method_id?: unknown;
  bank_account_id?: unknown;
  payout_date?: unknown;
  gross_amount?: unknown;
  fee_amount?: unknown;
  net_amount?: unknown;
  status?: unknown;
  journal_entry_id?: unknown;
  remarks?: unknown;
};

export const GATEWAY_PAYOUT_FIELDS = [
  "id",
  "payout_no",
  "provider",
  "payment_method_id",
  "bank_account_id",
  "payout_date",
  "gross_amount",
  "fee_amount",
  "net_amount",
  "status",
  "journal_entry_id",
  "remarks",
];

export function mapGatewayPayoutRow(row: GatewayPayoutRow): GatewayPayoutEntry {
  const grossAmount = roundMoney(asNumber(row.gross_amount));
  const feeAmount = roundMoney(asNumber(row.fee_amount));
  const netStored = asNumberOrNull(row.net_amount);
  const paymentMethodId = asNumberOrNull(row.payment_method_id);
  return {
    id: asNumber(row.id),
    payoutNo: asString(row.payout_no),
    provider: asString(row.provider),
    paymentMethodId,
    bankAccountId: asNumber(row.bank_account_id),
    payoutDate: dateOnly(row.payout_date),
    grossAmount,
    feeAmount,
    netAmount: roundMoney(netStored ?? grossAmount - feeAmount),
    status: asString(row.status).toUpperCase(),
    journalEntryId: asNumberOrNull(row.journal_entry_id),
    remarks: asString(row.remarks) || null,
  };
}

/** All posted gateway payouts; cancelled or unposted rows never touch a bank balance. */
export async function listPostedGatewayPayouts(): Promise<GatewayPayoutEntry[]> {
  const { rows } = await listItems<GatewayPayoutRow>("bank_gateway_payouts", {
    fields: GATEWAY_PAYOUT_FIELDS,
    sort: "-payout_date,-id",
    limit: 1000,
  });
  return rows
    .map(mapGatewayPayoutRow)
    .filter((payout) => payout.id > 0 && payout.bankAccountId > 0 && payout.status === "POSTED");
}

type PayoutItemRow = {
  id: number | string | null;
  payout_id: number | string | null;
  collection_invoice_id: number | string | null;
  collection_detail_id: number | string | null;
  gross_amount: number | string | null;
};

export const PAYOUT_ITEM_FIELDS = [
  "id",
  "payout_id",
  "collection_invoice_id",
  "collection_detail_id",
  "gross_amount",
];

function chunk<T>(values: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < values.length; index += size) groups.push(values.slice(index, index + size));
  return groups;
}

/** Covered collection payment lines per payout, resolved to readable references for the detail dialog. */
export async function resolvePayoutItems(payoutIds: number[]): Promise<Map<number, PayoutItemSummary[]>> {
  const unique = [...new Set(payoutIds.filter((id) => Number.isInteger(id) && id > 0))];
  const grouped = new Map<number, PayoutItemSummary[]>();
  if (!unique.length) return grouped;

  const { rows } = await listItems<PayoutItemRow>("bank_gateway_payout_items", {
    fields: PAYOUT_ITEM_FIELDS,
    filter: { payout_id: { _in: unique } },
    sort: "id",
    limit: -1,
  });
  if (!rows.length) return grouped;

  const detailIds = [...new Set(rows.map((row) => asNumber(row.collection_detail_id)).filter((id) => id > 0))];
  const invoiceIds = [...new Set(rows.map((row) => asNumber(row.collection_invoice_id)).filter((id) => id > 0))];

  const detailRefs = new Map<number, string>();
  for (const ids of chunk(detailIds, 200)) {
    const { rows: details } = await listItems<{ id: number; check_no: string | null; remarks: string | null }>(
      "collection_details",
      {
        fields: ["id", "check_no", "remarks"],
        filter: { id: { _in: ids } },
        limit: ids.length,
      },
    );
    for (const detail of details) {
      const ref = asString(detail.check_no) || asString(detail.remarks);
      if (ref) detailRefs.set(asNumber(detail.id), ref);
    }
  }

  const invoiceRefs = new Map<number, string>();
  const invoiceIdsToFetch: number[] = [];
  for (const ids of chunk(invoiceIds, 200)) {
    const { rows: invoices } = await listItems<{ id: number; invoice_id: number | null }>("collection_invoices", {
      fields: ["id", "invoice_id"],
      filter: { id: { _in: ids } },
      limit: ids.length,
    });
    for (const invoice of invoices) {
      const id = asNumber(invoice.id);
      const salesInvoiceId = asNumber(invoice.invoice_id);
      if (salesInvoiceId > 0) invoiceIdsToFetch.push(salesInvoiceId);
      invoiceRefs.set(id, salesInvoiceId > 0 ? `Invoice #${salesInvoiceId}` : `Collection invoice #${id}`);
    }
  }

  const invoiceNumbers = new Map<number, string>();
  for (const ids of chunk([...new Set(invoiceIdsToFetch)], 200)) {
    const { rows: invoices } = await listItems<{ invoice_id: number; invoice_no: string | null }>("sales_invoice", {
      fields: ["invoice_id", "invoice_no"],
      filter: { invoice_id: { _in: ids } },
      limit: ids.length,
    }).catch((error: unknown) => {
      if (error instanceof DirectusError) return { rows: [] as { invoice_id: number; invoice_no: string | null }[] };
      throw error;
    });
    for (const invoice of invoices) {
      const number = asString(invoice.invoice_no);
      if (number) invoiceNumbers.set(asNumber(invoice.invoice_id), number);
    }
  }

  for (const row of rows) {
    const payoutId = asNumber(row.payout_id);
    const collectionDetailId = asNumber(row.collection_detail_id) || null;
    const collectionInvoiceId = asNumber(row.collection_invoice_id) || null;
    let reference = collectionDetailId ? detailRefs.get(collectionDetailId) ?? `Collection detail #${collectionDetailId}` : null;
    if (!reference && collectionInvoiceId) {
      const invoiceRef = invoiceRefs.get(collectionInvoiceId) ?? `Collection invoice #${collectionInvoiceId}`;
      const match = /^Invoice #(\d+)$/.exec(invoiceRef);
      const resolvedNumber = match ? invoiceNumbers.get(Number(match[1])) : undefined;
      reference = resolvedNumber ? `Invoice ${resolvedNumber}` : invoiceRef;
    }
    if (!reference && !collectionDetailId && !collectionInvoiceId) continue;

    const item: PayoutItemSummary = {
      id: asNumber(row.id),
      collectionInvoiceId,
      collectionDetailId,
      grossAmount: roundMoney(asNumber(row.gross_amount)),
      reference,
    };
    const current = grouped.get(payoutId) ?? [];
    current.push(item);
    grouped.set(payoutId, current);
  }

  return grouped;
}
