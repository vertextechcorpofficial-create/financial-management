import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";
import type {
  ARCollectionsDashboardData,
  DashboardActionAlert,
  DashboardAgingBucket,
  DashboardMonthlyBillingCollectionPoint,
  DashboardTopOverdueCustomer,
} from "@/modules/financial-management/collection-and-receivables/ar-collections-dashboard/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_SIZE = 1000;
const CHUNK_SIZE = 400;
const PAGE_CONCURRENCY = 6;
const CHUNK_CONCURRENCY = 8;
const CACHE_TTL_MS = 60_000;
const SWR_TTL_MS = 300_000;
const DAY_MS = 86_400_000;
const WITHHOLDING_METHOD_ID = 10;

interface DirectusListResponse<T> {
  data?: T[];
  meta?: {
    filter_count?: number | string | null;
  } | null;
}

interface SalesInvoiceRow {
  invoice_id: number;
  customer_code: string | null;
  invoice_date: string | null;
  dispatch_date: string | null;
  due_date: string | null;
  payment_terms: number | null;
  transaction_status: string | null;
  payment_status: string | null;
  gross_amount: number | string | null;
  discount_amount: number | string | null;
  total_amount: number | string | null;
  net_amount: number | string | null;
  isPosted: unknown;
}

interface PaymentRow {
  invoice_id: number;
  paid_amount: number | string | null;
  date_paid: string | null;
}

interface ReturnAllocRow {
  invoice_no: number;
  amount: number | string | null;
}

interface SalesReturnRow {
  return_date: string | null;
  total_amount: number | string | null;
  status: string | null;
  isPosted: unknown;
  isReceived: unknown;
  deleted_at: string | null;
}

interface MemoInvoiceAllocRow {
  invoice_id: number | null;
  amount: number | string | null;
  memo_id:
    | number
    | {
        id?: number;
        type?: number | string | null;
        status?: string | null;
      }
    | null;
}

interface CustomerMemoRow {
  id: number;
  customer_id:
    | number
    | {
        id?: number;
        customer_code?: string | null;
      }
    | null;
  amount: number | string | null;
  applied_amount: number | string | null;
  status: string | null;
  type: number | string | null;
  created_at: string | null;
}

interface UnfulfilledRow {
  sales_invoice_id: number;
  variance_amount: number | string | null;
}

interface PaymentTermRow {
  id: number;
  payment_days: number | string | null;
}

interface CustomerStatusRow {
  id: number;
  customer_code: string;
  isActive: unknown;
  credit_limit: number | string | null;
}

interface CustomerNameRow {
  id: number;
  customer_code: string;
  customer_name: string | null;
  store_name: string | null;
}

interface CustomerPolicyRow {
  customer_id: number;
  credit_hold: unknown;
  active: unknown;
}

interface CollectionHeaderRow {
  id: number;
  docNo: string | null;
  collection_receipt_no: string | null;
  collection_date: string | null;
  isPosted: unknown;
  isCancelled: unknown;
  totalAmount: number | string | null;
}

interface CollectionDetailRow {
  id: number;
  collection_id: number | null;
  payment_method: number | null;
  amount: number | string | null;
  chequeDate: string | null;
}

interface CollectionInvoiceRow {
  id: number;
  collection_id: number | null;
  amount: number | string | null;
  type: string | null;
  source_temp_id: string | null;
}

interface BankCheckRow {
  id: number | string;
  check_no: string | null;
  check_date: string | null;
  amount: number | string | null;
  status: string | null;
  is_pdc: unknown;
  source_ref: string | null;
  collection_detail_id: number | null;
}

interface BankDepositDetailRow {
  id: number;
  bank_deposit_id: number | null;
  collection_invoice_id: number | null;
  collection_detail_id: number | null;
  check_no: string | null;
  deposit_status: string | null;
}

interface BankDepositHeaderRow {
  id: number;
  status: string | null;
  deleted_at: string | null;
}

interface ArDraftRow {
  id: string;
}

interface DirectusAggregateRow {
  count?: Record<string, number | string | null> | number | string | null;
  sum?: Record<string, number | string | null> | null;
}

let cachedEntry: {
  data: ARCollectionsDashboardData;
  freshUntil: number;
  staleUntil: number;
} | null = null;
let inFlightPromise: Promise<ARCollectionsDashboardData> | null = null;

function getDirectusConfig(): { baseUrl: string; token: string } {
  const rawUrl = (
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.DIRECTUS_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const token = (
    process.env.DIRECTUS_STATIC_TOKEN ||
    process.env.DIRECTUS_TOKEN ||
    ""
  ).trim();

  if (!rawUrl || !token) {
    throw new Error(
      "Directus connection is not configured (NEXT_PUBLIC_API_BASE_URL / DIRECTUS_STATIC_TOKEN).",
    );
  }
  const baseUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
  return { baseUrl, token };
}

function parseFlag(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val === 1;
  if (typeof val === "string") {
    const t = val.trim().toLowerCase();
    return t === "1" || t === "true";
  }
  if (typeof val === "object") {
    const rec = val as { type?: unknown; data?: unknown };
    if (rec.type === "Buffer" && Array.isArray(rec.data)) {
      return rec.data.some((b) => Number(b) !== 0);
    }
    if (Array.isArray(val)) {
      return val.some((b) => Number(b) !== 0);
    }
  }
  return false;
}

function toCents(val: unknown): number {
  if (val === null || val === undefined || val === "") return 0;
  const num =
    typeof val === "number"
      ? val
      : Number(String(val).trim().replace(/,/g, ""));
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

function extractIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila" }).format(
    parsed,
  );
}

function isoDateToUtcMs(isoDate: string): number | null {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function addDaysIso(isoDate: string, days: number): string {
  const ms = isoDateToUtcMs(isoDate);
  if (ms === null || !Number.isFinite(days) || days === 0) return isoDate;
  const d = new Date(ms + Math.round(days) * DAY_MS);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function diffDaysIso(laterIso: string, earlierIso: string): number {
  const a = isoDateToUtcMs(laterIso);
  const b = isoDateToUtcMs(earlierIso);
  if (a === null || b === null) return 0;
  return Math.floor((a - b) / DAY_MS);
}

function buildTrailingSixMonths(businessDate: string): Array<{
  monthKey: string;
  monthLabel: string;
  startDate: string;
}> {
  const match = businessDate.match(/^(\d{4})-(\d{2})-\d{2}$/);
  const baseYear = match ? Number(match[1]) : new Date().getFullYear();
  const baseMonthIndex = match ? Number(match[2]) - 1 : new Date().getMonth();

  const monthNames = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  const list: Array<{ monthKey: string; monthLabel: string; startDate: string }> =
    [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(baseYear, baseMonthIndex - offset, 1));
    const y = d.getUTCFullYear();
    const mIdx = d.getUTCMonth();
    const mm = String(mIdx + 1).padStart(2, "0");
    list.push({
      monthKey: `${y}-${mm}`,
      monthLabel: `${monthNames[mIdx]} ${y}`,
      startDate: `${y}-${mm}-01`,
    });
  }
  return list;
}

function isExcludedInvoiceStatus(
  txRaw: string | null | undefined,
  payRaw: string | null | undefined,
): boolean {
  const tx = (txRaw || "").trim().toUpperCase();
  const pay = (payRaw || "").trim().toUpperCase();

  if (
    tx === "CANCELLED" ||
    tx.startsWith("CANCELLED -") ||
    tx.includes("OLD INVOICE") ||
    tx === "VOID" ||
    tx === "VOIDED" ||
    tx === "NOT FULFILLED" ||
    tx === "NOT_FULFILLED" ||
    tx === "DRAFT"
  ) {
    return true;
  }

  if (
    pay === "VOID" ||
    pay === "VOIDED" ||
    pay === "CANCELLED" ||
    pay.startsWith("CANCELLED -") ||
    pay.includes("OLD INVOICE")
  ) {
    return true;
  }

  return false;
}

async function runBatched<T, R>(
  items: T[],
  worker: (item: T) => Promise<R>,
  concurrency: number,
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const slice = items.slice(i, i + concurrency);
    const batch = await Promise.all(slice.map(worker));
    results.push(...batch);
  }
  return results;
}

