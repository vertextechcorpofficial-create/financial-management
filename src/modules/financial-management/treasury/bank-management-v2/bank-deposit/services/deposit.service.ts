import "server-only";

import type {
  DepositSlip,
  DepositSlipDetail,
  DepositSlipItem,
  JournalEntryDraft,
  ResolvedJournalEntry,
  UndepositedAsset,
} from "../types";
import { daysSince, phtDisplayStamp, phtStamp, phtToday } from "../pht";
import { postJournalEntry, PostingBlockedError, resolveJournalEntry, reverseJournalEntry } from "./gl.service";
import {
  DirectusError,
  asBoolean,
  asNumber,
  asString,
  createItem,
  deleteItem,
  listItems,
  roundMoney,
  updateItem,
} from "./directus";
import { depositCancelEntry, depositCashEntry, receivedCheckEntry } from "../events";

/**
 * Bank Deposit reads and writes.
 *
 * Deposit slips already exist as `bank_deposit` + `bank_deposit_details`, and the
 * money waiting to be deposited is the physical cash and check tender rows in
 * `collection_details` for posted collections. The only new rows are the checks
 * created per deposited check, which feed Check & Clearing.
 */

const CASH = 1;
const CHECK = 4;

const COLLECTION_FIELDS = ["id", "collection_date", "collection_receipt_no", "docNo", "isPosted", "isCancelled"];
const SLIP_FIELDS = [
  "id",
  "deposit_no",
  "deposit_date",
  "target_bank_id",
  "total_cash",
  "total_checks",
  "status",
  "prepared_by",
  "date_prepared",
  "deposit_reference_no",
  "cleared_at",
  "cleared_by",
  "remarks",
];
const ACCOUNT_FIELDS = ["bank_id", "bank_name", "account_number", "account_name"];

type SlipRow = {
  id: number;
  deposit_no: string;
  deposit_date: string;
  target_bank_id: number | null;
  total_cash: number | string | null;
  total_checks: number | string | null;
  status: string;
  prepared_by: string | null;
  date_prepared: string;
  deposit_reference_no: string | null;
  cleared_at: string | null;
  cleared_by: string | null;
  remarks: string | null;
};

export type DepositAccount = {
  bankId: number;
  /** Kept for the slips' one-line bank column; pickers use the two halves below. */
  label: string;
  bankName: string | null;
  accountNumber: string | null;
  glCoaId: number | null;
  glCode: string | null;
  glTitle: string | null;
  /** The account has no linked GL, so E07 falls back to the shared CASH_IN_BANK mapping. */
  glFallback: boolean;
};

type AccountRow = {
  bank_id: number;
  bank_name: string | null;
  account_number: string | null;
  account_name: string | null;
  gl_coa_id: number | null;
};
type CoaRow = { coa_id: number; gl_code: string | null; account_title: string | null };

function accountLabel(row: AccountRow): string {
  return [row.bank_name, row.account_number].filter(Boolean).join(" · ") || `Account ${row.bank_id}`;
}

/** The two halves of the label, so a picker can show the name over its number instead of one clipped string. */
function accountParts(row: AccountRow): { bankName: string | null; accountNumber: string | null } {
  return {
    bankName: asString(row.bank_name).trim() || null,
    accountNumber: asString(row.account_number).trim() || null,
  };
}

function toDepositAccount(row: AccountRow, coa: Map<number, CoaRow>): DepositAccount {
  const glCoaId = row.gl_coa_id == null ? null : Number(row.gl_coa_id);
  const linked = glCoaId == null ? null : coa.get(glCoaId) ?? null;
  return {
    bankId: Number(row.bank_id),
    label: accountLabel(row),
    ...accountParts(row),
    glCoaId,
    glCode: linked?.gl_code ?? null,
    glTitle: linked?.account_title ?? null,
    glFallback: glCoaId == null,
  };
}

async function loadAccounts(): Promise<Map<number, DepositAccount>> {
  const [{ rows: accounts }, { rows: coa }] = await Promise.all([
    listItems<AccountRow>("bank_accounts", { fields: [...ACCOUNT_FIELDS, "gl_coa_id"], limit: 500 }),
    listItems<CoaRow>("chart_of_accounts", { fields: ["coa_id", "gl_code", "account_title"], limit: 500 }),
  ]);
  const coaById = new Map(coa.map((row) => [Number(row.coa_id), row]));
  return new Map(accounts.map((row) => [Number(row.bank_id), toDepositAccount(row, coaById)]));
}

/** One account with its linked GL, for the E07 preview and posting path. */
export async function loadDepositAccount(bankId: number): Promise<DepositAccount | null> {
  const { rows } = await listItems<AccountRow>("bank_accounts", {
    fields: [...ACCOUNT_FIELDS, "gl_coa_id"],
    filter: { bank_id: { _eq: bankId } },
    limit: 1,
  });
  const row = rows[0];
  if (!row) return null;
  const glCoaId = row.gl_coa_id == null ? null : Number(row.gl_coa_id);
  const coa = glCoaId == null ? [] : (await listItems<CoaRow>("chart_of_accounts", {
    fields: ["coa_id", "gl_code", "account_title"],
    filter: { coa_id: { _eq: glCoaId } },
    limit: 1,
  })).rows;
  return toDepositAccount(row, new Map(coa.map((item) => [Number(item.coa_id), item])));
}

function isTruthyFlag(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "1" || value.toLowerCase() === "true";
  // MySQL tinyint(1) columns arrive as `{"type":"Buffer","data":[1]}` through this Directus
  // instance; comparing that object to `true` silently turned every posted collection into
  // "Not posted" (QA-06).
  if (typeof value === "object") {
    const buffered = value as { type?: unknown; data?: unknown };
    if (buffered.type === "Buffer" && Array.isArray(buffered.data)) {
      return buffered.data.some((byte) => Number(byte) !== 0);
    }
    if (Array.isArray(value)) return value.some((item) => Number(item) !== 0);
  }
  return false;
}

/**
 * `collection_details` stores only a customer code. The name lives in `customer`
 * (`customer_code` → `customer_name`), so the queue is readable without a second screen.
 */
async function loadCustomerNames(codes: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(codes.filter(Boolean))];
  if (!unique.length) return new Map();
  const { rows } = await listItems<{ customer_code: string; customer_name: string | null }>("customer", {
    fields: ["customer_code", "customer_name"],
    filter: { customer_code: { _in: unique } },
    limit: 800,
  });
  return new Map(
    rows.filter((row) => asString(row.customer_name)).map((row) => [String(row.customer_code), asString(row.customer_name)]),
  );
}

/** Document numbers for rows that vanished from the queue, so a failure names them. */
async function describeMissing(ids: number[]): Promise<string> {
  if (!ids.length) return "the selected rows";
  try {
    const [{ rows: settlements }, { rows: details }] = await Promise.all([
      listItems<{ id: number; collection_id: number | null }>("collection_invoices", {
        fields: ["id", "collection_id"],
        filter: { id: { _in: ids } },
        limit: 200,
      }),
      listItems<{ id: number; collection_id: number | null }>("collection_details", {
        fields: ["id", "collection_id"],
        filter: { id: { _in: ids } },
        limit: 200,
      }),
    ]);
    const matched = [...settlements, ...details];
    const collections = [...new Set(matched.map((row) => Number(row.collection_id)).filter(Boolean))];
    const { rows } = collections.length
      ? await listItems<{ id: number; collection_receipt_no: string | null; docNo: string | null }>("collection", {
          fields: ["id", "collection_receipt_no", "docNo"],
          filter: { id: { _in: collections } },
          limit: 200,
        })
      : { rows: [] };
    const byId = new Map(rows.map((row) => [Number(row.id), row.collection_receipt_no || row.docNo]));
    const labels: string[] = [];
    const seen = new Set<string>();
    for (const row of matched) {
      const label = byId.get(Number(row.collection_id)) ?? `settlement #${row.id}`;
      if (label && !seen.has(label)) {
        seen.add(label);
        labels.push(label);
      }
    }
    const matchedIds = new Set(matched.map((row) => Number(row.id)));
    for (const id of ids.filter((value) => !matchedIds.has(value))) {
      labels.push(`item #${id}`);
    }
    return labels.length ? labels.join(", ") : "the selected rows";
  } catch {
    return ids.map((id) => `item #${id}`).join(", ");
  }
}

/** Invoice number and customer for a settlement row: `collection_invoices.invoice_id` is the key. */
async function loadInvoices(
  invoiceIds: number[],
): Promise<Map<number, { invoiceNo: string | null; customerCode: string | null }>> {
  const unique = [...new Set(invoiceIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (!unique.length) return new Map();
  const { rows } = await listItems<{ invoice_id: number; invoice_no: string | null; customer_code: string | null }>(
    "sales_invoice",
    { fields: ["invoice_id", "invoice_no", "customer_code"], filter: { invoice_id: { _in: unique } }, limit: 800 },
  );
  return new Map(
    rows.map((row) => [
      Number(row.invoice_id),
      { invoiceNo: row.invoice_no ?? null, customerCode: asString(row.customer_code) || null },
    ]),
  );
}

const COLLECTION_DETAIL_TENDER_BALANCE_TYPE = 2;
const OVERAGE_BALANCE_TYPE = 1;
const WITHHOLDING_METHOD_ID = 10;

type TenderDetailRow = {
  id: number;
  collection_id: number | null;
  invoice_id: number | null;
  customer_code: string | null;
  amount: number | string | null;
  remarks: string | null;
  balance_type_id: number | null;
  payment_method: number | string | null;
  check_no: string | null;
  chequeDate: string | null;
  bank: number | string | null;
};

type OverageDetailRow = {
  id: number;
  collection_id: number | null;
  invoice_id: number | null;
  customer_code: string | null;
  amount: number | string | null;
  remarks: string | null;
  balance_type_id: number | null;
  payment_method: number | string | null;
  bank: number | string | null;
  check_no: string | null;
  chequeDate: string | null;
};

type CollectionInvoiceAllocationRow = {
  id: number;
  collection_id: number | null;
  invoice_id: number | null;
  amount: number | string | null;
  type: string | null;
  source_temp_id: string | null;
};

type CollectionHeaderRow = {
  id: number;
  collection_date: string | null;
  collection_receipt_no: string | null;
  docNo: string | null;
  isPosted: unknown;
  isCancelled: unknown;
};

type CollectionAssetType = "CASH" | "CHECK";

function isAdjustmentRemarks(remarks: string | null): boolean {
  const normalized = asString(remarks).toLowerCase();
  return normalized.startsWith("adj") || normalized.startsWith("ewt-") || normalized.startsWith("return-");
}

function isCheckTenderDetail(row: { payment_method?: number | string | null; remarks?: string | null }): boolean {
  const method = row.payment_method == null ? null : Number(row.payment_method);
  if (method == null || !Number.isFinite(method) || method === CASH || method === WITHHOLDING_METHOD_ID) return false;
  return method === CHECK || /^chk-/i.test(asString(row.remarks));
}

function isPhysicalTenderDetail(row: TenderDetailRow): boolean {
  if (Number(row.balance_type_id) !== COLLECTION_DETAIL_TENDER_BALANCE_TYPE) return false;
  const method = row.payment_method == null ? null : Number(row.payment_method);
  if (method == null || !Number.isFinite(method) || method === WITHHOLDING_METHOD_ID) return false;
  if (isAdjustmentRemarks(row.remarks)) return false;
  return method === CASH || isCheckTenderDetail(row);
}

function detailSourceKeys(row: { id: number; payment_method?: number | string | null; remarks?: string | null }): string[] {
  const keys = new Set<string>();
  const remarks = asString(row.remarks);
  if (remarks) keys.add(remarks);
  keys.add(`chk-db-${row.id}`);
  keys.add(`collection-detail-${row.id}`);
  if (Number(row.payment_method) === CASH) keys.add("CASH_SUMMARY");
  return [...keys];
}

/**
 * `collection_details.remarks` for overages carries the settlement source after
 * `adj-overage:<invoiceId>:`. Checks use a `chk-...` temp id; cash uses `CASH_SUMMARY`.
 */
function parseOverageSource(remarks: string | null): string | null {
  const match = /^adj-overage:[^:]+:(.+)$/i.exec(asString(remarks).trim());
  return match ? match[1].trim() : null;
}

function parseOverageType(remarks: string | null): CollectionAssetType | null {
  const sourceId = parseOverageSource(remarks);
  if (!sourceId) return null;
  if (/^chk-/i.test(sourceId)) return "CHECK";
  if (/^cash_summary$/i.test(sourceId)) return "CASH";
  return null;
}

/** Historical slip lines linked to overage detail rows keep their overage labels. */
function overageTypeLabel(type: CollectionAssetType | null): string {
  if (type === "CHECK") return "Check Overage";
  if (type === "CASH") return "Cash Overage";
  return "Overage";
}

function formatInvoiceTypeLabel(rawType: string): string {
  const cleaned = rawType.trim();
  if (!cleaned) return "Cash";
  const upper = cleaned.toUpperCase();
  if (upper === "CASH") return "Cash";
  if (upper === "CHECK" || upper === "CHEQUE") return "Check";
  if (upper === "GCASH") return "GCash";
  if (upper === "EWT") return "EWT";
  if (cleaned !== upper) return cleaned;
  return cleaned
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function isCheckType(rawType: string): boolean {
  return /check|cheque/i.test(rawType);
}

function cleanCustomerCode(raw: unknown): string | null {
  const value = asString(raw).trim();
  return value && value !== "0" ? value : null;
}

function chunksOf<T>(values: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let start = 0; start < values.length; start += size) groups.push(values.slice(start, start + size));
  return groups;
}

/**
 * Undeposited money is the physical cash and check tenders in `collection_details`
 * for posted, dated, non-cancelled collections. Each tender row already holds the
 * full counted cash or full check amount, including any invoice overage recorded
 * as a separate `adj-overage` adjustment, so overage rows never enter this queue.
 * Foreign tenders (cards, gateways, direct-bank transfers, EWT) and adjustment
 * rows are ignored. Links already on a deposit slip reduce or remove the tender,
 * including legacy slips linked through `collection_invoices`.
 */
export async function listUndepositedAssets(): Promise<UndepositedAsset[]> {
  const [{ rows: detailRows }, { rows: overageRows }, { rows: links }, checkResult] = await Promise.all([
    listItems<TenderDetailRow>("collection_details", {
      fields: [
        "id", "collection_id", "invoice_id", "customer_code", "amount",
        "remarks", "balance_type_id", "payment_method", "check_no", "chequeDate", "bank",
      ],
      filter: {
        balance_type_id: { _eq: COLLECTION_DETAIL_TENDER_BALANCE_TYPE },
        payment_method: { _nnull: true },
      },
      sort: "id",
      limit: 2000,
    }),
    listItems<OverageDetailRow>("collection_details", {
      fields: [
        "id", "collection_id", "invoice_id", "customer_code", "amount", "remarks",
        "balance_type_id", "payment_method", "bank", "check_no", "chequeDate",
      ],
      filter: {
        balance_type_id: { _eq: OVERAGE_BALANCE_TYPE },
        remarks: { _icontains: "adj-overage:" },
      },
      sort: "id",
      limit: 2000,
    }),
    listItems<{
      collection_invoice_id: number | null;
      collection_detail_id: number | null;
      payment_method: number | null;
      amount: number | string | null;
    }>("bank_deposit_details", {
      fields: ["collection_invoice_id", "collection_detail_id", "payment_method", "amount"],
      limit: 2000,
    }),
    listItems<{
      check_no: string | null;
      source_ref: string | null;
      drawee_bank: string | null;
      check_date: string | null;
    }>("bank_checks", {
      fields: ["check_no", "source_ref", "drawee_bank", "check_date"],
      filter: { direction: { _eq: "RECEIVED" }, status: { _neq: "CANCELLED" } },
      limit: 800,
    }).catch(() => ({
      rows: [] as {
        check_no: string | null;
        source_ref: string | null;
        drawee_bank: string | null;
        check_date: string | null;
      }[],
    })),
  ]);

  const tenderDetails = detailRows.filter(isPhysicalTenderDetail);
  if (!tenderDetails.length) return [];

  const collectionIds = [...new Set(tenderDetails.map((row) => Number(row.collection_id ?? 0)).filter((id) => id > 0))];
  const collectionById = new Map<number, CollectionHeaderRow>();
  for (const batch of chunksOf(collectionIds, 200)) {
    const { rows } = await listItems<CollectionHeaderRow>("collection", {
      fields: COLLECTION_FIELDS,
      filter: { id: { _in: batch } },
      limit: batch.length,
    });
    for (const row of rows) collectionById.set(Number(row.id), row);
  }

  const postedDetails = tenderDetails.filter((detail) => {
    const parent = detail.collection_id == null ? undefined : collectionById.get(Number(detail.collection_id));
    return Boolean(
      parent
      && isTruthyFlag(parent.isPosted)
      && !isTruthyFlag(parent.isCancelled)
      && parent.collection_date !== null,
    );
  });
  if (!postedDetails.length) return [];

  const postedCollectionIds = [
    ...new Set(postedDetails.map((row) => Number(row.collection_id ?? 0)).filter((id) => id > 0)),
  ];
  const invoicesByCollection = new Map<number, CollectionInvoiceAllocationRow[]>();
  for (const batch of chunksOf(postedCollectionIds, 100)) {
    for (let page = 1; ; page++) {
      const { rows, total } = await listItems<CollectionInvoiceAllocationRow>("collection_invoices", {
        fields: ["id", "collection_id", "invoice_id", "amount", "type", "source_temp_id"],
        filter: { collection_id: { _in: batch } },
        sort: "id",
        limit: 200,
        page,
      });
      for (const row of rows) {
        const collectionId = Number(row.collection_id ?? 0);
        const bucket = invoicesByCollection.get(collectionId) ?? [];
        bucket.push(row);
        invoicesByCollection.set(collectionId, bucket);
      }
      if (page * 200 >= total || rows.length === 0) break;
    }
  }

  const detailBySourceKey = new Map<string, TenderDetailRow>();
  const postedDetailIdSet = new Set<number>();
  for (const detail of postedDetails) {
    const detailId = Number(detail.id);
    postedDetailIdSet.add(detailId);
    const collectionId = Number(detail.collection_id ?? 0);
    for (const key of detailSourceKeys(detail)) {
      const lookupKey = `${collectionId}:${key}`;
      if (!detailBySourceKey.has(lookupKey)) detailBySourceKey.set(lookupKey, detail);
    }
  }

  const overageById = new Map(overageRows.map((row) => [Number(row.id), row]));
  const unmatchedDetailIds = [
    ...new Set(links
      .map((link) => Number(link.collection_detail_id ?? 0))
      .filter((id) => id > 0 && !postedDetailIdSet.has(id) && !overageById.has(id))),
  ];
  const orphanDetailById = new Map<number, { collection_id: number | null; payment_method: number | null }>();
  for (const batch of chunksOf(unmatchedDetailIds, 200)) {
    const { rows } = await listItems<{ id: number; collection_id: number | null; payment_method: number | null }>(
      "collection_details",
      { fields: ["id", "collection_id", "payment_method"], filter: { id: { _in: batch } }, limit: batch.length },
    );
    for (const row of rows) {
      orphanDetailById.set(Number(row.id), {
        collection_id: row.collection_id == null ? null : Number(row.collection_id),
        payment_method: row.payment_method == null ? null : Number(row.payment_method),
      });
    }
  }
  const cashDetailByCollection = new Map<number, TenderDetailRow>();
  for (const detail of postedDetails) {
    if (Number(detail.payment_method) !== CASH || detail.collection_id == null) continue;
    const collectionId = Number(detail.collection_id);
    if (!cashDetailByCollection.has(collectionId)) cashDetailByCollection.set(collectionId, detail);
  }
  const linkedInvoiceIds = [
    ...new Set(links.map((link) => Number(link.collection_invoice_id ?? 0)).filter((id) => id > 0)),
  ];
  const linkedInvoiceById = new Map<number, { collection_id: number; source_temp_id: string | null }>();
  for (const batch of chunksOf(linkedInvoiceIds, 200)) {
    const { rows } = await listItems<{ id: number; collection_id: number | null; source_temp_id: string | null }>(
      "collection_invoices",
      { fields: ["id", "collection_id", "source_temp_id"], filter: { id: { _in: batch } }, limit: batch.length },
    );
    for (const row of rows) {
      linkedInvoiceById.set(Number(row.id), {
        collection_id: Number(row.collection_id ?? 0),
        source_temp_id: row.source_temp_id ?? null,
      });
    }
  }

  const directLinkedDetailIds = new Set<number>();
  const depositedByDetailId = new Map<number, number>();
  const addDeposited = (detailId: number, amount: number) => {
    if (amount <= 0) return;
    depositedByDetailId.set(detailId, roundMoney((depositedByDetailId.get(detailId) ?? 0) + amount));
  };
  for (const link of links) {
    const linkAmount = Math.abs(asNumber(link.amount));
    const detailId = Number(link.collection_detail_id ?? 0);
    const invoiceId = Number(link.collection_invoice_id ?? 0);

    if (detailId > 0 && postedDetailIdSet.has(detailId)) {
      directLinkedDetailIds.add(detailId);
      continue;
    }
    if (detailId > 0 && overageById.has(detailId)) {
      const overage = overageById.get(detailId);
      const source = overage ? parseOverageSource(overage.remarks) : null;
      const target = source && overage
        ? detailBySourceKey.get(`${Number(overage.collection_id ?? 0)}:${source}`)
        : undefined;
      if (target) addDeposited(Number(target.id), linkAmount);
    }
    if (detailId > 0 && !postedDetailIdSet.has(detailId) && !overageById.has(detailId)) {
      // Legacy slips sometimes linked an adjustment detail as a cash line; reduce
      // that collection's cash tender so it is not offered again.
      const orphan = orphanDetailById.get(detailId);
      const method = orphan?.payment_method ?? (link.payment_method == null ? null : Number(link.payment_method));
      if (orphan && method === CASH && linkAmount > 0) {
        const target = orphan.collection_id == null ? undefined : cashDetailByCollection.get(orphan.collection_id);
        if (target) addDeposited(Number(target.id), linkAmount);
      }
    }
    if (invoiceId > 0) {
      const invoiceRow = linkedInvoiceById.get(invoiceId);
      const source = asString(invoiceRow?.source_temp_id);
      const target = invoiceRow && source
        ? detailBySourceKey.get(`${invoiceRow.collection_id}:${source}`)
        : undefined;
      if (target) addDeposited(Number(target.id), linkAmount);
    }
  }

  const invoiceIds = new Set<number>();
  const customerCodes = new Set<string>();
  const detailRepresentative = new Map<number, CollectionInvoiceAllocationRow>();
  for (const detail of postedDetails) {
    const detailId = Number(detail.id);
    const collectionId = Number(detail.collection_id ?? 0);
    const keys = new Set(detailSourceKeys(detail));
    const associated = (invoicesByCollection.get(collectionId) ?? []).filter((invoice) => {
      const source = asString(invoice.source_temp_id);
      return source !== "" && keys.has(source);
    });
    const representative = associated[0];
    if (representative) {
      detailRepresentative.set(detailId, representative);
      for (const invoice of associated) {
        if (invoice.invoice_id != null && Number(invoice.invoice_id) > 0) {
          invoiceIds.add(Number(invoice.invoice_id));
        }
      }
    }
    const detailCode = cleanCustomerCode(detail.customer_code);
    if (detailCode) customerCodes.add(detailCode);
  }
  const invoices = await loadInvoices([...invoiceIds]);
  for (const invoice of invoices.values()) {
    if (invoice.customerCode) customerCodes.add(invoice.customerCode);
  }
  const customerNames = await loadCustomerNames([...customerCodes]);

  const remainingByDetailId = new Map<number, number>();
  const remainingDetails: TenderDetailRow[] = [];
  for (const detail of postedDetails) {
    const detailId = Number(detail.id);
    if (directLinkedDetailIds.has(detailId)) continue;
    const total = roundMoney(Math.abs(asNumber(detail.amount)));
    if (total <= 0) continue;
    const deposited = roundMoney(depositedByDetailId.get(detailId) ?? 0);
    const remaining = roundMoney(total - deposited);
    if (remaining <= 0) continue;
    remainingByDetailId.set(detailId, remaining);
    remainingDetails.push(detail);
  }
  if (!remainingDetails.length) return [];

  const checkByRef = new Map<string, { checkNo: string | null; draweeBank: string | null; checkDate: string | null }>();
  for (const check of checkResult.rows) {
    const ref = asString(check.source_ref);
    if (ref && !checkByRef.has(ref)) {
      checkByRef.set(ref, {
        checkNo: check.check_no,
        draweeBank: check.drawee_bank,
        checkDate: asString(check.check_date).trim().slice(0, 10) || null,
      });
    }
  }

  const bankIds = [...new Set(remainingDetails
    .filter((detail) => isCheckTenderDetail(detail) && detail.bank != null)
    .map((detail) => Number(detail.bank))
    .filter((id) => Number.isFinite(id) && id > 0))];
  const bankNameById = new Map<number, string>();
  for (const batch of chunksOf(bankIds, 200)) {
    const { rows: bankRows } = await listItems<{ id: number; bank_name: string | null }>("bank_names", {
      fields: ["id", "bank_name"],
      filter: { id: { _in: batch } },
      limit: batch.length,
    }).catch(() => ({ rows: [] as { id: number; bank_name: string | null }[] }));
    for (const bank of bankRows) {
      const name = asString(bank.bank_name).trim();
      if (name) bankNameById.set(Number(bank.id), name);
    }
  }

  const assets: UndepositedAsset[] = remainingDetails.map((detail) => {
    const detailId = Number(detail.id);
    const parent = collectionById.get(Number(detail.collection_id ?? 0));
    const collectionDate = parent?.collection_date ?? null;
    const documentNumber = parent?.collection_receipt_no || parent?.docNo || `#${detail.collection_id ?? detail.id}`;
    const isCheck = isCheckTenderDetail(detail);
    const representative = detailRepresentative.get(detailId);
    const invoice = representative?.invoice_id != null ? invoices.get(Number(representative.invoice_id)) : undefined;
    const customerCode = cleanCustomerCode(detail.customer_code) ?? invoice?.customerCode ?? null;
    const refKey = asString(parent?.collection_receipt_no) || asString(parent?.docNo) || "";
    const check = isCheck && refKey ? checkByRef.get(refKey) : undefined;
    const bankId = detail.bank != null ? Number(detail.bank) : 0;
    const resolvedBankName = isCheck && Number.isFinite(bankId) && bankId > 0
      ? (bankNameById.get(bankId) ?? null)
      : null;

    return {
      rowKey: `det:${detailId}`,
      collectionInvoiceId: representative ? Number(representative.id) : null,
      collectionDetailId: detailId,
      collectionId: Number(detail.collection_id ?? 0),
      invoiceId: representative?.invoice_id == null
        ? (detail.invoice_id == null ? null : Number(detail.invoice_id))
        : Number(representative.invoice_id),
      invoiceNo: invoice?.invoiceNo ?? null,
      documentNumber,
      collectionReference: parent?.docNo ?? null,
      assetType: isCheck ? "CHECK" : "CASH",
      methodLabel: isCheck ? "Check" : "Cash",
      paymentMethodId: isCheck ? CHECK : CASH,
      customer: (customerCode ? customerNames.get(customerCode) : undefined) ?? customerCode,
      customerCode,
      bankName: isCheck ? (resolvedBankName ?? check?.draweeBank ?? null) : null,
      checkNo: isCheck ? (asString(detail.check_no) || check?.checkNo || null) : null,
      chequeDate: isCheck ? (asString(detail.chequeDate).trim().slice(0, 10) || check?.checkDate || null) : null,
      collectionDate,
      amount: remainingByDetailId.get(detailId) ?? roundMoney(Math.abs(asNumber(detail.amount))),
      ageDays: daysSince(collectionDate),
      alreadyDeposited: false,
      isPosted: isTruthyFlag(parent?.isPosted),
      isCancelled: isTruthyFlag(parent?.isCancelled),
    } satisfies UndepositedAsset;
  });

  return assets
    .filter((asset) => asset.isPosted && !asset.isCancelled && asset.collectionDate !== null)
    .sort((a, b) => b.collectionId - a.collectionId || (b.collectionDetailId ?? 0) - (a.collectionDetailId ?? 0));
}

export type DepositPreview = { entries: ResolvedJournalEntry[]; account: DepositAccount };

/**
 * E07 and E12 preview for both dialogs. Nothing is written: the same resolver and the same
 * account GL the posting path will use run here, so the panel cannot drift from what posting
 * does. One entry per posting side, in the order `createDepositSlip` writes them.
 */
export async function previewDepositSlip(input: {
  bankAccountId: number;
  cashTotal: number;
  checkTotal: number;
}): Promise<DepositPreview> {
  const account = await loadDepositAccount(input.bankAccountId);
  if (!account) throw new NotFoundError(`Bank account ${input.bankAccountId} does not exist.`);
  const glAccount = { bankId: account.bankId, glCoaId: account.glCoaId };
  const base = { sourceRef: "PREVIEW", postingDate: phtToday() };
  const cash = roundMoney(input.cashTotal);
  const checks = roundMoney(input.checkTotal);
  const drafts: JournalEntryDraft[] = [];
  if (cash > 0) drafts.push(depositCashEntry(glAccount, cash, { ...base, description: "Cash deposit" }));
  if (checks > 0) drafts.push(receivedCheckEntry("E12", glAccount, checks, { ...base, description: "Check deposit" }));
  const entries = await Promise.all(drafts.map((draft) => resolveJournalEntry(draft)));
  return { entries, account };
}

type UserRow = {
  user_id: number;
  user_fname: string | null;
  user_mname: string | null;
  user_lname: string | null;
  user_email: string | null;
};

/** `prepared_by` stores a `user.user_id`; the modal has to print a person, not `24` (P17). */
async function loadPreparers(ids: number[]): Promise<Map<number, { name: string | null; email: string | null }>> {
  const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  if (!unique.length) return new Map();
  try {
    const { rows } = await listItems<UserRow>("user", {
      fields: ["user_id", "user_fname", "user_mname", "user_lname", "user_email"],
      filter: { user_id: { _in: unique } },
      limit: 500,
    });
    return new Map(
      rows.map((row) => {
        const name = [row.user_fname, row.user_mname, row.user_lname]
          .map((part) => asString(part).trim())
          .filter(Boolean)
          .join(" ");
        return [Number(row.user_id), { name: name || null, email: asString(row.user_email) || null }];
      }),
    );
  } catch (error) {
    // The user table belongs to another module; a missing read must not blank the slip list.
    if (error instanceof DirectusError) return new Map();
    throw error;
  }
}

/** Itemised contents for the slip list and its read-only modal (P17). */
async function loadSlipItems(slipIds: number[]): Promise<Map<number, DepositSlipItem[]>> {
  const result = new Map<number, DepositSlipItem[]>();
  if (!slipIds.length) return result;
  const { rows: links } = await listItems<{
    id: number;
    bank_deposit_id: number | null;
    collection_invoice_id: number | null;
    collection_detail_id: number | null;
    amount: number | string | null;
    payment_method: number | null;
    check_no: string | null;
    deposit_status: string | null;
  }>("bank_deposit_details", {
    fields: [
      "id",
      "bank_deposit_id",
      "collection_invoice_id",
      "collection_detail_id",
      "amount",
      "payment_method",
      "check_no",
      "deposit_status",
    ],
    filter: { bank_deposit_id: { _in: slipIds } },
    limit: 2000,
  });
  if (!links.length) return result;

  const invoiceRowIds = [...new Set(links.map((link) => Number(link.collection_invoice_id ?? 0)).filter((id) => id > 0))];
  const detailRowIds = [...new Set(links.map((link) => Number(link.collection_detail_id ?? 0)).filter((id) => id > 0))];

  const [{ rows: settlements }, { rows: linkedDetailRows }] = await Promise.all([
    invoiceRowIds.length
      ? listItems<{ id: number; collection_id: number | null; invoice_id: number | null; type: string | null }>(
          "collection_invoices",
          {
            fields: ["id", "collection_id", "invoice_id", "type"],
            filter: { id: { _in: invoiceRowIds } },
            limit: 2000,
          },
        )
      : Promise.resolve({
          rows: [] as { id: number; collection_id: number | null; invoice_id: number | null; type: string | null }[],
        }),
    detailRowIds.length
      ? listItems<{
          id: number;
          collection_id: number | null;
          invoice_id: number | null;
          customer_code: string | null;
          remarks: string | null;
          payment_method: number | null;
          balance_type_id: number | null;
          check_no: string | null;
          chequeDate: string | null;
          bank: number | string | null;
        }>(
          "collection_details",
          {
            fields: [
              "id", "collection_id", "invoice_id", "customer_code", "remarks",
              "payment_method", "balance_type_id", "check_no", "chequeDate", "bank",
            ],
            filter: { id: { _in: detailRowIds } },
            limit: 2000,
          },
        )
      : Promise.resolve({
          rows: [] as {
            id: number;
            collection_id: number | null;
            invoice_id: number | null;
            customer_code: string | null;
            remarks: string | null;
            payment_method: number | null;
            balance_type_id: number | null;
            check_no: string | null;
            chequeDate: string | null;
            bank: number | string | null;
          }[],
        }),
  ]);

  const settlementById = new Map(settlements.map((row) => [Number(row.id), row]));
  const linkedDetailById = new Map(linkedDetailRows.map((row) => [Number(row.id), row]));
  const collectionIds = [
    ...new Set([
      ...settlements.map((row) => Number(row.collection_id)).filter(Boolean),
      ...linkedDetailRows.map((row) => Number(row.collection_id)).filter(Boolean),
    ]),
  ];
  const [{ rows: collections }, invoices] = await Promise.all([
    collectionIds.length
      ? listItems<{ id: number; docNo: string | null; collection_receipt_no: string | null; collection_date: string | null }>(
          "collection",
          { fields: ["id", "docNo", "collection_receipt_no", "collection_date"], filter: { id: { _in: collectionIds } }, limit: 800 },
        )
      : Promise.resolve({
          rows: [] as { id: number; docNo: string | null; collection_receipt_no: string | null; collection_date: string | null }[],
        }),
    loadInvoices([
      ...settlements.map((row) => Number(row.invoice_id ?? 0)),
      ...linkedDetailRows.map((row) => Number(row.invoice_id ?? 0)),
    ]),
  ]);
  const collectionById = new Map(collections.map((row) => [Number(row.id), row]));
  const customerNames = await loadCustomerNames([
    ...[...invoices.values()].map((entry) => entry.customerCode ?? ""),
    ...linkedDetailRows.map((row) => asString(row.customer_code)),
  ]);

  // Load slip headers for all slips so we have deposit_no (to join bank_checks) and
  // total_checks (to type legacy lines that predate receipt links).
  const { rows: headers } = await listItems<{ id: number; deposit_no: string | null; total_checks: number | string | null }>(
    "bank_deposit",
    {
      fields: ["id", "deposit_no", "total_checks"],
      filter: { id: { _in: slipIds } },
      limit: 500,
    },
  );
  const slipChecks = new Map<number, number>();
  const slipNoById = new Map<number, string>();
  for (const header of headers) {
    const id = Number(header.id);
    slipChecks.set(id, asNumber(header.total_checks));
    const depNo = asString(header.deposit_no).trim();
    if (depNo) slipNoById.set(id, depNo);
  }

  type BankCheckRow = {
    id: number;
    check_no: string | null;
    check_date: string | null;
    payor: string | null;
    drawee_bank: string | null;
    status: string | null;
    source_ref: string | null;
    collection_detail_id: number | null;
  };
  const slipNos = [...new Set(slipNoById.values())];
  const checkOrFilters: Record<string, unknown>[] = [];
  const checkLinkIds = [...new Set([...invoiceRowIds, ...detailRowIds])];
  if (checkLinkIds.length) checkOrFilters.push({ collection_detail_id: { _in: checkLinkIds } });
  if (slipNos.length) checkOrFilters.push({ source_ref: { _in: slipNos } });

  const { rows: checkRows } = checkOrFilters.length
    ? await listItems<BankCheckRow>("bank_checks", {
        fields: ["id", "check_no", "check_date", "payor", "drawee_bank", "status", "source_ref", "collection_detail_id"],
        filter: { direction: { _eq: "RECEIVED" }, _or: checkOrFilters },
        limit: 2000,
      }).catch(() => ({ rows: [] as BankCheckRow[] }))
    : { rows: [] as BankCheckRow[] };

  const checkByDetailId = new Map<number, BankCheckRow>();
  const checkBySlipAndNo = new Map<string, BankCheckRow>();
  const checkBySlip = new Map<string, BankCheckRow>();
  for (const row of checkRows) {
    const detailId = Number(row.collection_detail_id ?? 0);
    if (detailId > 0 && !checkByDetailId.has(detailId)) checkByDetailId.set(detailId, row);
    const ref = asString(row.source_ref).trim();
    const chkNo = asString(row.check_no).trim();
    if (ref && chkNo && !checkBySlipAndNo.has(`${ref}:${chkNo}`)) checkBySlipAndNo.set(`${ref}:${chkNo}`, row);
    if (ref && !checkBySlip.has(ref)) checkBySlip.set(ref, row);
  }

  const grouped = new Map<string, DepositSlipItem>();
  for (const link of links) {
    const linkedDetail = link.collection_detail_id != null && Number(link.collection_detail_id) > 0
      ? linkedDetailById.get(Number(link.collection_detail_id))
      : undefined;
    // Rows written for a physical cash/check tender point at its `collection_details`
    // row. Older slips may instead link an overage or adjustment detail row; those
    // keep the overage labelling below.
    const isPhysicalDetailLink = Boolean(
      linkedDetail
      && Number(linkedDetail.balance_type_id) === COLLECTION_DETAIL_TENDER_BALANCE_TYPE
      && linkedDetail.payment_method != null
      && !isAdjustmentRemarks(linkedDetail.remarks),
    );
    const isOverageLink = !isPhysicalDetailLink && link.collection_detail_id != null && Number(link.collection_detail_id) > 0;
    const settlement = !isOverageLink && link.collection_invoice_id != null
      ? settlementById.get(Number(link.collection_invoice_id))
      : undefined;
    const overage = isOverageLink ? linkedDetail : undefined;
    const physicalDetail = isPhysicalDetailLink ? linkedDetail : undefined;
    const parentCollectionId = settlement?.collection_id ?? overage?.collection_id ?? physicalDetail?.collection_id ?? null;
    const parent = parentCollectionId == null ? undefined : collectionById.get(Number(parentCollectionId));
    const linkedInvoiceId = settlement?.invoice_id ?? overage?.invoice_id ?? physicalDetail?.invoice_id ?? null;
    const invoice = invoices.get(Number(linkedInvoiceId ?? 0));
    const rawDetailCode = asString(overage?.customer_code ?? physicalDetail?.customer_code).trim();
    const customerCode = invoice?.customerCode ?? (rawDetailCode && rawDetailCode !== "0" ? rawDetailCode : null);
    const method = link.payment_method != null ? Number(link.payment_method) : null;
    const slipId = Number(link.bank_deposit_id);
    const key = isOverageLink || isPhysicalDetailLink
      ? `${slipId}:det:${link.collection_detail_id}`
      : `${slipId}:inv:${settlement?.invoice_id ?? link.id}`;
    const amount = roundMoney(asNumber(link.amount));
    const legacy = !settlement && !overage && !physicalDetail;
    const rawSettlementType = asString(settlement?.type);
    const overageType = isOverageLink ? parseOverageType(overage?.remarks ?? null) : null;
    const detailIsCheck = physicalDetail ? isCheckTenderDetail(physicalDetail) : false;
    const isCheck = physicalDetail
      ? detailIsCheck
      : isOverageLink
        ? overageType === "CHECK"
        : legacy
          ? method === CHECK || link.check_no != null || (slipChecks.get(slipId) ?? 0) > 0
          : rawSettlementType
            ? isCheckType(rawSettlementType)
            : method === CHECK;
    const depositNo = slipNoById.get(slipId) ?? "";
    const matchedCheck =
      (link.collection_invoice_id != null ? checkByDetailId.get(Number(link.collection_invoice_id)) : undefined) ??
      (link.collection_detail_id != null ? checkByDetailId.get(Number(link.collection_detail_id)) : undefined) ??
      (depositNo && link.check_no ? checkBySlipAndNo.get(`${depositNo}:${asString(link.check_no).trim()}`) : undefined) ??
      (isCheck && legacy && depositNo ? checkBySlip.get(depositNo) : undefined);
    const resolvedCheckStatus = (matchedCheck?.status as DepositSlipItem["checkStatus"]) ?? null;
    const resolvedLabel = isOverageLink
      ? overageTypeLabel(overageType)
      : physicalDetail
        ? isCheck ? "Check" : "Cash"
        : rawSettlementType
          ? formatInvoiceTypeLabel(rawSettlementType)
          : isCheck
            ? "Check"
            : method === CASH
              ? "Cash"
              : "Adjustment";

    const existing = grouped.get(key);
    if (existing) {
      existing.amount = roundMoney(existing.amount + amount);
      if (isCheck) {
        existing.assetType = "CHECK";
        existing.methodLabel = resolvedLabel;
        existing.checkNo = existing.checkNo ?? link.check_no ?? matchedCheck?.check_no ?? null;
      }
      if (!existing.checkStatus && resolvedCheckStatus) {
        existing.checkStatus = resolvedCheckStatus;
      }
      continue;
    }
    const resolvedCustomer =
      (customerCode ? customerNames.get(customerCode) : undefined) ?? customerCode ?? matchedCheck?.payor ?? null;
    const detailCheckNo = physicalDetail ? asString(physicalDetail.check_no).trim() || null : null;
    grouped.set(key, {
      collectionInvoiceId: Number(link.collection_invoice_id ?? link.collection_detail_id ?? link.id),
      invoiceNo: invoice?.invoiceNo ?? null,
      assetType: isCheck ? "CHECK" : "CASH",
      methodLabel: resolvedLabel,
      documentNumber: legacy
        ? isCheck
          ? matchedCheck?.check_no || link.check_no || "No check number recorded"
          : "No receipt recorded"
        : parent?.collection_receipt_no || parent?.docNo || "No receipt recorded",
      checkNo: link.check_no ?? matchedCheck?.check_no ?? detailCheckNo,
      customer: resolvedCustomer,
      customerCode,
      collectionDate: parent?.collection_date ?? matchedCheck?.check_date ?? null,
      amount,
      checkStatus: resolvedCheckStatus,
      lineStatus: asString(link.deposit_status) || "IN_TRANSIT",
      legacy,
    });
  }

  for (const [key, item] of grouped) {
    const slipId = Number(key.slice(0, key.indexOf(":")));
    const bucket = result.get(slipId) ?? [];
    bucket.push(item);
    result.set(slipId, bucket);
  }
  return result;
}

/**
 * A cash item resolves when the slip is deposited; a check when the bank clears or returns it.
 * A legacy line was written before receipt links existed: it has no settlement row and no check
 * record, so the slip's own deposit status is the only evidence there is, and it is the one that counts.
 */
function itemResolved(item: DepositSlipItem): boolean {
  if (item.legacy && !item.checkStatus) return item.lineStatus !== "IN_TRANSIT";
  if (item.assetType === "CASH") return item.lineStatus !== "IN_TRANSIT";
  return item.checkStatus === "CLEARED" || item.checkStatus === "RETURNED" || item.checkStatus === "CANCELLED";
}

export async function listDepositSlips(): Promise<DepositSlip[]> {
  const [{ rows }, accounts] = await Promise.all([
    listItems<SlipRow>("bank_deposit", { fields: SLIP_FIELDS, sort: "-deposit_date", limit: 400 }),
    loadAccounts(),
  ]);
  const [itemsBySlip, preparers] = await Promise.all([
    loadSlipItems(rows.map((row) => Number(row.id))),
    loadPreparers(rows.map((row) => Number(row.prepared_by ?? 0))),
  ]);

  return rows.map((row) => {
    const id = Number(row.id);
    const items = itemsBySlip.get(id) ?? [];
    const bouncedCount = items.filter((item) => item.checkStatus === "RETURNED").length;
    const resolvedCount = items.filter(itemResolved).length;
    const pendingCount = items.filter((item) => item.lineStatus === "IN_TRANSIT").length;
    const stored = row.status as DepositSlip["status"];
    const checkLines = items.filter((item) => item.assetType === "CHECK");
    const checkAnswered = (item: DepositSlipItem): boolean =>
      item.checkStatus === "CLEARED" || item.checkStatus === "RETURNED" || item.checkStatus === "CANCELLED";
    const hasUnansweredCheck = checkLines.some((item) => !checkAnswered(item));
    const hasReturnedCheck = checkLines.some(
      (item) => item.checkStatus === "RETURNED" || item.checkStatus === "CANCELLED",
    );
    const status: DepositSlip["status"] =
      stored === "CANCELLED"
        ? "CANCELLED"
        : items.length > 0 && pendingCount === items.length
          ? "PREPARED"
          : checkLines.length === 0
            ? "DEPOSITED"
            : hasUnansweredCheck
              ? "PARTIALLY_CLEARED"
              : hasReturnedCheck
                ? "CLEARED_WITH_EXCEPTIONS"
                : "CLEARED";
    const account = accounts.get(Number(row.target_bank_id));
    const preparer = preparers.get(Number(row.prepared_by ?? 0));
    return {
      id,
      depositNo: row.deposit_no,
      depositDate: row.deposit_date,
      targetBankId: Number(row.target_bank_id ?? 0),
      targetBankLabel: account?.label ?? "—",
      targetBankName: account?.bankName ?? null,
      targetBankNumber: account?.accountNumber ?? null,
      glCode: account?.glCode ?? null,
      glTitle: account?.glTitle ?? null,
      glFallback: account?.glFallback ?? true,
      referenceNo: row.deposit_reference_no,
      validationFileId: null,
      status,
      totalCash: roundMoney(asNumber(row.total_cash)),
      totalChecks: roundMoney(asNumber(row.total_checks)),
      grandTotal: roundMoney(asNumber(row.total_cash) + asNumber(row.total_checks)),
      preparedBy: preparer?.name ?? preparer?.email ?? null,
      preparedByEmail: preparer?.email ?? null,
      datePrepared: row.date_prepared,
      clearedAt: row.cleared_at ? phtDisplayStamp(row.cleared_at) : null,
      clearedBy: row.cleared_by,
      remarks: row.remarks,
      itemCount: items.length,
      bouncedCount,
      resolvedCount,
    };
  });
}

/** One slip with its itemised contents, for the read-only modal (P17). */
export async function getDepositSlipDetail(slipId: number): Promise<DepositSlipDetail> {
  const [slip] = (await listDepositSlips()).filter((row) => row.id === slipId);
  if (!slip) throw new NotFoundError("Deposit slip not found.");
  const items = (await loadSlipItems([slipId])).get(slipId) ?? [];
  return { slip, items };
}

export type CreateSlipInput = {
  bankAccountId: number;
  depositDate: string;
  slipNo: string;
  remarks: string | null;
  /**
   * Asset ids from the queue: `collection_details.id` for the physical tender, with
   * legacy `collection_invoices.id` still accepted for older callers.
   */
  cashIds: number[];
  checkIds: number[];
  /** `bank_deposit.prepared_by` is NOT NULL, so the route must resolve the signed-in user first. */
  preparedBy: number | null;
};

export type CreateSlipResult = {
  slip: DepositSlip;
  postingBlocked: { message: string; missingMappingKeys: string[] } | null;
  notice: string | null;
};

function normalizeReference(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "").toUpperCase();
}

async function nextDepositNo(): Promise<string> {
  const { rows } = await listItems<{ deposit_no: string }>("bank_deposit", {
    fields: ["deposit_no"],
    sort: "-deposit_no",
    limit: 1,
  });
  const current = rows[0]?.deposit_no ?? "";
  const digits = Number(current.replace(/\D/g, "")) || 0;
  return `DEP-${String(digits + 1).padStart(6, "0")}`;
}

/** Directus puts the useful sentence in the error body; surface it instead of "could not be saved". */
function describeDirectusWrite(error: DirectusError, what: string): string {
  try {
    const body = JSON.parse(error.body) as { errors?: { message?: string; extensions?: { field?: string } }[] };
    const first = body.errors?.[0];
    if (first?.message) {
      return `${what}: ${first.message}${first.extensions?.field ? ` (field ${first.extensions.field})` : ""}`;
    }
  } catch {
    // Not JSON; fall through to the status.
  }
  return `${what} was rejected by the database (HTTP ${error.status}).`;
}

export async function createDepositSlip(input: CreateSlipInput): Promise<CreateSlipResult> {
  if (!input.cashIds.length && !input.checkIds.length) {
    throw new ValidationError("Select at least one cash collection or check to deposit.");
  }
  if (input.preparedBy === null) {
    throw new ValidationError("Your session does not carry a user id; sign in again before preparing a slip.");
  }
  if (input.depositDate > phtToday()) {
    throw new ValidationError("Deposit date cannot be in the future.");
  }

  // Only a live account can take money: frozen (INACTIVE), escheated, closed or dormant accounts are out.
  const { rows: targetRows } = await listItems<{ is_active: unknown; account_status: unknown }>("bank_accounts", {
    fields: ["is_active", "account_status"],
    filter: { bank_id: { _eq: input.bankAccountId } },
    limit: 1,
  });
  const target = targetRows[0];
  if (!target) {
    throw new NotFoundError(`Bank account ${input.bankAccountId} does not exist.`);
  }
  const targetStatus = asString(target.account_status) || (asBoolean(target.is_active) ? "ACTIVE" : "INACTIVE");
  if (!asBoolean(target.is_active) || targetStatus !== "ACTIVE") {
    throw new ValidationError(
      `Bank account ${input.bankAccountId} is ${targetStatus.toLowerCase()}; a deposit slip can only be prepared against an active account.`,
    );
  }

  const assets = await listUndepositedAssets();
  const byInvoiceId = new Map(
    assets.filter((a) => a.collectionInvoiceId !== null).map((a) => [a.collectionInvoiceId as number, a]),
  );
  const byDetailId = new Map(
    assets.filter((a) => a.collectionDetailId !== null).map((a) => [a.collectionDetailId as number, a]),
  );

  const allIds = [...input.cashIds, ...input.checkIds];
  if (new Set(allIds).size !== allIds.length) {
    throw new ValidationError("Each collection or check can only be selected once.");
  }
  const invalidIds: number[] = [];
  const pick = (ids: number[], expected: "CASH" | "CHECK"): UndepositedAsset[] =>
    ids.flatMap((id) => {
      const asset = byDetailId.get(id) ?? byInvoiceId.get(id);
      if (!asset || asset.assetType !== expected) {
        invalidIds.push(id);
        return [];
      }
      return [asset];
    });
  const cash = pick(input.cashIds, "CASH");
  const checks = pick(input.checkIds, "CHECK");
  if (invalidIds.length) {
    const labels = await describeMissing(invalidIds);
    throw new ValidationError(
      `These collections are no longer waiting to be deposited: ${labels || "selected items"}. Refresh and try again.`,
    );
  }

  const blocked = [...cash, ...checks].filter((asset) => asset.isCancelled || !asset.isPosted || !asset.collectionDate);
  if (blocked.length) {
    const names = blocked
      .map(
        (asset) =>
          `${asset.documentNumber}${asset.isCancelled ? " (voided)" : ""}${!asset.isPosted ? " (not posted)" : ""}${
            !asset.collectionDate ? " (no collected date)" : ""
          }`,
      )
      .join(", ");
    throw new ValidationError(`Post or date these collections before depositing them: ${names}.`);
  }

  const pdc = checks.filter((check) => check.chequeDate && check.chequeDate > input.depositDate);
  if (pdc.length) {
    const names = pdc
      .map((check) => `${check.documentNumber}${check.checkNo ? ` (check ${check.checkNo})` : ""}`)
      .join(", ");
    throw new ValidationError(`Deposit date is before the check date of ${names}.`);
  }
  const oldest = [...cash, ...checks]
    .map((asset) => asset.collectionDate?.slice(0, 10))
    .filter((value): value is string => !!value)
    .sort()[0];
  if (oldest && input.depositDate < oldest) {
    const earliest = [...cash, ...checks]
      .filter((asset) => asset.collectionDate?.slice(0, 10) === oldest)
      .map((asset) => asset.documentNumber)
      .join(", ");
    throw new ValidationError(`Deposit date cannot be earlier than ${oldest}, the collection date of ${earliest}.`);
  }

  const { rows: existing } = await listItems<{ id: number; deposit_reference_no: string | null; status: string }>("bank_deposit", {
    fields: ["id", "deposit_reference_no", "status"],
    filter: { target_bank_id: { _eq: input.bankAccountId } },
    limit: 500,
  });
  const wanted = normalizeReference(input.slipNo);
  const clash = existing.some(
    (row) => row.status !== "CANCELLED" && normalizeReference(row.deposit_reference_no ?? "") === wanted,
  );
  if (clash) {
    throw new ValidationError(`Slip / validation no. "${input.slipNo}" is already used on this account.`, "slipNo");
  }

  const cashTotal = roundMoney(cash.reduce((sum, asset) => sum + asset.amount, 0));
  const checkTotal = roundMoney(checks.reduce((sum, asset) => sum + asset.amount, 0));
  const depositNo = await nextDepositNo();

  let created: { id: number };
  try {
    created = await createItem<{ id: number }>("bank_deposit", {
      deposit_no: depositNo,
      deposit_date: input.depositDate,
      target_bank_id: input.bankAccountId,
      total_cash: cashTotal,
      total_checks: checkTotal,
      status: "PREPARED",
      date_prepared: phtStamp(),
      prepared_by: input.preparedBy,
      deposit_reference_no: input.slipNo,
      remarks: input.remarks,
    });
  } catch (error) {
    if (error instanceof DirectusError) {
      throw new ValidationError(describeDirectusWrite(error, `Deposit slip ${input.slipNo}`));
    }
    throw error;
  }

  const createdDetailIds: number[] = [];
  try {
    for (const asset of [...cash, ...checks]) {
      const detail = await createItem<{ id: number }>("bank_deposit_details", {
        bank_deposit_id: created.id,
        collection_invoice_id: asset.collectionInvoiceId,
        collection_detail_id: asset.collectionDetailId,
        amount: asset.amount,
        payment_method: asset.paymentMethodId ?? (asset.assetType === "CHECK" ? CHECK : CASH),
        check_no: asset.checkNo,
        cheque_date: asset.chequeDate,
        deposit_status: "IN_TRANSIT",
        created_at: phtStamp(),
      });
      createdDetailIds.push(Number(detail.id));
    }
  } catch (error) {
    for (const detailId of createdDetailIds) {
      await deleteItem("bank_deposit_details", detailId).catch(() => undefined);
    }
    await deleteItem("bank_deposit", created.id).catch(() => undefined);
    if (error instanceof DirectusError) {
      throw new ValidationError(describeDirectusWrite(error, `Deposit slip ${input.slipNo}`));
    }
    throw error;
  }

  const [slip] = (await listDepositSlips()).filter((row) => row.id === created.id);
  return { slip, postingBlocked: null, notice: null };
}

/**
 * Marks a prepared slip as taken by the bank. The header records the handover, cash lines are
 * banked at once, and cheque lines wait for clearing — the method comes from our own line, which
 * is the only place the tender type survives.
 */
export async function markDepositSlipDeposited(
  slipId: number,
  confirmation: { depositDate?: string; slipNo?: string },
): Promise<DepositSlip> {
  const { rows } = await listItems<SlipRow>("bank_deposit", { fields: SLIP_FIELDS, filter: { id: { _eq: slipId } }, limit: 1 });
  const slip = rows[0];
  if (!slip) throw new NotFoundError("Deposit slip not found.");
  if (slip.status === "CANCELLED") throw new ValidationError("A cancelled slip cannot be marked as deposited.");
  if (slip.status === "DEPOSITED" || slip.status === "CLEARED") {
    throw new ValidationError("This slip is already through the bank.");
  }

  // Validate the handover facts before anything is written, so a typo cannot leave the lines moved.
  const depositDate = asString(confirmation.depositDate).trim();
  if (depositDate && !/^\d{4}-\d{2}-\d{2}$/.test(depositDate)) {
    throw new ValidationError("The deposit date looks wrong. Use a date like 2026-11-20.");
  }
  const slipNo = asString(confirmation.slipNo).trim();
  if (slipNo && slipNo.length > 40) throw new ValidationError("The validation number is too long.");

  const effectiveDepositDate = (depositDate || asString(slip.deposit_date).trim()).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDepositDate)) {
    throw new ValidationError("The deposit date is missing. Enter the date the bank took the slip.");
  }

  type DetailRow = {
    id: number;
    amount: number | string | null;
    payment_method: number | string | null;
    check_no: string | null;
    cheque_date: string | null;
    collection_invoice_id: number | null;
    collection_detail_id: number | null;
  };
  const { rows: details } = await listItems<DetailRow>("bank_deposit_details", {
    fields: [
      "id", "amount", "payment_method", "check_no", "cheque_date",
      "collection_invoice_id", "collection_detail_id",
    ],
    filter: { bank_deposit_id: { _eq: slipId } },
    limit: 400,
  });
  if (!details.length) throw new ValidationError("This slip carries no items, so there is nothing to deposit.");

  const bankAccountId = Number(slip.target_bank_id ?? 0);
  const depositNo = asString(slip.deposit_no);
  const handoverNo = slipNo || asString(slip.deposit_reference_no).trim();
  const cashTotal = roundMoney(asNumber(slip.total_cash));
  const checkTotal = roundMoney(asNumber(slip.total_checks));

  // A slip prepared before this change may already have its journals and check register row.
  // Keep the handover idempotent: re-date what is posted, create only missing checks, and
  // post only the journals that are still missing.
  const { rows: existingEntries } = await listItems<{
    id: number;
    event_code: string;
    status: string | null;
    posting_date: string | null;
    reverses_je_no: string | null;
  }>("bank_journal_entries", {
    fields: ["id", "event_code", "status", "posting_date", "reverses_je_no"],
    filter: { source_ref: { _eq: depositNo } },
    limit: 50,
  }).catch(() => ({
    rows: [] as {
      id: number;
      event_code: string;
      status: string | null;
      posting_date: string | null;
      reverses_je_no: string | null;
    }[],
  }));
  const activeEntries = existingEntries.filter(
    (entry) =>
      asString(entry.status).toUpperCase() !== "REVERSED"
      && !asString(entry.reverses_je_no).trim(),
  );
  const activeCodes = new Set(activeEntries.map((entry) => asString(entry.event_code).toUpperCase()));

  const account = await loadDepositAccount(bankAccountId);
  const glAccount = { bankId: bankAccountId, glCoaId: account?.glCoaId ?? null };
  const postBase = {
    sourceRef: depositNo,
    postingDate: effectiveDepositDate,
    description: `Bank deposit ${depositNo}${handoverNo ? ` (${handoverNo})` : ""}`,
  };
  const drafts: Array<{ eventCode: "E07" | "E12"; draft: JournalEntryDraft }> = [];
  if (cashTotal > 0 && !activeCodes.has("E07")) {
    drafts.push({ eventCode: "E07", draft: depositCashEntry(glAccount, cashTotal, postBase) });
  }
  if (checkTotal > 0 && !activeCodes.has("E12")) {
    drafts.push({ eventCode: "E12", draft: receivedCheckEntry("E12", glAccount, checkTotal, postBase) });
  }
  for (const { draft } of drafts) {
    const resolved = await resolveJournalEntry(draft);
    if (resolved.missingMappingKeys.length) {
      throw new ValidationError(
        `GL mapping incomplete: configure ${resolved.missingMappingKeys.join(", ")} before marking the slip deposited.`,
      );
    }
  }

  // Check lines enter clearing only on deposit. Legacy slips already have their register row.
  const isCheckDetail = (detail: DetailRow): boolean =>
    asNumber(detail.payment_method) === CHECK
    || (detail.payment_method == null && asString(detail.check_no).trim() !== "");
  const checkDetails = details.filter(isCheckDetail);
  const { rows: existingChecks } = await listItems<{ check_no: string | null; collection_detail_id: number | null }>(
    "bank_checks",
    {
      fields: ["check_no", "collection_detail_id"],
      filter: { source_ref: { _eq: depositNo }, direction: { _eq: "RECEIVED" } },
      limit: 200,
    },
  ).catch(() => ({ rows: [] as { check_no: string | null; collection_detail_id: number | null }[] }));
  const knownCheckLinks = new Set(
    existingChecks.map((check) => Number(check.collection_detail_id ?? 0)).filter((id) => id > 0),
  );
  const checkDetailsToCreate = checkDetails.filter((detail) => {
    const linkId = Number(detail.collection_detail_id ?? detail.collection_invoice_id ?? 0);
    return linkId <= 0 || !knownCheckLinks.has(linkId);
  });
  const resolvedCheckNoByDetailId = new Map<number, string>();
  const createdCheckIds: number[] = [];

  if (checkDetailsToCreate.length) {
    type LinkedInvoiceRow = {
      id: number;
      collection_id: number | null;
      invoice_id: number | null;
      type: string | null;
      source_temp_id: string | null;
    };
    type LinkedDetailRow = {
      id: number;
      collection_id: number | null;
      invoice_id: number | null;
      customer_code: string | null;
      remarks: string | null;
      bank: number | string | null;
      check_no: string | null;
      chequeDate: string | null;
    };
    const invoiceLinks = [...new Set(
      checkDetailsToCreate
        .map((detail) => Number(detail.collection_invoice_id ?? 0))
        .filter((id) => id > 0),
    )];
    const detailLinks = [...new Set(
      checkDetailsToCreate
        .map((detail) => Number(detail.collection_detail_id ?? 0))
        .filter((id) => id > 0),
    )];
    const [{ rows: linkedInvoices }, { rows: linkedDetails }] = await Promise.all([
      invoiceLinks.length
        ? listItems<LinkedInvoiceRow>("collection_invoices", {
            fields: ["id", "collection_id", "invoice_id", "type", "source_temp_id"],
            filter: { id: { _in: invoiceLinks } },
            limit: 2000,
          })
        : Promise.resolve({ rows: [] as LinkedInvoiceRow[] }),
      detailLinks.length
        ? listItems<LinkedDetailRow>("collection_details", {
            fields: ["id", "collection_id", "invoice_id", "customer_code", "remarks", "bank", "check_no", "chequeDate"],
            filter: { id: { _in: detailLinks } },
            limit: 2000,
          })
        : Promise.resolve({ rows: [] as LinkedDetailRow[] }),
    ]);
    const linkedInvoiceById = new Map(linkedInvoices.map((row) => [Number(row.id), row]));
    const linkedDetailById = new Map(linkedDetails.map((row) => [Number(row.id), row]));
    const collectionIds = [...new Set([
      ...linkedInvoices.map((row) => Number(row.collection_id ?? 0)),
      ...linkedDetails.map((row) => Number(row.collection_id ?? 0)),
    ].filter((id) => id > 0))];
    const { rows: metadataRows } = collectionIds.length
      ? await listItems<{
          id: number;
          collection_id: number | null;
          remarks: string | null;
          bank: number | string | null;
        }>("collection_details", {
          fields: ["id", "collection_id", "remarks", "bank"],
          filter: { collection_id: { _in: collectionIds } },
          limit: 2000,
        }).catch(() => ({
          rows: [] as { id: number; collection_id: number | null; remarks: string | null; bank: number | string | null }[],
        }))
      : { rows: [] };
    const bankByKey = new Map<string, number>();
    for (const row of metadataRows) {
      const bankId = row.bank != null ? Number(row.bank) : 0;
      if (!Number.isFinite(bankId) || bankId <= 0) continue;
      const cid = row.collection_id;
      const remarks = asString(row.remarks);
      if (remarks) bankByKey.set(`${cid}:${remarks}`, bankId);
      bankByKey.set(`${cid}:collection-detail-${row.id}`, bankId);
      bankByKey.set(`${cid}:chk-db-${row.id}`, bankId);
    }
    const salesInvoiceIds = [...new Set([
      ...linkedInvoices.map((row) => Number(row.invoice_id ?? 0)),
      ...linkedDetails.map((row) => Number(row.invoice_id ?? 0)),
    ].filter((id) => id > 0))];
    const salesInvoices = await loadInvoices(salesInvoiceIds);
    const cleanCustomer = (raw: unknown): string | null => {
      const value = asString(raw).trim();
      return value && value !== "0" ? value : null;
    };
    const resolvedChecks = checkDetailsToCreate.map((detail) => {
      const invoiceLink = detail.collection_invoice_id != null
        ? linkedInvoiceById.get(Number(detail.collection_invoice_id))
        : undefined;
      const detailLink = detail.collection_detail_id != null
        ? linkedDetailById.get(Number(detail.collection_detail_id))
        : undefined;
      const salesInvoiceId = Number(invoiceLink?.invoice_id ?? detailLink?.invoice_id ?? 0);
      const customerCode =
        salesInvoices.get(salesInvoiceId)?.customerCode ?? cleanCustomer(detailLink?.customer_code);
      const bankId = detailLink
        ? (detailLink.bank != null ? Number(detailLink.bank) : 0)
        : (invoiceLink?.collection_id != null && invoiceLink.source_temp_id
            ? (bankByKey.get(`${invoiceLink.collection_id}:${invoiceLink.source_temp_id}`) ?? 0)
            : 0);
      const linkId = Number(detail.collection_detail_id ?? detail.collection_invoice_id ?? 0);
      const checkNo = asString(detail.check_no).trim() || `DEP-${linkId}`;
      resolvedCheckNoByDetailId.set(Number(detail.id), checkNo);
      return {
        detail,
        linkId,
        checkNo,
        checkDate: asString(detail.cheque_date).trim() || effectiveDepositDate,
        amount: roundMoney(asNumber(detail.amount)),
        customerCode,
        bankId: Number.isFinite(bankId) && bankId > 0 ? bankId : 0,
      };
    });
    const customerNames = await loadCustomerNames(
      resolvedChecks.map((check) => check.customerCode).filter((code): code is string => Boolean(code)),
    );
    const bankIds = [...new Set(resolvedChecks.map((check) => check.bankId).filter((id) => id > 0))];
    const bankNames = new Map<number, string>();
    for (let start = 0; start < bankIds.length; start += 200) {
      const batch = bankIds.slice(start, start + 200);
      const { rows: banks } = await listItems<{ id: number; bank_name: string | null }>("bank_names", {
        fields: ["id", "bank_name"],
        filter: { id: { _in: batch } },
        limit: 200,
      }).catch(() => ({ rows: [] as { id: number; bank_name: string | null }[] }));
      for (const bank of banks) {
        const name = asString(bank.bank_name).trim();
        if (name) bankNames.set(Number(bank.id), name);
      }
    }
    try {
      for (const check of resolvedChecks) {
        const payor = check.customerCode
          ? (customerNames.get(check.customerCode) ?? check.customerCode)
          : null;
        const createdCheck = await createItem<{ id: number }>("bank_checks", {
          bank_account_id: bankAccountId,
          direction: "RECEIVED",
          check_no: check.checkNo,
          check_date: check.checkDate,
          amount: check.amount,
          drawee_bank: check.bankId > 0 ? (bankNames.get(check.bankId) ?? null) : null,
          payor,
          status: "IN_CLEARING",
          is_pdc: 0,
          source_type: "COLLECTIONS",
          source_ref: depositNo,
          collection_detail_id: check.linkId,
          created_at: phtStamp(),
        });
        createdCheckIds.push(Number(createdCheck.id));
      }
    } catch (error) {
      for (const checkId of createdCheckIds) {
        await deleteItem("bank_checks", checkId).catch(() => undefined);
      }
      if (error instanceof DirectusError) {
        throw new ValidationError(describeDirectusWrite(error, `Deposit slip ${depositNo} check register`));
      }
      throw error;
    }
  }

  const postedJeNos: string[] = [];
  try {
    for (const { draft } of drafts) {
      const posted = await postJournalEntry(draft, null);
      postedJeNos.push(posted.jeNo);
    }
  } catch (error) {
    for (const jeNo of postedJeNos) {
      await reverseJournalEntry(jeNo, null).catch(() => undefined);
    }
    for (const checkId of createdCheckIds) {
      await deleteItem("bank_checks", checkId).catch(() => undefined);
    }
    if (error instanceof PostingBlockedError) {
      throw new ValidationError(`${error.message} (${error.missingMappingKeys.join(", ")})`);
    }
    throw error;
  }

  // Re-date journals from an earlier prepared slip so the handover date is the one posting date.
  for (const entry of activeEntries) {
    const code = asString(entry.event_code).toUpperCase();
    if ((code === "E07" || code === "E12") && asString(entry.posting_date).slice(0, 10) !== effectiveDepositDate) {
      await updateItem("bank_journal_entries", Number(entry.id), { posting_date: effectiveDepositDate });
    }
  }

  for (const detail of details) {
    const generatedCheckNo = resolvedCheckNoByDetailId.get(Number(detail.id));
    await updateItem("bank_deposit_details", Number(detail.id), {
      deposit_status: isCheckDetail(detail) ? "FOR_CLEARING" : "DEPOSITED",
      ...(generatedCheckNo && !asString(detail.check_no).trim() ? { check_no: generatedCheckNo } : {}),
    });
  }
  await updateItem("bank_deposit", slipId, {
    status: "DEPOSITED",
    deposit_date: effectiveDepositDate,
    ...(slipNo ? { deposit_reference_no: slipNo } : {}),
  });

  const slips = await listDepositSlips();
  const updated = slips.find((entry) => entry.id === slipId);
  if (!updated) throw new NotFoundError("Deposit slip not found.");
  return updated;
}