async function fetchDirectusEnvelope<T>(
  url: string,
  token: string,
): Promise<DirectusListResponse<T>> {
  const res = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Directus query failed (${res.status}): ${body.slice(0, 180)}`,
    );
  }

  return (await res.json()) as DirectusListResponse<T>;
}

async function fetchDirectusRows<T>(url: string, token: string): Promise<T[]> {
  const json = await fetchDirectusEnvelope<T>(url, token);
  return Array.isArray(json.data) ? json.data : [];
}

/**
 * Count-first parallel page fan-out:
 * Fetches page 1 with `meta=filter_count`. If more rows exist, fans out all
 * remaining page offsets concurrently instead of waiting in a serial while-loop.
 */
async function fetchPaginatedFast<T>(
  baseUrl: string,
  token: string,
  collection: string,
  fields: string,
  filterQuery = "",
  pageSize = PAGE_SIZE,
): Promise<T[]> {
  const sep = filterQuery ? `&${filterQuery}` : "";
  const firstUrl = `${baseUrl}/items/${collection}?fields=${encodeURIComponent(
    fields,
  )}${sep}&limit=${pageSize}&offset=0&meta=filter_count`;

  const firstEnvelope = await fetchDirectusEnvelope<T>(firstUrl, token);
  const firstPage = Array.isArray(firstEnvelope.data) ? firstEnvelope.data : [];
  if (firstPage.length < pageSize) {
    return firstPage;
  }

  const totalCount = Number(firstEnvelope.meta?.filter_count);
  if (Number.isFinite(totalCount) && totalCount > firstPage.length) {
    const offsets: number[] = [];
    for (let offset = pageSize; offset < totalCount; offset += pageSize) {
      offsets.push(offset);
    }

    const restPages = await runBatched(
      offsets,
      (offset) =>
        fetchDirectusRows<T>(
          `${baseUrl}/items/${collection}?fields=${encodeURIComponent(
            fields,
          )}${sep}&limit=${pageSize}&offset=${offset}`,
          token,
        ),
      PAGE_CONCURRENCY,
    );

    return [firstPage, ...restPages].flat();
  }

  // Fallback if filter_count metadata was omitted by Directus
  const all = [...firstPage];
  let offset = pageSize;
  while (true) {
    const page = await fetchDirectusRows<T>(
      `${baseUrl}/items/${collection}?fields=${encodeURIComponent(
        fields,
      )}${sep}&limit=${pageSize}&offset=${offset}`,
      token,
    );
    all.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

async function fetchByIdsChunked<T>(
  baseUrl: string,
  token: string,
  collection: string,
  fields: string,
  idField: string,
  ids: Array<number | string>,
  extraFilter = "",
): Promise<T[]> {
  if (ids.length === 0) return [];
  const uniqueIds = Array.from(new Set(ids));
  const chunks: Array<Array<number | string>> = [];
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    chunks.push(uniqueIds.slice(i, i + CHUNK_SIZE));
  }

  const batches = await runBatched(
    chunks,
    async (chunk) => {
      const encodedList = chunk
        .map((v) => encodeURIComponent(String(v)))
        .join(",");
      const extra = extraFilter ? `&${extraFilter}` : "";
      const url = `${baseUrl}/items/${collection}?fields=${encodeURIComponent(
        fields,
      )}&filter[${idField}][_in]=${encodedList}${extra}&limit=-1`;
      return fetchDirectusRows<T>(url, token);
    },
    CHUNK_CONCURRENCY,
  );

  return batches.flat();
}

/**
 * Directus SQL-level SUM + COUNT aggregate (avoids downloading full row payloads).
 */
async function fetchDirectusSumAndCount(
  baseUrl: string,
  token: string,
  collection: string,
  sumField: string,
  countField: string,
  filterQuery = "",
): Promise<{ count: number; sumRaw: number }> {
  const sep = filterQuery ? `&${filterQuery}` : "";
  const url = `${baseUrl}/items/${collection}?aggregate[sum]=${encodeURIComponent(
    sumField,
  )}&aggregate[count]=${encodeURIComponent(countField)}${sep}`;

  const rows = await fetchDirectusRows<DirectusAggregateRow>(url, token);
  const first = rows[0];
  if (!first) return { count: 0, sumRaw: 0 };

  const rawCount =
    first.count && typeof first.count === "object"
      ? first.count[countField]
      : first.count;
  const rawSum = first.sum ? first.sum[sumField] : 0;

  return {
    count: Number.isFinite(Number(rawCount)) ? Number(rawCount) : 0,
    sumRaw: Number.isFinite(Number(rawSum)) ? Number(rawSum) : 0,
  };
}

function resolveEffectiveCheckStatus(
  registerStatus: string,
  lineStatus: string | null,
  slipStatus: string | null,
): string {
  const reg = registerStatus.trim().toUpperCase();
  if (!lineStatus && !slipStatus) return reg;
  const line = (lineStatus || "").trim().toUpperCase();
  const slip = (slipStatus || "").trim().toUpperCase();
  if (line === "CLEARED" || slip === "CLEARED") return "CLEARED";
  if (
    line === "BOUNCED" ||
    slip === "BOUNCED" ||
    slip === "PARTIALLY_BOUNCED"
  ) {
    return "RETURNED";
  }
  if (slip === "CANCELLED") return "ON_HAND";
  if (line === "FOR_CLEARING" || slip === "DEPOSITED") return "DEPOSITED";
  if (line === "IN_TRANSIT" || slip === "PREPARED") return "ON_HAND";
  return reg;
}

async function buildDashboardPayload(): Promise<ARCollectionsDashboardData> {
  const { baseUrl, token } = getDirectusConfig();

  const businessDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Manila",
  }).format(new Date());

  const sixMonths = buildTrailingSixMonths(businessDate);
  const sixMonthsStart = sixMonths[0].startDate;
  const currentMonth = sixMonths[sixMonths.length - 1];
  const currentMonthKey = currentMonth.monthKey;
  const currentMonthStart = currentMonth.startDate;
  const sevenDaysAgoIso = addDaysIso(businessDate, -7);

  // Stage 1: Parallel primary dataset fetches + Directus SQL aggregates
  const openInvoiceFilter =
    `filter[payment_status][_nin]=Paid,Fully%20Paid,Void,VOID,Cancelled,CANCELLED,Cancelled%20-%20Old%20Invoice,CANCELLED%20-%20OLD%20INVOICE` +
    `&filter[_or][0][isPosted][_null]=true` +
    `&filter[_or][1][isPosted][_eq]=false` +
    `&filter[_and][0][_or][0][transaction_status][_nin]=Cancelled,CANCELLED,Void,VOID,void,Not%20Fulfilled,NOT%20FULFILLED,Cancelled%20-%20Old%20Invoice,CANCELLED%20-%20OLD%20INVOICE,cancelled%20-%20old%20invoice` +
    `&filter[_and][0][_or][1][transaction_status][_null]=true`;

  const sixMonthInvoiceFilter = `filter[invoice_date][_gte]=${encodeURIComponent(
    sixMonthsStart,
  )}`;

  const sixMonthCollectionFilter =
    `filter[collection_date][_gte]=${encodeURIComponent(sixMonthsStart)}` +
    `&filter[isPosted][_eq]=true&filter[isCancelled][_neq]=true`;

  const unpostedCollectionAggFilter =
    `filter[isPosted][_neq]=true&filter[isCancelled][_neq]=true&filter[totalAmount][_gt]=0`;

  const activeMemosFilter = `filter[status][_in]=APPROVED,FOR%20APPROVAL,PENDING,Pending%20Approval`;

  // Only fetch received checks that could possibly be on hand (exclude already CLEARED / RETURNED / CANCELLED)
  const candidateChecksFilter =
    `filter[direction][_eq]=RECEIVED&filter[status][_nin]=CLEARED,RETURNED,CANCELLED`;

  const [
    openCandidateInvoices,
    recentInvoices,
    paymentTerms,
    relevantMemos,
    recentSalesReturns,
    postedRecentCollections,
    unpostedPouchesAgg,
    arDrafts,
    customerPolicies,
    receivedBankChecks,
    depositDetails,
    checkCollectionSettlements,
  ] = await Promise.all([
    fetchPaginatedFast<SalesInvoiceRow>(
      baseUrl,
      token,
      "sales_invoice",
      "invoice_id,customer_code,invoice_date,dispatch_date,due_date,payment_terms,transaction_status,payment_status,gross_amount,discount_amount,total_amount,net_amount,isPosted",
      openInvoiceFilter,
    ),
    fetchPaginatedFast<SalesInvoiceRow>(
      baseUrl,
      token,
      "sales_invoice",
      "invoice_date,transaction_status,payment_status,gross_amount,discount_amount,net_amount,total_amount",
      sixMonthInvoiceFilter,
    ).catch(() => [] as SalesInvoiceRow[]),
    fetchDirectusRows<PaymentTermRow>(
      `${baseUrl}/items/payment_terms?fields=id,payment_days&limit=-1`,
      token,
    ).catch(() => [] as PaymentTermRow[]),
    fetchPaginatedFast<CustomerMemoRow>(
      baseUrl,
      token,
      "customers_memo",
      "id,customer_id.id,customer_id.customer_code,amount,applied_amount,status,type,created_at",
      activeMemosFilter,
    ).catch(() => [] as CustomerMemoRow[]),
    fetchPaginatedFast<SalesReturnRow>(
      baseUrl,
      token,
      "sales_return",
      "return_date,total_amount,status,isPosted,isReceived,deleted_at",
      `filter[return_date][_gte]=${encodeURIComponent(sixMonthsStart)}`,
    ).catch(() => [] as SalesReturnRow[]),
    fetchPaginatedFast<CollectionHeaderRow>(
      baseUrl,
      token,
      "collection",
      "id,collection_date,isPosted,isCancelled,totalAmount",
      sixMonthCollectionFilter,
    ).catch(() => [] as CollectionHeaderRow[]),
    fetchDirectusSumAndCount(
      baseUrl,
      token,
      "collection",
      "totalAmount",
      "id",
      unpostedCollectionAggFilter,
    ).catch(() => ({ count: 0, sumRaw: 0 })),
    fetchDirectusRows<ArDraftRow>(
      `${baseUrl}/items/ar_collection_drafts?fields=id&filter[status][_eq]=Draft&limit=-1`,
      token,
    ).catch(() => [] as ArDraftRow[]),
    fetchDirectusRows<CustomerPolicyRow>(
      `${baseUrl}/items/ar_collection_customer_policies?fields=customer_id,credit_hold,active&filter[active][_eq]=1&filter[credit_hold][_eq]=1&limit=-1`,
      token,
    ).catch(() => [] as CustomerPolicyRow[]),
    fetchPaginatedFast<BankCheckRow>(
      baseUrl,
      token,
      "bank_checks",
      "id,check_no,check_date,amount,status,is_pdc,source_ref,collection_detail_id",
      candidateChecksFilter,
    ).catch(() => [] as BankCheckRow[]),
    fetchPaginatedFast<BankDepositDetailRow>(
      baseUrl,
      token,
      "bank_deposit_details",
      "id,bank_deposit_id,collection_invoice_id,collection_detail_id,check_no,deposit_status",
    ).catch(() => [] as BankDepositDetailRow[]),
    fetchPaginatedFast<CollectionInvoiceRow>(
      baseUrl,
      token,
      "collection_invoices",
      "id,collection_id,amount,type,source_temp_id",
      `filter[_or][0][type][_icontains]=check&filter[_or][1][type][_icontains]=cheque`,
    ).catch(() => [] as CollectionInvoiceRow[]),
  ]);

  // Stage 2: Parallel indexed ID chunk fetches + SQL aggregates for drafts
  const activeCandidateInvoices = openCandidateInvoices.filter(
    (inv) =>
      !parseFlag(inv.isPosted) &&
      !isExcludedInvoiceStatus(inv.transaction_status, inv.payment_status),
  );

  const openInvoiceIds = activeCandidateInvoices.map((inv) => inv.invoice_id);
  const policyCustomerIds = customerPolicies
    .filter((p) => parseFlag(p.active) && parseFlag(p.credit_hold))
    .map((p) => Number(p.customer_id))
    .filter((id) => Number.isInteger(id) && id > 0);

  const memoCustomerCodes = relevantMemos
    .map((m) =>
      m.customer_id && typeof m.customer_id === "object"
        ? (m.customer_id.customer_code || "").trim()
        : "",
    )
    .filter(Boolean);

  const debtorCodes = Array.from(
    new Set([
      ...activeCandidateInvoices
        .map((inv) => (inv.customer_code || "").trim())
        .filter((c) => c && c !== "0"),
      ...memoCustomerCodes,
    ]),
  );

  const validPostedRecentCollections = postedRecentCollections.filter(
    (c) => parseFlag(c.isPosted) && !parseFlag(c.isCancelled),
  );
  const currentMonthPostedCollections = validPostedRecentCollections.filter(
    (c) => {
      const d = extractIsoDate(c.collection_date);
      return d !== null && d >= currentMonthStart && d <= businessDate;
    },
  );
  const currentMonthCollectionIds = currentMonthPostedCollections.map(
    (c) => c.id,
  );

  const depositIds = Array.from(
    new Set(
      depositDetails
        .map((d) => Number(d.bank_deposit_id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  );

  const draftIds = arDrafts.map((d) => d.id).filter(Boolean);
  const draftIdFilter =
    draftIds.length > 0
      ? `filter[draft_id][_in]=${draftIds.map(encodeURIComponent).join(",")}`
      : "";

  const [
    invoicePayments,
    invoiceReturns,
    invoiceMemos,
    invoiceUnfulfilled,
    customerStatuses,
    policyCustomerStatuses,
    monthCollectionDetails,
    monthCollectionInvoices,
    depositHeaders,
    draftPaymentsAgg,
    draftWithholdingsAgg,
  ] = await Promise.all([
    fetchByIdsChunked<PaymentRow>(
      baseUrl,
      token,
      "sales_invoice_payments",
      "invoice_id,paid_amount,date_paid",
      "invoice_id",
      openInvoiceIds,
    ),
    fetchByIdsChunked<ReturnAllocRow>(
      baseUrl,
      token,
      "sales_invoice_sales_return",
      "invoice_no,amount",
      "invoice_no",
      openInvoiceIds,
    ),
    fetchByIdsChunked<MemoInvoiceAllocRow>(
      baseUrl,
      token,
      "customer_memo_invoices",
      "invoice_id,amount,memo_id.id,memo_id.type,memo_id.status",
      "invoice_id",
      openInvoiceIds,
    ),
    fetchByIdsChunked<UnfulfilledRow>(
      baseUrl,
      token,
      "unfulfilled_sales_transaction",
      "sales_invoice_id,variance_amount",
      "sales_invoice_id",
      openInvoiceIds,
    ).catch(() => [] as UnfulfilledRow[]),
    // Lightweight projection (no long customer_name / store_name strings for 2,500+ debtors)
    fetchByIdsChunked<CustomerStatusRow>(
      baseUrl,
      token,
      "customer",
      "id,customer_code,isActive,credit_limit",
      "customer_code",
      debtorCodes,
    ).catch(() => [] as CustomerStatusRow[]),
    fetchByIdsChunked<CustomerStatusRow>(
      baseUrl,
      token,
      "customer",
      "id,customer_code,isActive,credit_limit",
      "id",
      policyCustomerIds,
    ).catch(() => [] as CustomerStatusRow[]),
    fetchByIdsChunked<CollectionDetailRow>(
      baseUrl,
      token,
      "collection_details",
      "id,collection_id,payment_method,amount,chequeDate",
      "collection_id",
      currentMonthCollectionIds,
    ).catch(() => [] as CollectionDetailRow[]),
    fetchByIdsChunked<CollectionInvoiceRow>(
      baseUrl,
      token,
      "collection_invoices",
      "id,collection_id,amount,type,source_temp_id",
      "collection_id",
      currentMonthCollectionIds,
    ).catch(() => [] as CollectionInvoiceRow[]),
    fetchByIdsChunked<BankDepositHeaderRow>(
      baseUrl,
      token,
      "bank_deposit",
      "id,status,deleted_at",
      "id",
      depositIds,
    ).catch(() => [] as BankDepositHeaderRow[]),
    draftIds.length > 0
      ? fetchDirectusSumAndCount(
          baseUrl,
          token,
          "ar_collection_draft_payments",
          "amount_cents",
          "id",
          draftIdFilter,
        ).catch(() => ({ count: 0, sumRaw: 0 }))
      : Promise.resolve({ count: 0, sumRaw: 0 }),
    draftIds.length > 0
      ? fetchDirectusSumAndCount(
          baseUrl,
          token,
          "ar_collection_draft_withholdings",
          "amount_cents",
          "id",
          draftIdFilter,
        ).catch(() => ({ count: 0, sumRaw: 0 }))
      : Promise.resolve({ count: 0, sumRaw: 0 }),
  ]);

  // Lookup maps
  const paymentTermsMap = new Map<number, number>();
  for (const pt of paymentTerms) {
    const days = Number(pt.payment_days);
    if (Number.isInteger(pt.id) && Number.isFinite(days) && days >= 0) {
      paymentTermsMap.set(pt.id, days);
    }
  }

  const customerByCode = new Map<string, CustomerStatusRow>();
  const customerById = new Map<number, CustomerStatusRow>();
  for (const c of [...customerStatuses, ...policyCustomerStatuses]) {
    if (c.customer_code) customerByCode.set(c.customer_code.trim(), c);
    if (Number.isInteger(c.id)) customerById.set(c.id, c);
  }

  const paidCentsByInvoice = new Map<number, number>();
  const latestPaidDateByCustomerCode = new Map<string, string>();
  const invoiceToCustomerCode = new Map<number, string>();
  for (const inv of activeCandidateInvoices) {
    if (inv.customer_code) {
      invoiceToCustomerCode.set(inv.invoice_id, inv.customer_code.trim());
    }
  }

  for (const p of invoicePayments) {
    const cents = toCents(p.paid_amount);
    if (cents > 0) {
      paidCentsByInvoice.set(
        p.invoice_id,
        (paidCentsByInvoice.get(p.invoice_id) || 0) + cents,
      );
    }
    const paidIso = extractIsoDate(p.date_paid);
    const custCode = invoiceToCustomerCode.get(p.invoice_id);
    if (paidIso && custCode) {
      const prev = latestPaidDateByCustomerCode.get(custCode);
      if (!prev || paidIso > prev) {
        latestPaidDateByCustomerCode.set(custCode, paidIso);
      }
    }
  }

  const returnCentsByInvoice = new Map<number, number>();
  for (const r of invoiceReturns) {
    returnCentsByInvoice.set(
      r.invoice_no,
      (returnCentsByInvoice.get(r.invoice_no) || 0) + toCents(r.amount),
    );
  }

  const creditMemoCentsByInvoice = new Map<number, number>();
  const debitMemoCentsByInvoice = new Map<number, number>();
  const linkedDebitMemoIds = new Set<number>();

  for (const m of invoiceMemos) {
    if (!m.invoice_id || !m.memo_id || typeof m.memo_id !== "object") continue;
    const status = (m.memo_id.status || "").trim().toUpperCase();
    if (status !== "APPROVED") continue;
    const type = Number(m.memo_id.type);
    const cents = toCents(m.amount);
    if (cents <= 0) continue;
    if (type === 1) {
      creditMemoCentsByInvoice.set(
        m.invoice_id,
        (creditMemoCentsByInvoice.get(m.invoice_id) || 0) + cents,
      );
    } else if (type === 0 || type === 2) {
      debitMemoCentsByInvoice.set(
        m.invoice_id,
        (debitMemoCentsByInvoice.get(m.invoice_id) || 0) + cents,
      );
      if (m.memo_id.id) linkedDebitMemoIds.add(Number(m.memo_id.id));
    }
  }

  const unfulfilledCentsByInvoice = new Map<number, number>();
  for (const u of invoiceUnfulfilled) {
    unfulfilledCentsByInvoice.set(
      u.sales_invoice_id,
      (unfulfilledCentsByInvoice.get(u.sales_invoice_id) || 0) +
        toCents(u.variance_amount),
    );
  }

  // Open AR, Past-Due AR, 5-Bucket Aging & Per-Customer Exposure
  interface OpenItem {
    customerCode: string;
    customerId: number | null;
    outstandingCents: number;
    daysOverdue: number;
    isCancellationRequested: boolean;
  }

  const openItems: OpenItem[] = [];

  for (const inv of activeCandidateInvoices) {
    const grossCents = toCents(
      inv.gross_amount ?? inv.net_amount ?? inv.total_amount ?? 0,
    );
    const discountCents =
      inv.gross_amount != null ? toCents(inv.discount_amount) : 0;
    const netReceivableCents = grossCents - discountCents;
    const returnsCents = returnCentsByInvoice.get(inv.invoice_id) || 0;
    const creditCents = creditMemoCentsByInvoice.get(inv.invoice_id) || 0;
    const debitCents = debitMemoCentsByInvoice.get(inv.invoice_id) || 0;
    const unfulfilledCents = unfulfilledCentsByInvoice.get(inv.invoice_id) || 0;
    const paidCents = paidCentsByInvoice.get(inv.invoice_id) || 0;

    const outstandingCents = Math.max(
      0,
      netReceivableCents -
        returnsCents -
        creditCents +
        debitCents -
        unfulfilledCents -
        paidCents,
    );

    if (outstandingCents <= 0) continue;

    const invIso = extractIsoDate(inv.invoice_date);
    const dueIso = extractIsoDate(inv.due_date);
    const dispatchIso = extractIsoDate(inv.dispatch_date);

    let termDays = 0;
    if (invIso && dueIso) {
      termDays = Math.max(0, diffDaysIso(dueIso, invIso));
    } else if (
      inv.payment_terms != null &&
      paymentTermsMap.has(Number(inv.payment_terms))
    ) {
      termDays = paymentTermsMap.get(Number(inv.payment_terms)) || 0;
    }

    let effectiveDueIso: string | null = dueIso;
    if (dispatchIso) {
      effectiveDueIso = addDaysIso(dispatchIso, termDays);
    } else if (!effectiveDueIso && invIso) {
      effectiveDueIso = addDaysIso(invIso, termDays);
    }

    const daysOverdue = effectiveDueIso
      ? diffDaysIso(businessDate, effectiveDueIso)
      : 0;

    const custCode = (inv.customer_code || "").trim() || "UNASSIGNED";
    const custRow = customerByCode.get(custCode);

    openItems.push({
      customerCode: custCode,
      customerId: custRow ? custRow.id : null,
      outstandingCents,
      daysOverdue,
      isCancellationRequested:
        (inv.transaction_status || "").trim() === "Cancellation Requested",
    });
  }

  // Standalone unapplied approved debit memos
  for (const memo of relevantMemos) {
    const status = (memo.status || "").trim().toUpperCase();
    const type = Number(memo.type);
    if (status !== "APPROVED" || (type !== 0 && type !== 2)) continue;
    if (linkedDebitMemoIds.has(memo.id)) continue;

    const remainingCents = Math.max(
      0,
      toCents(memo.amount) - toCents(memo.applied_amount),
    );
    if (remainingCents <= 0) continue;

    let custId: number | null = null;
    let custCode = "UNASSIGNED";
    if (typeof memo.customer_id === "number") {
      custId = memo.customer_id;
      custCode = customerById.get(custId)?.customer_code || `ID-${custId}`;
    } else if (memo.customer_id && typeof memo.customer_id === "object") {
      custId = memo.customer_id.id ?? null;
      custCode =
        (memo.customer_id.customer_code || "").trim() ||
        (custId
          ? customerById.get(custId)?.customer_code || `ID-${custId}`
          : "UNASSIGNED");
    }

    const createdIso = extractIsoDate(memo.created_at);
    const daysOverdue = createdIso ? diffDaysIso(businessDate, createdIso) : 0;

    openItems.push({
      customerCode: custCode,
      customerId: custId,
      outstandingCents: remainingCents,
      daysOverdue,
      isCancellationRequested: false,
    });
  }

  // Aggregate Open AR, Past-Due AR, and 5 Aging Buckets
  const bucketAcc = {
    current: { cents: 0, count: 0 },
    days1To30: { cents: 0, count: 0 },
    days31To60: { cents: 0, count: 0 },
    days61To90: { cents: 0, count: 0 },
    over90: { cents: 0, count: 0 },
  };

  let openArCents = 0;
  let pastDueArCents = 0;
  let overdueInvoiceCount = 0;
  let pendingCancellationCount = 0;
  let pendingCancellationCents = 0;

  const activeDebtorCodes = new Set<string>();
  const customerExposureMap = new Map<
    string,
    {
      customerId: number | null;
      customerCode: string;
      openCents: number;
      pastDueCents: number;
      overdueCount: number;
      oldestOverdueDays: number;
    }
  >();

  for (const item of openItems) {
    openArCents += item.outstandingCents;
    activeDebtorCodes.add(item.customerCode);

    if (item.isCancellationRequested) {
      pendingCancellationCount += 1;
      pendingCancellationCents += item.outstandingCents;
    }

    const existing = customerExposureMap.get(item.customerCode) ?? {
      customerId: item.customerId,
      customerCode: item.customerCode,
      openCents: 0,
      pastDueCents: 0,
      overdueCount: 0,
      oldestOverdueDays: 0,
    };
    existing.openCents += item.outstandingCents;

    if (item.daysOverdue <= 0) {
      bucketAcc.current.cents += item.outstandingCents;
      bucketAcc.current.count += 1;
    } else {
      pastDueArCents += item.outstandingCents;
      overdueInvoiceCount += 1;
      existing.pastDueCents += item.outstandingCents;
      existing.overdueCount += 1;
      if (item.daysOverdue > existing.oldestOverdueDays) {
        existing.oldestOverdueDays = item.daysOverdue;
      }

      if (item.daysOverdue <= 30) {
        bucketAcc.days1To30.cents += item.outstandingCents;
        bucketAcc.days1To30.count += 1;
      } else if (item.daysOverdue <= 60) {
        bucketAcc.days31To60.cents += item.outstandingCents;
        bucketAcc.days31To60.count += 1;
      } else if (item.daysOverdue <= 90) {
        bucketAcc.days61To90.cents += item.outstandingCents;
        bucketAcc.days61To90.count += 1;
      } else {
        bucketAcc.over90.cents += item.outstandingCents;
        bucketAcc.over90.count += 1;
      }
    }

    customerExposureMap.set(item.customerCode, existing);
  }

  const agingBuckets: DashboardAgingBucket[] = [
    {
      key: "current",
      label: "Current",
      amount: fromCents(bucketAcc.current.cents),
      invoiceCount: bucketAcc.current.count,
      sharePct:
        openArCents > 0 ? (bucketAcc.current.cents / openArCents) * 100 : 0,
    },
    {
      key: "days1To30",
      label: "1–30 days",
      amount: fromCents(bucketAcc.days1To30.cents),
      invoiceCount: bucketAcc.days1To30.count,
      sharePct:
        openArCents > 0 ? (bucketAcc.days1To30.cents / openArCents) * 100 : 0,
    },
    {
      key: "days31To60",
      label: "31–60 days",
      amount: fromCents(bucketAcc.days31To60.cents),
      invoiceCount: bucketAcc.days31To60.count,
      sharePct:
        openArCents > 0 ? (bucketAcc.days31To60.cents / openArCents) * 100 : 0,
    },
    {
      key: "days61To90",
      label: "61–90 days",
      amount: fromCents(bucketAcc.days61To90.cents),
      invoiceCount: bucketAcc.days61To90.count,
      sharePct:
        openArCents > 0 ? (bucketAcc.days61To90.cents / openArCents) * 100 : 0,
    },
    {
      key: "over90",
      label: "Over 90 days",
      amount: fromCents(bucketAcc.over90.cents),
      invoiceCount: bucketAcc.over90.count,
      sharePct:
        openArCents > 0 ? (bucketAcc.over90.cents / openArCents) * 100 : 0,
    },
  ];

  // Stage 3: Hydrate Top-8 Overdue Customer Names + Undeposited Check Parents in parallel
  const overdueCustomerList = Array.from(customerExposureMap.values()).filter(
    (c) => c.pastDueCents > 0,
  );
  overdueCustomerList.sort(
    (a, b) =>
      b.pastDueCents - a.pastDueCents ||
      b.oldestOverdueDays - a.oldestOverdueDays,
  );
  const topEightSlice = overdueCustomerList.slice(0, 8);
  const topEightCodes = topEightSlice
    .map((c) => c.customerCode)
    .filter((c) => c && c !== "UNASSIGNED");

  // Pre-filter undeposited check settlements before Stage 3
  const depositSlipById = new Map<number, BankDepositHeaderRow>();
  for (const slip of depositHeaders) {
    if (!slip.deleted_at) {
      depositSlipById.set(Number(slip.id), slip);
    }
  }

  const depositLineByCollectionInvoice = new Set<number>();
  const depositLineByCollectionDetail = new Map<number, BankDepositDetailRow>();
  const depositLineByCheckNo = new Map<string, BankDepositDetailRow>();

  for (const line of depositDetails) {
    const slip = line.bank_deposit_id
      ? depositSlipById.get(Number(line.bank_deposit_id))
      : undefined;
    if (line.bank_deposit_id && !slip) continue;

    if (
      line.collection_invoice_id &&
      (slip?.status || "").toUpperCase() !== "CANCELLED"
    ) {
      depositLineByCollectionInvoice.add(Number(line.collection_invoice_id));
    }
    if (line.collection_detail_id) {
      depositLineByCollectionDetail.set(Number(line.collection_detail_id), line);
    }
    const chk = (line.check_no || "").trim().toUpperCase();
    if (chk) {
      depositLineByCheckNo.set(chk, line);
    }
  }

  const undepositedCheckSettlements = checkCollectionSettlements.filter(
    (s) => !depositLineByCollectionInvoice.has(Number(s.id)),
  );
  const checkCollectionIds = Array.from(
    new Set(
      undepositedCheckSettlements
        .map((s) => Number(s.collection_id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  );

  const [topEightCustomerNames, checkParentCollections, checkCollectionDetails] =
    await Promise.all([
      topEightCodes.length > 0
        ? fetchByIdsChunked<CustomerNameRow>(
            baseUrl,
            token,
            "customer",
            "id,customer_code,customer_name,store_name",
            "customer_code",
            topEightCodes,
          ).catch(() => [] as CustomerNameRow[])
        : Promise.resolve([] as CustomerNameRow[]),
      checkCollectionIds.length > 0
        ? fetchByIdsChunked<CollectionHeaderRow>(
            baseUrl,
            token,
            "collection",
            "id,docNo,collection_receipt_no,collection_date,isPosted,isCancelled",
            "id",
            checkCollectionIds,
          ).catch(() => [] as CollectionHeaderRow[])
        : Promise.resolve([] as CollectionHeaderRow[]),
      checkCollectionIds.length > 0
        ? fetchByIdsChunked<CollectionDetailRow>(
            baseUrl,
            token,
            "collection_details",
            "id,collection_id,chequeDate,amount",
            "collection_id",
            checkCollectionIds,
          ).catch(() => [] as CollectionDetailRow[])
        : Promise.resolve([] as CollectionDetailRow[]),
    ]);

  const topCustomerNameByCode = new Map<string, CustomerNameRow>();
  for (const c of topEightCustomerNames) {
    if (c.customer_code) topCustomerNameByCode.set(c.customer_code.trim(), c);
  }

  const topOverdueCustomers: DashboardTopOverdueCustomer[] = topEightSlice.map(
    (entry) => {
      const named = topCustomerNameByCode.get(entry.customerCode);
      const statusRow = customerByCode.get(entry.customerCode);
      const displayName =
        (named?.customer_name && named.customer_name !== "0"
          ? named.customer_name
          : named?.store_name && named.store_name !== "0"
            ? named.store_name
            : entry.customerCode) || entry.customerCode;

      return {
        customerId: named?.id ?? statusRow?.id ?? entry.customerId,
        customerCode: entry.customerCode,
        customerName: displayName.trim(),
        pastDueAmount: fromCents(entry.pastDueCents),
        totalOpenAmount: fromCents(entry.openCents),
        overdueInvoiceCount: entry.overdueCount,
        oldestOverdueDays: entry.oldestOverdueDays,
        shareOfPastDuePct:
          pastDueArCents > 0 ? (entry.pastDueCents / pastDueArCents) * 100 : 0,
      };
    },
  );

  // KPI 3: Collections This Month
  const detailsByCollection = new Map<number, CollectionDetailRow[]>();
  for (const d of monthCollectionDetails) {
    if (!d.collection_id) continue;
    const arr = detailsByCollection.get(d.collection_id) || [];
    arr.push(d);
    detailsByCollection.set(d.collection_id, arr);
  }

  const settlementsByCollection = new Map<number, CollectionInvoiceRow[]>();
  for (const s of monthCollectionInvoices) {
    if (!s.collection_id) continue;
    const arr = settlementsByCollection.get(s.collection_id) || [];
    arr.push(s);
    settlementsByCollection.set(s.collection_id, arr);
  }

  let monthlyCashBankCents = 0;
  let monthlyCwtCents = 0;

  for (const col of currentMonthPostedCollections) {
    const details = detailsByCollection.get(col.id) || [];
    const settlements = settlementsByCollection.get(col.id) || [];

    let colCwtCents = 0;
    for (const s of settlements) {
      const t = (s.type || "").trim().toUpperCase();
      if (
        t === "EWT" ||
        t.includes("2307") ||
        /^ewt-/i.test(s.source_temp_id || "")
      ) {
        colCwtCents += toCents(s.amount);
      }
    }

    let detailTotalCents = 0;
    let detailCwtCents = 0;
    for (const d of details) {
      const amt = toCents(d.amount);
      if (amt <= 0) continue;
      if (Number(d.payment_method) === WITHHOLDING_METHOD_ID) {
        detailCwtCents += amt;
      } else {
        detailTotalCents += amt;
      }
    }

    const effectiveCwt = Math.max(colCwtCents, detailCwtCents);
    const headerTotalCents = toCents(col.totalAmount);

    if (detailTotalCents > 0 || effectiveCwt > 0) {
      monthlyCashBankCents +=
        detailTotalCents > 0
          ? detailTotalCents
          : Math.max(0, headerTotalCents - effectiveCwt);
      monthlyCwtCents += effectiveCwt;
    } else {
      monthlyCashBankCents += Math.max(0, headerTotalCents);
    }
  }

  const collectionsThisMonthCents = monthlyCashBankCents + monthlyCwtCents;

  // KPI 4: Checks on Hand
  let checksOnHandCents = 0;
  let datedCheckCount = 0;
  let postDatedCheckCount = 0;
  const countedReceiptRefs = new Set<string>();

  for (const chk of receivedBankChecks) {
    const chkNoKey = (chk.check_no || "").trim().toUpperCase();
    const matchedLine =
      (chk.collection_detail_id
        ? depositLineByCollectionDetail.get(Number(chk.collection_detail_id))
        : undefined) || (chkNoKey ? depositLineByCheckNo.get(chkNoKey) : undefined);
    const matchedSlip =
      matchedLine && matchedLine.bank_deposit_id
        ? depositSlipById.get(Number(matchedLine.bank_deposit_id))
        : undefined;

    const effStatus = resolveEffectiveCheckStatus(
      chk.status || "RECEIVED",
      matchedLine?.deposit_status ?? null,
      matchedSlip?.status ?? null,
    );

    if (
      effStatus === "PENDING" ||
      effStatus === "RECEIVED" ||
      effStatus === "ON_HAND"
    ) {
      const cents = toCents(chk.amount);
      if (cents > 0) {
        checksOnHandCents += cents;
        const chkIso = extractIsoDate(chk.check_date);
        const isPdc =
          parseFlag(chk.is_pdc) || (chkIso !== null && chkIso > businessDate);
        if (isPdc) postDatedCheckCount += 1;
        else datedCheckCount += 1;
      }
    }

    if (chk.source_ref && chk.source_ref.trim()) {
      countedReceiptRefs.add(chk.source_ref.trim().toUpperCase());
    }
  }

  if (undepositedCheckSettlements.length > 0) {
    const parentMap = new Map(
      checkParentCollections.map((c) => [Number(c.id), c]),
    );
    const checkDateByCollection = new Map<number, string | null>();
    for (const cd of checkCollectionDetails) {
      if (!cd.collection_id) continue;
      const iso = extractIsoDate(cd.chequeDate);
      if (iso && !checkDateByCollection.has(cd.collection_id)) {
        checkDateByCollection.set(cd.collection_id, iso);
      }
    }

    const groupedByCollection = new Map<number, number>();
    for (const s of undepositedCheckSettlements) {
      const cId = Number(s.collection_id);
      if (!cId) continue;
      groupedByCollection.set(
        cId,
        (groupedByCollection.get(cId) || 0) + toCents(s.amount),
      );
    }

    for (const [cId, amountCents] of groupedByCollection.entries()) {
      if (amountCents <= 0) continue;
      const parent = parentMap.get(cId);
      if (!parent || parseFlag(parent.isCancelled) || !parseFlag(parent.isPosted)) {
        continue;
      }
      const refA = (parent.collection_receipt_no || "").trim().toUpperCase();
      const refB = (parent.docNo || "").trim().toUpperCase();
      if (
        (refA && countedReceiptRefs.has(refA)) ||
        (refB && countedReceiptRefs.has(refB))
      ) {
        continue;
      }
      checksOnHandCents += amountCents;
      const chequeIso = checkDateByCollection.get(cId) ?? null;
      if (chequeIso && chequeIso > businessDate) {
        postDatedCheckCount += 1;
      } else {
        datedCheckCount += 1;
      }
    }
  }

  // Chart 2: Billing vs. Collections by Month (Trailing 6 Months)
  const billedCentsByMonth = new Map<string, number>();
  const collectedCentsByMonth = new Map<string, number>();
  for (const m of sixMonths) {
    billedCentsByMonth.set(m.monthKey, 0);
    collectedCentsByMonth.set(m.monthKey, 0);
  }

  for (const inv of recentInvoices) {
    if (isExcludedInvoiceStatus(inv.transaction_status, inv.payment_status)) {
      continue;
    }
    const iso = extractIsoDate(inv.invoice_date);
    if (!iso || iso > businessDate) continue;
    const mk = iso.slice(0, 7);
    if (!billedCentsByMonth.has(mk)) continue;
    const gross = toCents(
      inv.gross_amount ?? inv.net_amount ?? inv.total_amount ?? 0,
    );
    const disc = inv.gross_amount != null ? toCents(inv.discount_amount) : 0;
    const netBilled = Math.max(0, gross - disc);
    billedCentsByMonth.set(mk, (billedCentsByMonth.get(mk) || 0) + netBilled);
  }

  for (const memo of relevantMemos) {
    const status = (memo.status || "").trim().toUpperCase();
    if (status !== "APPROVED") continue;
    const iso = extractIsoDate(memo.created_at);
    if (!iso || iso > businessDate) continue;
    const mk = iso.slice(0, 7);
    if (!billedCentsByMonth.has(mk)) continue;
    const amt = toCents(memo.amount);
    const type = Number(memo.type);
    if (type === 1) {
      billedCentsByMonth.set(mk, (billedCentsByMonth.get(mk) || 0) - amt);
    } else if (type === 0 || type === 2) {
      billedCentsByMonth.set(mk, (billedCentsByMonth.get(mk) || 0) + amt);
    }
  }

  for (const sr of recentSalesReturns) {
    if (sr.deleted_at) continue;
    const status = (sr.status || "").trim().toUpperCase();
    if (
      status === "CANCELLED" ||
      status === "VOID" ||
      status === "REJECTED" ||
      (!parseFlag(sr.isPosted) && !parseFlag(sr.isReceived) && status !== "APPROVED")
    ) {
      continue;
    }
    const iso = extractIsoDate(sr.return_date);
    if (!iso || iso > businessDate) continue;
    const mk = iso.slice(0, 7);
    if (!billedCentsByMonth.has(mk)) continue;
    billedCentsByMonth.set(
      mk,
      (billedCentsByMonth.get(mk) || 0) - toCents(sr.total_amount),
    );
  }

  for (const col of validPostedRecentCollections) {
    const iso = extractIsoDate(col.collection_date);
    if (!iso || iso > businessDate) continue;
    const mk = iso.slice(0, 7);
    if (!collectedCentsByMonth.has(mk)) continue;
    if (mk === currentMonthKey) continue;
    collectedCentsByMonth.set(
      mk,
      (collectedCentsByMonth.get(mk) || 0) + Math.max(0, toCents(col.totalAmount)),
    );
  }
  collectedCentsByMonth.set(currentMonthKey, collectionsThisMonthCents);

  const billingVsCollections: DashboardMonthlyBillingCollectionPoint[] =
    sixMonths.map((m) => ({
      monthKey: m.monthKey,
      monthLabel: m.monthLabel,
      billedAmount: fromCents(Math.max(0, billedCentsByMonth.get(m.monthKey) || 0)),
      collectedAmount: fromCents(
        Math.max(0, collectedCentsByMonth.get(m.monthKey) || 0),
      ),
    }));

  // 4 Live DB-Backed Alerts
  const pendingMemos = relevantMemos.filter((m) => {
    const s = (m.status || "").trim().toUpperCase();
    return s === "FOR APPROVAL" || s === "PENDING" || s === "PENDING APPROVAL";
  });
  const pendingMemoCents = pendingMemos.reduce(
    (sum, m) => sum + toCents(m.amount),
    0,
  );
  const totalPendingApprovalsCount =
    pendingMemos.length + pendingCancellationCount;
  const totalPendingApprovalsCents =
    pendingMemoCents + pendingCancellationCents;

  // Unposted Drafts (SQL-aggregated draft cents + SQL-aggregated unposted pouch totals)
  const entryDraftCents =
    Math.max(0, Math.round(draftPaymentsAgg.sumRaw)) +
    Math.max(0, Math.round(draftWithholdingsAgg.sumRaw));
  const unpostedPouchesCount = Math.max(0, unpostedPouchesAgg.count);
  const unpostedPouchesCents = toCents(unpostedPouchesAgg.sumRaw);
  const combinedUnpostedCount = arDrafts.length + unpostedPouchesCount;
  const combinedUnpostedCents = entryDraftCents + unpostedPouchesCents;

  // Customers Needing Follow-up
  let needsFollowUpCount = 0;
  let needsFollowUpCents = 0;
  for (const exp of overdueCustomerList) {
    const cust =
      customerByCode.get(exp.customerCode) ||
      (exp.customerId ? customerById.get(exp.customerId) : undefined);
    const isActive = cust ? parseFlag(cust.isActive) : true;
    if (!isActive) continue;

    const lastPaidIso = latestPaidDateByCustomerCode.get(exp.customerCode);
    const hadRecentPayment =
      lastPaidIso !== undefined && lastPaidIso >= sevenDaysAgoIso;

    if (exp.oldestOverdueDays >= 7 && !hadRecentPayment) {
      needsFollowUpCount += 1;
      needsFollowUpCents += exp.pastDueCents;
    }
  }

  // Customers on Credit Hold
  const heldCustomerIds = new Set<number>(policyCustomerIds);
  let heldOpenArCents = 0;
  for (const cId of heldCustomerIds) {
    const code = customerById.get(cId)?.customer_code?.trim();
    if (code && customerExposureMap.has(code)) {
      heldOpenArCents += customerExposureMap.get(code)!.openCents;
    }
  }

  let overCreditLimitCount = 0;
  for (const exp of customerExposureMap.values()) {
    const cust = customerByCode.get(exp.customerCode);
    if (!cust || !parseFlag(cust.isActive)) continue;
    const limitCents = toCents(cust.credit_limit);
    if (limitCents > 0 && exp.openCents > limitCents) {
      overCreditLimitCount += 1;
    }
  }

  const alerts: DashboardActionAlert[] = [
    {
      key: "pending_approvals",
      title: "Pending approvals",
      subtitle:
        totalPendingApprovalsCount > 0
          ? `${pendingMemos.length} memo(s) · ${pendingCancellationCount} cancellation request(s)`
          : "No pending memos or cancellation requests",
      count: totalPendingApprovalsCount,
      amount:
        totalPendingApprovalsCount > 0
          ? fromCents(totalPendingApprovalsCents)
          : null,
      href: "/fm/accounting/customers-memo-approval",
      actionLabel: "Review",
      severity: totalPendingApprovalsCount > 0 ? "warning" : "clear",
    },
    {
      key: "unposted_drafts",
      title: "Unposted drafts",
      subtitle:
        combinedUnpostedCount > 0
          ? `${arDrafts.length} collection entry draft(s) · ${unpostedPouchesCount} unposted pouch(es)`
          : "All collection drafts and pouches are posted",
      count: combinedUnpostedCount,
      amount:
        combinedUnpostedCount > 0 ? fromCents(combinedUnpostedCents) : null,
      href:
        arDrafts.length > 0
          ? "/fm/collection-and-receivables/collection-entries"
          : "/fm/treasury/collection-posting/treasury",
      actionLabel: "Post drafts",
      severity: combinedUnpostedCount > 0 ? "info" : "clear",
    },
    {
      key: "needs_follow_up",
      title: "Customers needing follow-up",
      subtitle:
        needsFollowUpCount > 0
          ? "Active overdue ≥ 7 days with no collection in last 7 days"
          : "No overdue accounts without recent activity",
      count: needsFollowUpCount,
      amount: needsFollowUpCount > 0 ? fromCents(needsFollowUpCents) : null,
      href: "/fm/accounting/accounts-receivable?arStatus=Overdue",
      actionLabel: "Follow up",
      severity: needsFollowUpCount > 0 ? "critical" : "clear",
    },
    {
      key: "credit_hold",
      title: "Customers on credit hold",
      subtitle:
        heldCustomerIds.size > 0
          ? overCreditLimitCount > 0
            ? `${heldCustomerIds.size} policy credit hold(s) · ${overCreditLimitCount} over credit limit`
            : `${heldCustomerIds.size} account(s) restricted from check / credit billing`
          : overCreditLimitCount > 0
            ? `0 on policy hold · ${overCreditLimitCount} customer(s) currently over credit limit`
            : "No customers currently on credit hold",
      count: heldCustomerIds.size,
      amount: heldOpenArCents > 0 ? fromCents(heldOpenArCents) : null,
      href: "/fm/collection-and-receivables/statement-of-account",
      actionLabel: "Inspect",
      severity: heldCustomerIds.size > 0 ? "warning" : "clear",
    },
  ];

  const checksOnHandCount = datedCheckCount + postDatedCheckCount;

  return {
    businessDate,
    currentMonthLabel: currentMonth.monthLabel,
    kpis: {
      openAr: fromCents(openArCents),
      openInvoiceCount: openItems.length,
      activeDebtorCount: activeDebtorCodes.size,
      pastDueAr: fromCents(pastDueArCents),
      overdueInvoiceCount,
      overdueCustomerCount: overdueCustomerList.length,
      pastDueSharePct:
        openArCents > 0 ? (pastDueArCents / openArCents) * 100 : 0,
      collectionsThisMonth: fromCents(collectionsThisMonthCents),
      collectionsCashBankAmount: fromCents(monthlyCashBankCents),
      collectionsCwtAmount: fromCents(monthlyCwtCents),
      monthlyReceiptCount: currentMonthPostedCollections.length,
      checksOnHandAmount: fromCents(checksOnHandCents),
      checksOnHandCount,
      datedCheckCount,
      postDatedCheckCount,
    },
    agingBuckets,
    billingVsCollections,
    topOverdueCustomers,
    alerts,
  };
}

function triggerBackgroundRevalidate(): Promise<ARCollectionsDashboardData> {
  if (inFlightPromise) return inFlightPromise;

  const promise = (async () => {
    const data = await buildDashboardPayload();
    const now = Date.now();
    cachedEntry = {
      data,
      freshUntil: now + CACHE_TTL_MS,
      staleUntil: now + SWR_TTL_MS,
    };
    return data;
  })();

  inFlightPromise = promise;
  promise.finally(() => {
    inFlightPromise = null;
  }).catch((err) => {
    console.warn("[ARCollectionsDashboard SWR Background Refresh Error]:", err);
  });

  return promise;
}

async function getDashboardData(
  forceRefresh: boolean,
): Promise<ARCollectionsDashboardData> {
  const now = Date.now();

  if (!forceRefresh && cachedEntry) {
    if (now < cachedEntry.freshUntil) {
      return cachedEntry.data;
    }
    if (now < cachedEntry.staleUntil) {
      void triggerBackgroundRevalidate();
      return cachedEntry.data;
    }
  }

  return triggerBackgroundRevalidate();
}

export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;

  if (!token) {
    return NextResponse.json(
      { ok: false, message: "Unauthorized: Missing access token" },
      { status: 401 },
    );
  }

  const claims = decodeJwtPayload(token);
  if (
    process.env.NEXT_PUBLIC_AUTH_DISABLED !== "true" &&
    (!claims || (typeof claims.exp === "number" && claims.exp * 1000 <= Date.now()))
  ) {
    return NextResponse.json(
      { ok: false, message: "Unauthorized: Session expired" },
      { status: 401 },
    );
  }

  const { searchParams } = new URL(request.url);
  const forceRefresh = searchParams.get("refresh") === "true";

  try {
    const data = await getDashboardData(forceRefresh);
    return NextResponse.json(
      { ok: true, data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to load AR & collections dashboard.";
    console.error("[ARCollectionsDashboard API GET Error]:", message);
    return NextResponse.json(
      { ok: false, message },
      { status: 502 },
    );
  }
}