export async function cancelDepositSlip(slipId: number, reason: string): Promise<DepositSlip> {
  const { rows } = await listItems<SlipRow>("bank_deposit", { fields: SLIP_FIELDS, filter: { id: { _eq: slipId } }, limit: 1 });
  const slip = rows[0];
  if (!slip) throw new NotFoundError("Deposit slip not found.");
  if (slip.status === "CANCELLED") throw new ValidationError("This slip is already cancelled.");
  // The spec contradicts itself here: rule P7 allows a cancel only while "zero items have cleared",
  // but the workflow's cancel row describes reversing the cash E07 — which only exists on a slip
  // whose cash already cleared. The workflow row wins, because it is the one that names a posting:
  // cancel stays open while the header is Prepared and no check has left the bank's hands, and the
  // cash side is reversed with E08 below. Dropping the derived-CLEARED refusal is what makes that
  // possible; the check guard underneath still blocks a slip whose checks have cleared or returned.

  const { rows: links } = await listItems<{ id: number; check_no: string | null }>("bank_deposit_details", {
    fields: ["id", "check_no"],
    filter: { bank_deposit_id: { _eq: slipId } },
    limit: 200,
  });
  const { rows: entries } = await listItems<{
    event_code: string;
    status: string | null;
    reverses_je_no: string | null;
  }>("bank_journal_entries", {
    fields: ["event_code", "status", "reverses_je_no"],
    filter: { source_ref: { _eq: slip.deposit_no } },
    limit: 50,
  }).catch(() => ({
    rows: [] as { event_code: string; status: string | null; reverses_je_no: string | null }[],
  }));
  const postedCodes = new Set(
    entries
      .filter(
        (entry) =>
          asString(entry.status).toUpperCase() !== "REVERSED"
          && !asString(entry.reverses_je_no).trim(),
      )
      .map((entry) => asString(entry.event_code).toUpperCase()),
  );
  const { rows: checks } = await listItems<{ id: number; status: string }>("bank_checks", {
    fields: ["id", "status"],
    filter: { source_ref: { _eq: slip.deposit_no }, direction: { _eq: "RECEIVED" } },
    limit: 200,
  }).catch(() => ({ rows: [] as { id: number; status: string }[] }));
  const blocking = checks.filter((check) => check.status !== "IN_CLEARING" && check.status !== "RECEIVED");
  if (blocking.length) {
    throw new ValidationError("A check on this slip has already cleared or been returned, so the slip cannot be cancelled.");
  }
  const checkIds = checks.map((check) => Number(check.id));

  // Only a check already in the register with a posted E12 has cash the bank may already have
  // credited. A prepared slip has neither yet, so its checks can be released directly.
  if (asNumber(slip.total_checks) > 0 && postedCodes.has("E12") && checkIds.length === 0) {
    throw new ValidationError(
      "The checks on this slip are not linked to the check register, so the slip cannot be cancelled here.",
    );
  }

  const cashTotal = roundMoney(asNumber(slip.total_cash));
  const checkTotal = roundMoney(asNumber(slip.total_checks));
  if (postedCodes.has("E07") || postedCodes.has("E12")) {
    const account = await loadDepositAccount(Number(slip.target_bank_id ?? 0));
    const glAccount = { bankId: Number(slip.target_bank_id ?? 0), glCoaId: account?.glCoaId ?? null };
    const postBase = {
      sourceRef: slip.deposit_no,
      postingDate: phtToday(),
      description: `Deposit slip ${slip.deposit_no} cancelled — ${reason}`,
    };
    if (cashTotal > 0 && postedCodes.has("E07")) {
      await postJournalEntry(depositCancelEntry(glAccount, cashTotal, postBase), null);
    }
    // E12 put the cheque in clearing; E14 takes it back out, so cancelling reverses both sides.
    if (checkTotal > 0 && postedCodes.has("E12")) {
      await postJournalEntry(receivedCheckEntry("E14", glAccount, checkTotal, postBase), null);
    }
  }

  for (const checkId of checkIds) {
    await updateCheckBackToVault(checkId);
  }
  for (const link of links) {
    await deleteItem("bank_deposit_details", link.id);
  }

  await updateItemStatus(slipId);

  const [cancelled] = (await listDepositSlips()).filter((row) => row.id === slipId);
  return cancelled;
}

async function updateCheckBackToVault(checkId: number) {
  await updateItem("bank_checks", checkId, {
    status: "RECEIVED",
    deposited_at: null,
    updated_at: phtStamp(),
  });
}

async function updateItemStatus(slipId: number) {
  await updateItem("bank_deposit", slipId, { status: "CANCELLED" });
}

export class ValidationError extends Error {
  field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "ValidationError";
    this.field = field;
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export function assetLabel(asset: UndepositedAsset): string {
  return asset.assetType === "CASH"
    ? `Cash · ${asset.documentNumber}`
    : `Check ${asString(asset.checkNo) || "—"} · ${asset.bankName ?? "—"}`;
}
