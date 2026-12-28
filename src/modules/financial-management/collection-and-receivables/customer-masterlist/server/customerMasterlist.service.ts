import "server-only";
import { randomUUID } from "node:crypto";
import {
  addDaysIso,
  type AuthenticatedActor,
  CustomerMasterlistHttpError,
  diffDaysIso,
  type DirectusConfig,
  directusRequest,
  extractIsoDate,
  fetchByIdsChunked,
  fetchDirectusRows,
  fetchPaginatedFast,
  parseFlag,
  toCents,
} from "./directusClient";
import {
  type AccountOwnerOption,
  type AtcRateOption,
  type BillingType,
  type BirRegistrationType,
  type CustomerFieldDiff,
  type CustomerFullProfile,
  type CustomerHistoryEntry,
  type CustomerListFilters,
  type CustomerMasterlistKpis,
  type CustomerMasterlistListResponse,
  type CustomerMasterlistLookups,
  type CustomerMasterlistRow,
  type CustomerProfileCreditItem,
  type CustomerProfileInvoice,
  type CustomerProfileReceipt,
  type CustomerProfileSubscription,
  type CustomerType,
  type DiscountApplicableDoc,
  type DiscountMode,
  type InvoiceSoaDelivery,
  type OverpaymentPolicy,
  PAYMENT_TERM_OPTIONS,
  type PaymentTermCode,
  type PsgcAddressData,
  SUBSCRIPTION_CYCLE_OPTIONS,
  type SubscriptionCycle,
  type SubscriptionPlanOption,
  type SubscriptionStatus,
  type VatTreatmentType,
} from "../types";
import type {
  CustomerFormValues,
  CustomerStatusTogglePayload,
} from "../schemas/customerMasterlist.schema";
import {
  buildCustomerFieldDiffs,
  formatAddressLine,
  formatTinInput,
  parseTinParts,
  pctInputToBps,
  phpInputToCentavos,
} from "../utils/formatters";

interface RawCustomerRow {
  id: number;
  customer_code: string | null;
  customer_name: string | null;
  store_name?: string | null;
  customer_tin?: string | null;
  brgy?: string | null;
  city?: string | null;
  province?: string | null;
  contact_number?: string | null;
  customer_email?: string | null;
  tel_number?: string | null;
  payment_term?: number | { id?: number } | null;
  discount_type?: number | { id?: number } | null;
  credit_limit?: number | string | null;
  company_code?: number | null;
  isActive?: unknown;
  isVAT?: unknown;
  isEWT?: unknown;
  latitude?: number | string | null;
  longitude?: number | string | null;
}

type RawPolicyRow = Record<string, unknown>;

interface RawPaymentTermRow {
  id: number;
  payment_name?: string | null;
  payment_days?: number | string | null;
}

interface RawUserRow {
  user_id: number;
  user_fname?: string | null;
  user_lname?: string | null;
  user_email?: string | null;
  is_deleted?: unknown;
  is_blocked?: unknown;
  company_id?: number | string | null;
}

interface RawAtcRow {
  rate_id?: number;
  atc_code?: string | null;
  rate?: number | string | null;
  description?: string | null;
  effective_from?: string | null;
}

interface RawSubscriptionPlanRow {
  id: string | number;
  plan_name?: string | null;
  description?: string | null;
  is_custom_pricing?: unknown;
  monthly_price_cents?: number | string | null;
  allowed_cycles?: unknown;
  status?: string | null;
}

interface RawSubscriptionRow {
  id: string | number;
  subscription_no?: string | null;
  customer_id: number | string;
  plan_id?: string | null;
  billing_cycle?: string | null;
  start_date?: string | null;
  amount_cents?: number | string | null;
  status?: string | null;
}

interface SalesInvoiceRow {
  invoice_id: number;
  invoice_no?: string | null;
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
  invoice_id: number | { invoice_id?: number; invoice_no?: string } | null;
  paid_amount: number | string | null;
  date_paid?: string | null;
  collection_id?:
    | number
    | {
        id?: number;
        collection_receipt_no?: string | null;
        docNo?: string | null;
        collection_date?: string | null;
        isPosted?: unknown;
        isCancelled?: unknown;
      }
    | null;
}

interface ReturnAllocRow {
  invoice_no: number | string;
  amount: number | string | null;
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

interface UnfulfilledRow {
  sales_invoice_id: number;
  variance_amount: number | string | null;
}

const DEFAULT_SAMPLE_PLANS: SubscriptionPlanOption[] = [
  {
    id: "STARTER",
    name: "Starter",
    description: "Standard starter subscription tier",
    monthlyPriceCents: 500_000,
    isCustomPricing: false,
    allowedCycles: ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL"],
  },
  {
    id: "BUSINESS",
    name: "Business",
    description: "Business operations subscription tier",
    monthlyPriceCents: 1_000_000,
    isCustomPricing: false,
    allowedCycles: ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL"],
  },
  {
    id: "ENTERPRISE",
    name: "Enterprise",
    description: "Enterprise multi-branch subscription tier",
    monthlyPriceCents: 2_500_000,
    isCustomPricing: false,
    allowedCycles: ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL"],
  },
  {
    id: "CUSTOM",
    name: "Custom",
    description: "Custom contracted recurring rate set per subscription",
    monthlyPriceCents: 0,
    isCustomPricing: true,
    allowedCycles: ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL"],
  },
];

const DEFAULT_ATC_FALLBACK: AtcRateOption[] = [
  { code: "WC158", ratePct: 1, label: "WC158 — 1% Income payments on purchases of goods (Top Withholding Agent)" },
  { code: "WC160", ratePct: 2, label: "WC160 — 2% Income payments on purchases of services (Top Withholding Agent)" },
  { code: "WI158", ratePct: 1, label: "WI158 — 1% Purchase of goods (Individual)" },
  { code: "WI160", ratePct: 2, label: "WI160 — 2% Purchase of services (Individual)" },
  { code: "WC010", ratePct: 10, label: "WC010 — 10% Professional / consultancy / management fees (Corporate)" },
  { code: "WC100", ratePct: 5, label: "WC100 — 5% Rentals of real / personal property" },
  { code: "WV010", ratePct: 5, label: "WV010 — 5% Government withholding VAT on goods & services" },
];

function asStr(val: unknown): string | null {
  if (typeof val === "string") {
    const t = val.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof val === "number" && Number.isFinite(val)) return String(val);
  return null;
}

function asNullableInt(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function asNullableFloat(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseJsonArray<T extends string>(val: unknown, allowed: readonly T[]): T[] {
  let arr: unknown[] = [];
  if (Array.isArray(val)) {
    arr = val;
  } else if (typeof val === "string" && val.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  return arr
    .map((item) => String(item).trim().toUpperCase() as T)
    .filter((item) => allowed.includes(item));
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

function mapDaysToPaymentTermCode(days: number | null | undefined): PaymentTermCode | null {
  if (days === null || days === undefined || !Number.isFinite(days)) return null;
  if (days <= 0) return "COD";
  if (days <= 7) return "NET_7";
  if (days <= 15) return "NET_15";
  if (days <= 30) return "NET_30";
  if (days <= 45) return "NET_45";
  return "NET_60";
}

function resolvePaymentTermLabel(code: PaymentTermCode | null): string | null {
  if (!code) return null;
  return PAYMENT_TERM_OPTIONS.find((o) => o.value === code)?.label ?? code;
}

function normalizeTinFromLegacy(rawTin: string | null | undefined): string | null {
  if (!rawTin) return null;
  const trimmed = rawTin.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 9) return trimmed;
  if (digits.length === 9) return formatTinInput(`${digits}00000`);
  if (digits.length < 14) {
    return formatTinInput(`${digits.slice(0, 9)}${digits.slice(9).padStart(5, "0")}`);
  }
  return formatTinInput(digits.slice(0, 14));
}

function extractPsgcAddress(
  policy: RawPolicyRow | null,
  prefix: "reg" | "bill",
  fallbackCustomer?: RawCustomerRow,
): PsgcAddressData {
  return {
    regionCode: asStr(policy?.[`${prefix}_region_code`]) || "",
    regionName: asStr(policy?.[`${prefix}_region_name`]) || "",
    provinceCode: asStr(policy?.[`${prefix}_province_code`]) || "",
    provinceName:
      asStr(policy?.[`${prefix}_province_name`]) ||
      (prefix === "reg" ? asStr(fallbackCustomer?.province) || "" : ""),
    cityCode: asStr(policy?.[`${prefix}_city_code`]) || "",
    cityName:
      asStr(policy?.[`${prefix}_city_name`]) ||
      (prefix === "reg" ? asStr(fallbackCustomer?.city) || "" : ""),
    brgyCode: asStr(policy?.[`${prefix}_brgy_code`]) || "",
    brgyName:
      asStr(policy?.[`${prefix}_brgy_name`]) ||
      (prefix === "reg" ? asStr(fallbackCustomer?.brgy) || "" : ""),
    street: asStr(policy?.[`${prefix}_street`]) || "",
    unitBuilding: asStr(policy?.[`${prefix}_unit_building`]) || "",
    zipCode: asStr(policy?.[`${prefix}_zip_code`]) || "",
    landmark: asStr(policy?.[`${prefix}_landmark`]) || "",
  };
}

function normalizeExcessPolicyToMasterlist(raw: string | null): OverpaymentPolicy | null {
  if (!raw) return null;
  const up = raw.toUpperCase();
  if (up === "RETAIN_CREDIT" || up === "CUSTOMER_CREDIT") return "RETAIN_CREDIT";
  if (up === "REFUND" || up === "REFUND_REQUEST") return "REFUND";
  if (up === "OTHER_INCOME") return "OTHER_INCOME";
  if (up === "CASHIER_DECIDES") return "CASHIER_DECIDES";
  return null;
}

async function fetchLookupBundle(
  config: DirectusConfig,
  actor: AuthenticatedActor,
): Promise<{
  lookups: CustomerMasterlistLookups;
  paymentTermsById: Map<number, RawPaymentTermRow>;
  usersById: Map<number, string>;
}> {
  const [rawUsers, rawPaymentTerms, rawAtcRates, rawPlans] = await Promise.all([
    fetchDirectusRows<RawUserRow>(
      config,
      `items/user?fields=user_id,user_fname,user_lname,user_email,is_deleted,is_blocked,company_id&limit=-1`,
    ).catch(() => []),
    fetchDirectusRows<RawPaymentTermRow>(
      config,
      `items/payment_terms?fields=id,payment_name,payment_days&limit=-1`,
    ).catch(() => []),
    fetchDirectusRows<RawAtcRow>(
      config,
      `items/tax_withholding_rates?fields=rate_id,atc_code,rate,effective_from&filter[atc_code][_nnull]=true&sort=-effective_from&limit=-1`,
    ).catch(() => []),
    fetchDirectusRows<RawSubscriptionPlanRow>(
      config,
      `items/ar_subscription_plans?fields=id,plan_name,description,is_custom_pricing,monthly_price_cents,allowed_cycles,status&filter[status][_eq]=Active&limit=-1`,
    ).catch(() => []),
  ]);

  const usersById = new Map<number, string>();
  const accountOwners: AccountOwnerOption[] = [];

  for (const u of rawUsers) {
    const id = Number(u.user_id);
    if (!Number.isInteger(id) || id <= 0) continue;
    const fullName =
      [u.user_fname?.trim(), u.user_lname?.trim()].filter(Boolean).join(" ") ||
      u.user_email?.trim() ||
      `User #${id}`;
    usersById.set(id, fullName);

    if (parseFlag(u.is_deleted) || parseFlag(u.is_blocked)) continue;
    if (
      actor.companyId &&
      u.company_id != null &&
      Number(u.company_id) !== actor.companyId
    ) {
      continue;
    }
    accountOwners.push({
      id,
      name: fullName,
      email: u.user_email ?? null,
    });
  }
  accountOwners.sort((a, b) => a.name.localeCompare(b.name));

  const paymentTermsById = new Map<number, RawPaymentTermRow>();
  for (const pt of rawPaymentTerms) {
    paymentTermsById.set(Number(pt.id), pt);
  }

  const seenAtc = new Set<string>();
  const atcOptions: AtcRateOption[] = [];
  for (const r of rawAtcRates) {
    const code = asStr(r.atc_code)?.toUpperCase();
    if (!code || seenAtc.has(code)) continue;
    seenAtc.add(code);
    const rawNum = Number(r.rate);
    const ratePct = Number.isFinite(rawNum)
      ? rawNum <= 1
        ? Number((rawNum * 100).toFixed(2))
        : Number(rawNum.toFixed(2))
      : 0;
    atcOptions.push({
      code,
      ratePct,
      label: `${code} — ${ratePct}% Creditable Withholding Tax`,
    });
  }
  if (atcOptions.length === 0) {
    atcOptions.push(...DEFAULT_ATC_FALLBACK);
  } else {
    atcOptions.sort((a, b) => a.code.localeCompare(b.code));
  }

  let subscriptionPlans: SubscriptionPlanOption[] = rawPlans
    .filter((p) => asStr(p.plan_name))
    .map((p) => {
      const cycles = parseJsonArray(p.allowed_cycles, [
        "MONTHLY",
        "QUARTERLY",
        "SEMI_ANNUAL",
        "ANNUAL",
      ] as const);
      return {
        id: String(p.id),
        name: asStr(p.plan_name) || String(p.id),
        description: asStr(p.description),
        monthlyPriceCents: asNullableInt(p.monthly_price_cents) ?? 0,
        isCustomPricing: parseFlag(p.is_custom_pricing),
        allowedCycles:
          cycles.length > 0
            ? cycles
            : (["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL"] as SubscriptionCycle[]),
      };
    });

  if (subscriptionPlans.length === 0) {
    subscriptionPlans = DEFAULT_SAMPLE_PLANS;
  }

  return {
    lookups: {
      accountOwners,
      atcOptions,
      subscriptionPlans,
    },
    paymentTermsById,
    usersById,
  };
}

interface CustomerArSummary {
  openArCents: number;
  overdueArCents: number;
  overdueInvoiceCount: number;
}

async function computeOpenArByCustomerCode(
  config: DirectusConfig,
  businessDate: string,
  paymentTermsById: Map<number, RawPaymentTermRow>,
): Promise<Map<string, CustomerArSummary>> {
  const openInvoiceFilter =
    `filter[payment_status][_nin]=Paid,Fully%20Paid,Void,VOID,Cancelled,CANCELLED,Cancelled%20-%20Old%20Invoice,CANCELLED%20-%20OLD%20INVOICE` +
    `&filter[_or][0][isPosted][_null]=true` +
    `&filter[_or][1][isPosted][_eq]=false` +
    `&filter[_and][0][_or][0][transaction_status][_nin]=Cancelled,CANCELLED,Void,VOID,void,Not%20Fulfilled,NOT%20FULFILLED,Cancelled%20-%20Old%20Invoice,CANCELLED%20-%20OLD%20INVOICE,cancelled%20-%20old%20invoice` +
    `&filter[_and][0][_or][1][transaction_status][_null]=true`;

  const openCandidateInvoices = await fetchPaginatedFast<SalesInvoiceRow>(
    config,
    "sales_invoice",
    "invoice_id,customer_code,invoice_date,dispatch_date,due_date,payment_terms,transaction_status,payment_status,gross_amount,discount_amount,total_amount,net_amount,isPosted",
    openInvoiceFilter,
  ).catch(() => []);

  const activeInvoices = openCandidateInvoices.filter(
    (inv) =>
      !parseFlag(inv.isPosted) &&
      !isExcludedInvoiceStatus(inv.transaction_status, inv.payment_status),
  );

  const invoiceIds = activeInvoices.map((inv) => inv.invoice_id);
  if (invoiceIds.length === 0) return new Map();

  const [payments, returns, memos, unfulfilled] = await Promise.all([
    fetchByIdsChunked<{ invoice_id: number; paid_amount: number | string | null }>(
      config,
      "sales_invoice_payments",
      "invoice_id,paid_amount",
      "invoice_id",
      invoiceIds,
    ).catch(() => []),
    fetchByIdsChunked<ReturnAllocRow>(
      config,
      "sales_invoice_sales_return",
      "invoice_no,amount",
      "invoice_no",
      invoiceIds,
    ).catch(() => []),
    fetchByIdsChunked<MemoInvoiceAllocRow>(
      config,
      "customer_memo_invoices",
      "invoice_id,amount,memo_id.id,memo_id.type,memo_id.status",
      "invoice_id",
      invoiceIds,
    ).catch(() => []),
    fetchByIdsChunked<UnfulfilledRow>(
      config,
      "unfulfilled_sales_transaction",
      "sales_invoice_id,variance_amount",
      "sales_invoice_id",
      invoiceIds,
    ).catch(() => []),
  ]);

  const paidByInv = new Map<number, number>();
  for (const p of payments) {
    const id = Number(p.invoice_id);
    paidByInv.set(id, (paidByInv.get(id) || 0) + toCents(p.paid_amount));
  }

  const returnByInv = new Map<number, number>();
  for (const r of returns) {
    const id = Number(r.invoice_no);
    if (Number.isInteger(id)) {
      returnByInv.set(id, (returnByInv.get(id) || 0) + toCents(r.amount));
    }
  }

  const creditMemoByInv = new Map<number, number>();
  const debitMemoByInv = new Map<number, number>();
  for (const m of memos) {
    const invId = Number(m.invoice_id);
    if (!Number.isInteger(invId) || !m.memo_id || typeof m.memo_id !== "object") {
      continue;
    }
    const status = (m.memo_id.status || "").trim().toUpperCase();
    if (status !== "APPROVED") continue;
    const typeNum = Number(m.memo_id.type);
    const amt = toCents(m.amount);
    if (typeNum === 2) {
      debitMemoByInv.set(invId, (debitMemoByInv.get(invId) || 0) + amt);
    } else {
      creditMemoByInv.set(invId, (creditMemoByInv.get(invId) || 0) + amt);
    }
  }

  const unfulfilledByInv = new Map<number, number>();
  for (const u of unfulfilled) {
    const id = Number(u.sales_invoice_id);
    unfulfilledByInv.set(
      id,
      (unfulfilledByInv.get(id) || 0) + toCents(u.variance_amount),
    );
  }

  const arMap = new Map<string, CustomerArSummary>();

  for (const inv of activeInvoices) {
    const code = (inv.customer_code || "").trim();
    if (!code || code === "0") continue;

    const gross = toCents(inv.gross_amount);
    const discount = toCents(inv.discount_amount);
    const fallbackTotal = toCents(inv.total_amount) || toCents(inv.net_amount);
    const baseNet = gross > 0 ? Math.max(0, gross - discount) : fallbackTotal;

    const balance = Math.max(
      0,
      baseNet +
        (debitMemoByInv.get(inv.invoice_id) || 0) -
        (paidByInv.get(inv.invoice_id) || 0) -
        (returnByInv.get(inv.invoice_id) || 0) -
        (creditMemoByInv.get(inv.invoice_id) || 0) -
        (unfulfilledByInv.get(inv.invoice_id) || 0),
    );

    if (balance <= 0) continue;

    const termRow =
      inv.payment_terms != null ? paymentTermsById.get(Number(inv.payment_terms)) : null;
    const termDays =
      termRow?.payment_days != null && Number.isFinite(Number(termRow.payment_days))
        ? Number(termRow.payment_days)
        : 0;

    let dueIso = extractIsoDate(inv.due_date);
    const dispatchIso = extractIsoDate(inv.dispatch_date);
    const invIso = extractIsoDate(inv.invoice_date);
    if (dispatchIso) {
      dueIso = addDaysIso(dispatchIso, termDays);
    } else if (!dueIso && invIso) {
      dueIso = addDaysIso(invIso, termDays);
    }

    const daysOverdue = dueIso ? diffDaysIso(businessDate, dueIso) : 0;
    const isOverdue = dueIso !== null && daysOverdue > 0;

    const entry = arMap.get(code) || {
      openArCents: 0,
      overdueArCents: 0,
      overdueInvoiceCount: 0,
    };
    entry.openArCents += balance;
    if (isOverdue) {
      entry.overdueArCents += balance;
      entry.overdueInvoiceCount += 1;
    }
    arMap.set(code, entry);
  }

  return arMap;
}

const CACHE_TTL_MS = 60_000;
const SWR_TTL_MS = 300_000;

interface CachedMasterlistDataset {
  allRows: CustomerMasterlistRow[];
  kpis: CustomerMasterlistKpis;
  lookups: CustomerMasterlistLookups;
  businessDate: string;
}

let cachedDataset: {
  data: CachedMasterlistDataset;
  freshUntil: number;
  staleUntil: number;
} | null = null;
let inFlightDatasetPromise: Promise<CachedMasterlistDataset> | null = null;

export function invalidateCustomerMasterlistCache(): void {
  cachedDataset = null;
}

async function buildMasterlistDataset(
  config: DirectusConfig,
  actor: AuthenticatedActor,
): Promise<CachedMasterlistDataset> {
  const [rawCustomers, rawPolicies, lookupBundle, liveSubscriptions] =
    await Promise.all([
      fetchPaginatedFast<RawCustomerRow>(
        config,
        "customer",
        "id,customer_code,customer_name,store_name,customer_tin,brgy,city,province,contact_number,customer_email,payment_term,credit_limit,isActive,isVAT,isEWT",
      ),
      fetchDirectusRows<RawPolicyRow>(
        config,
        `items/ar_collection_customer_policies?fields=*&limit=-1`,
      ).catch(() => []),
      fetchLookupBundle(config, actor),
      fetchDirectusRows<RawSubscriptionRow>(
        config,
        `items/ar_subscriptions?fields=id,customer_id,status&filter[status][_in]=Active,Past%20Due,Suspended&limit=-1`,
      ).catch(() => []),
    ]);

  const arByCode = await computeOpenArByCustomerCode(
    config,
    actor.businessDate,
    lookupBundle.paymentTermsById,
  );

  const policyByCustomerId = new Map<number, RawPolicyRow>();
  for (const p of rawPolicies) {
    const cid = asNullableInt(p.customer_id);
    if (cid && !policyByCustomerId.has(cid)) {
      policyByCustomerId.set(cid, p);
    }
  }

  const liveSubCountByCustomerId = new Map<number, number>();
  for (const sub of liveSubscriptions) {
    const cid = asNullableInt(sub.customer_id);
    if (cid) {
      liveSubCountByCustomerId.set(
        cid,
        (liveSubCountByCustomerId.get(cid) || 0) + 1,
      );
    }
  }

  const kpis: CustomerMasterlistKpis = {
    totalCustomers: 0,
    activeCustomers: 0,
    inactiveCustomers: 0,
    withOverdueCount: 0,
    withholdingAgentCount: 0,
    totalOpenArCents: 0,
  };

  const allRows: CustomerMasterlistRow[] = rawCustomers.map((c) => {
    const policy = policyByCustomerId.get(c.id) || null;
    const isActive = parseFlag(c.isActive);
    const status = isActive ? "ACTIVE" : "INACTIVE";
    const customerCode = (c.customer_code || `CUST-${c.id}`).trim();

    const birRegRaw = asStr(policy?.bir_registration) as BirRegistrationType | null;
    const birRegistration: BirRegistrationType | null =
      birRegRaw === "VAT_REGISTERED" || birRegRaw === "NON_VAT"
        ? birRegRaw
        : c.isVAT !== null && c.isVAT !== undefined
          ? parseFlag(c.isVAT)
            ? "VAT_REGISTERED"
            : "NON_VAT"
          : null;

    const billingTypeRaw = asStr(policy?.billing_type) as BillingType | null;
    const billingType: BillingType | null =
      billingTypeRaw === "ONE_TIME" ||
      billingTypeRaw === "SUBSCRIPTION" ||
      billingTypeRaw === "BOTH"
        ? billingTypeRaw
        : "ONE_TIME";

    const tinFormatted =
      asStr(policy?.tin_formatted) || normalizeTinFromLegacy(c.customer_tin);

    const vatTreatRaw = asStr(policy?.vat_treatment) as VatTreatmentType | null;
    const vatTreatment: VatTreatmentType | null =
      vatTreatRaw === "VATABLE" ||
      vatTreatRaw === "ZERO_RATED" ||
      vatTreatRaw === "EXEMPT"
        ? vatTreatRaw
        : birRegistration === "VAT_REGISTERED"
          ? "VATABLE"
          : null;

    const defaultAtc = asStr(policy?.atc);
    const isWithholdingAgent =
      policy?.is_withholding_agent !== undefined &&
      policy?.is_withholding_agent !== null
        ? parseFlag(policy.is_withholding_agent)
        : Boolean(defaultAtc || parseFlag(c.isEWT));

    const termCodeRaw = asStr(policy?.payment_term_code) as PaymentTermCode | null;
    let paymentTerms: PaymentTermCode | null = termCodeRaw;
    let paymentTermLabel: string | null = resolvePaymentTermLabel(termCodeRaw);

    if (!paymentTerms && c.payment_term != null) {
      const termId =
        typeof c.payment_term === "object"
          ? Number(c.payment_term.id)
          : Number(c.payment_term);
      const pt = lookupBundle.paymentTermsById.get(termId);
      if (pt) {
        paymentTerms = mapDaysToPaymentTermCode(
          pt.payment_days != null ? Number(pt.payment_days) : null,
        );
        paymentTermLabel = pt.payment_name || resolvePaymentTermLabel(paymentTerms);
      }
    }

    const policyCreditCents = asNullableInt(policy?.credit_limit_cents);
    const legacyCreditCents =
      c.credit_limit != null && Number(c.credit_limit) > 0
        ? toCents(c.credit_limit)
        : null;
    const creditLimitCents =
      policyCreditCents !== null && policyCreditCents > 0
        ? policyCreditCents
        : legacyCreditCents;

    const ar = arByCode.get(customerCode) || {
      openArCents: 0,
      overdueArCents: 0,
      overdueInvoiceCount: 0,
    };

    const accountOwnerId = asNullableInt(policy?.account_owner_id);
    const accountOwnerName = accountOwnerId
      ? lookupBundle.usersById.get(accountOwnerId) || `User #${accountOwnerId}`
      : null;

    const city = asStr(policy?.reg_city_name) || asStr(c.city);
    const prov = asStr(policy?.reg_province_name) || asStr(c.province);
    const cityProvinceLabel = [city, prov].filter(Boolean).join(", ") || null;

    kpis.totalCustomers += 1;
    if (isActive) kpis.activeCustomers += 1;
    else kpis.inactiveCustomers += 1;
    if (ar.overdueInvoiceCount > 0) kpis.withOverdueCount += 1;
    if (isWithholdingAgent) kpis.withholdingAgentCount += 1;
    kpis.totalOpenArCents += ar.openArCents;

    return {
      id: c.id,
      customerCode,
      registeredName: (c.customer_name || customerCode).trim(),
      tradeName: asStr(policy?.trade_name) || asStr(c.store_name),
      customerType: (asStr(policy?.customer_type) as CustomerType | null) || null,
      status,
      billingType,
      birRegistration,
      tinFormatted,
      vatTreatment,
      isWithholdingAgent,
      defaultAtc,
      paymentTerms,
      paymentTermLabel,
      creditLimitCents,
      openArCents: ar.openArCents,
      overdueArCents: ar.overdueArCents,
      overdueInvoiceCount: ar.overdueInvoiceCount,
      hasOverdueInvoices: ar.overdueInvoiceCount > 0,
      creditHold: parseFlag(policy?.credit_hold),
      accountOwnerId,
      accountOwnerName,
      apContactName: asStr(policy?.ap_contact_name),
      apContactEmail: asStr(policy?.ap_contact_email) || asStr(c.customer_email),
      apContactMobile: asStr(policy?.ap_contact_mobile) || asStr(c.contact_number),
      cityProvinceLabel,
      liveSubscriptionCount: liveSubCountByCustomerId.get(c.id) || 0,
    };
  });

  // Sort: Active with overdue / recently registered / alphabetical
  allRows.sort((a, b) => {
    if (a.status !== b.status) return a.status === "ACTIVE" ? -1 : 1;
    return a.registeredName.localeCompare(b.registeredName);
  });

  return {
    allRows,
    kpis,
    lookups: lookupBundle.lookups,
    businessDate: actor.businessDate,
  };
}

async function getCachedMasterlistDataset(
  config: DirectusConfig,
  actor: AuthenticatedActor,
): Promise<CachedMasterlistDataset> {
  const now = Date.now();
  if (cachedDataset && now < cachedDataset.freshUntil) {
    return cachedDataset.data;
  }

  const refresh = async (): Promise<CachedMasterlistDataset> => {
    if (!inFlightDatasetPromise) {
      inFlightDatasetPromise = buildMasterlistDataset(config, actor)
        .then((data) => {
          const ts = Date.now();
          cachedDataset = {
            data,
            freshUntil: ts + CACHE_TTL_MS,
            staleUntil: ts + SWR_TTL_MS,
          };
          return data;
        })
        .finally(() => {
          inFlightDatasetPromise = null;
        });
    }
    return inFlightDatasetPromise;
  };

  if (cachedDataset && now < cachedDataset.staleUntil) {
    void refresh().catch(() => {});
    return cachedDataset.data;
  }

  return refresh();
}

export async function listCustomers(
  config: DirectusConfig,
  actor: AuthenticatedActor,
  filters: CustomerListFilters,
  includeLookups = false,
): Promise<CustomerMasterlistListResponse> {
  const dataset = await getCachedMasterlistDataset(config, actor);

  // Apply list filters: Status, billing type, VAT registration, with overdue invoices, search
  const q = filters.search.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");

  const filtered = dataset.allRows.filter((row) => {
    if (filters.status !== "ALL" && row.status !== filters.status) return false;

    if (filters.billingType !== "ALL") {
      if (filters.billingType === "ONE_TIME") {
        if (row.billingType !== "ONE_TIME" && row.billingType !== "BOTH") {
          return false;
        }
      } else if (filters.billingType === "SUBSCRIPTION") {
        if (row.billingType !== "SUBSCRIPTION" && row.billingType !== "BOTH") {
          return false;
        }
      } else if (row.billingType !== filters.billingType) {
        return false;
      }
    }

    if (
      filters.vatRegistration !== "ALL" &&
      row.birRegistration !== filters.vatRegistration
    ) {
      return false;
    }

    if (filters.withOverdue && !row.hasOverdueInvoices) return false;

    if (q) {
      const haystack = [
        row.registeredName,
        row.tradeName,
        row.customerCode,
        row.tinFormatted,
        row.apContactName,
        row.apContactEmail,
        row.cityProvinceLabel,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      const tinDigits = (row.tinFormatted || "").replace(/\D/g, "");
      const matchesText = haystack.includes(q);
      const matchesTinDigits = qDigits.length >= 3 && tinDigits.includes(qDigits);
      if (!matchesText && !matchesTinDigits) return false;
    }

    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
  const safePage = Math.min(filters.page, totalPages);
  const start = (safePage - 1) * filters.pageSize;
  const rows = filtered.slice(start, start + filters.pageSize);

  return {
    rows,
    kpis: dataset.kpis,
    pagination: {
      page: safePage,
      pageSize: filters.pageSize,
      total,
      totalPages,
    },
    ...(includeLookups ? { lookups: dataset.lookups } : {}),
    businessDate: dataset.businessDate,
  };
}

async function assertUniqueTinAndBranch(
  config: DirectusConfig,
  tinRaw: string,
  excludeCustomerId?: number,
): Promise<{ formatted: string; tinBase: string; branchCode: string } | null> {
  const parsed = parseTinParts(tinRaw);
  if (!parsed) return null;

  // 1. Check ar_collection_customer_policies
  const existingPolicies = await fetchDirectusRows<RawPolicyRow>(
    config,
    `items/ar_collection_customer_policies?fields=customer_id,tin_base,tin_branch_code,tin_formatted&filter[tin_base][_eq]=${encodeURIComponent(
      parsed.tinBase,
    )}&limit=-1`,
  ).catch(() => []);

  for (const p of existingPolicies) {
    const cid = asNullableInt(p.customer_id);
    if (!cid || (excludeCustomerId && cid === excludeCustomerId)) continue;
    const branch = (asStr(p.tin_branch_code) || "00000").padStart(5, "0");
    if (branch === parsed.branchCode) {
      const custRows = await fetchDirectusRows<RawCustomerRow>(
        config,
        `items/customer?fields=id,customer_name,customer_code&filter[id][_eq]=${cid}&limit=1`,
      ).catch(() => []);
      const conflictName =
        custRows[0]?.customer_name || `Customer #${cid}`;
      throw new CustomerMasterlistHttpError(
        `Duplicate TIN: ${parsed.formatted} already belongs to "${conflictName}". Use a distinct branch code for a separate branch.`,
        409,
      );
    }
  }

  // 2. Check legacy `customer.customer_tin`
  const formattedPrefix = `${parsed.tinBase.slice(0, 3)}-${parsed.tinBase.slice(
    3,
    6,
  )}-${parsed.tinBase.slice(6, 9)}`;
  const legacyMatches = await fetchDirectusRows<RawCustomerRow>(
    config,
    `items/customer?fields=id,customer_name,customer_tin&filter[_or][0][customer_tin][_contains]=${encodeURIComponent(
      parsed.tinBase,
    )}&filter[_or][1][customer_tin][_contains]=${encodeURIComponent(
      formattedPrefix,
    )}&limit=50`,
  ).catch(() => []);

  for (const c of legacyMatches) {
    if (excludeCustomerId && c.id === excludeCustomerId) continue;
    const norm = normalizeTinFromLegacy(c.customer_tin);
    const legParts = parseTinParts(norm);
    if (
      legParts &&
      legParts.tinBase === parsed.tinBase &&
      legParts.branchCode === parsed.branchCode
    ) {
      throw new CustomerMasterlistHttpError(
        `Duplicate TIN: ${parsed.formatted} already belongs to "${
          c.customer_name || `Customer #${c.id}`
        }". Use a distinct branch code for a separate branch.`,
        409,
      );
    }
  }

  return parsed;
}

async function resolveLegacyPaymentTermId(
  config: DirectusConfig,
  code: PaymentTermCode | "",
): Promise<number | null> {
  if (!code) return null;
  const opt = PAYMENT_TERM_OPTIONS.find((o) => o.value === code);
  if (!opt) return null;

  const terms = await fetchDirectusRows<RawPaymentTermRow>(
    config,
    `items/payment_terms?fields=id,payment_name,payment_days&limit=-1`,
  ).catch(() => []);

  const exactDays = terms.find(
    (t) => t.payment_days != null && Number(t.payment_days) === opt.days,
  );
  if (exactDays) return Number(exactDays.id);

  const byName = terms.find((t) =>
    (t.payment_name || "").toLowerCase().includes(opt.label.toLowerCase()),
  );
  return byName ? Number(byName.id) : null;
}

async function generateNextCustomerCode(
  config: DirectusConfig,
  businessDate: string,
): Promise<string> {
  const year = businessDate.slice(0, 4);
  const prefix = `CUST-${year}-`;
  const latest = await fetchDirectusRows<{ customer_code?: string | null }>(
    config,
    `items/customer?fields=customer_code&filter[customer_code][_starts_with]=${encodeURIComponent(
      prefix,
    )}&sort=-customer_code&limit=1`,
  ).catch(() => []);

  const lastCode = latest[0]?.customer_code || "";
  const seqNum = lastCode.startsWith(prefix)
    ? Number(lastCode.slice(prefix.length)) + 1
    : 1;
  const safeSeq = Number.isInteger(seqNum) && seqNum > 0 ? seqNum : Date.now() % 100000;
  return `${prefix}${String(safeSeq).padStart(5, "0")}`;
}

async function appendCustomerHistory(
  config: DirectusConfig,
  entry: {
    customerId: number;
    companyId: number | null;
    action: CustomerHistoryEntry["action"];
    changes: CustomerFieldDiff[];
    reason?: string | null;
    actorId: number;
    actorName: string;
  },
): Promise<void> {
  try {
    await directusRequest(config, "items/ar_collection_customer_history", {
      method: "POST",
      body: {
        id: randomUUID(),
        customer_id: entry.customerId,
        company_id: entry.companyId,
        action: entry.action,
        changes_json: entry.changes,
        reason: entry.reason ?? null,
        actor_id: entry.actorId || null,
        actor_name: entry.actorName,
        created_at: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.warn(
      "[CustomerMasterlist] Could not write to ar_collection_customer_history (ensure SQL migration is applied):",
      err instanceof Error ? err.message : String(err),
    );
  }
}

function buildAuditSnapshotFromValues(
  values: CustomerFormValues,
  tinParts: { formatted: string } | null,
): Record<string, unknown> {
  const creditLimitCents = phpInputToCentavos(values.creditLimitPhp);
  const discountValueCentsOrBps =
    values.discountMode === "PERCENT"
      ? pctInputToBps(values.discountValue)
      : values.discountMode === "FIXED"
        ? phpInputToCentavos(values.discountValue)
        : null;

  return {
    customerType: values.customerType || null,
    registeredName: values.registeredName.trim(),
    tradeName: values.tradeName.trim() || null,
    registrationNo: values.registrationNo.trim() || null,
    industry: values.industry.trim() || null,
    lineOfBusiness: values.lineOfBusiness.trim() || null,
    yearInBusiness: values.yearInBusiness ? Number(values.yearInBusiness) : null,
    registeredAddress: formatAddressLine(values.registeredAddress),
    billingSameAsRegistered: values.billingSameAsRegistered,
    billingAddress: values.billingSameAsRegistered
      ? "Same as registered"
      : formatAddressLine(values.billingAddress),
    googleMapsLink: values.googleMapsLink.trim() || null,
    latitude: values.latitude || null,
    longitude: values.longitude || null,
    birRegistration: values.birRegistration || null,
    tinFormatted: tinParts?.formatted || null,
    rdoCode: values.rdoCode.trim() || null,
    vatTreatment: values.vatTreatment || null,
    vatExemptionLegalBasis: values.vatExemptionLegalBasis.trim() || null,
    vatCertificateValidUntil: values.vatCertificateValidUntil.trim() || null,
    isWithholdingAgent: values.isWithholdingAgent,
    defaultAtc: values.isWithholdingAgent ? values.defaultAtc.trim() || null : null,
    apContactName: values.apContactName.trim() || null,
    apContactPosition: values.apContactPosition.trim() || null,
    apContactEmail: values.apContactEmail.trim() || null,
    apContactMobile: values.apContactMobile.trim() || null,
    billingType: values.billingType || null,
    paymentTerms: values.paymentTerms || null,
    creditLimitCents: creditLimitCents && creditLimitCents > 0 ? creditLimitCents : null,
    discountMode: values.discountMode || null,
    discountValueCentsOrBps,
    discountAppliesTo: values.discountAppliesTo,
    partialPaymentsAllowed: values.partialPaymentsAllowed,
    overpaymentPolicy: values.overpaymentPolicy || null,
    smallOverpaymentThresholdCents: phpInputToCentavos(
      values.smallOverpaymentThresholdPhp,
    ),
    latePenaltyRateBps: pctInputToBps(values.latePenaltyRatePct),
    returnedCheckChargeCents: phpInputToCentavos(values.returnedCheckChargePhp),
    invoiceSoaDelivery: values.invoiceSoaDelivery || null,
    accountOwnerId: values.accountOwnerId ? Number(values.accountOwnerId) : null,
    gracePeriodDays: values.gracePeriodDays ? Number(values.gracePeriodDays) : null,
    autoApplyCredits: values.autoApplyCredits,
  };
}

function buildPolicyWritePayload(
  customerId: number,
  companyId: number | null,
  actorId: number,
  values: CustomerFormValues,
  tinParts: { formatted: string; tinBase: string; branchCode: string } | null,
  isCreate: boolean,
): Record<string, unknown> {
  const creditLimitCents = phpInputToCentavos(values.creditLimitPhp);
  const discountValueCentsOrBps =
    values.discountMode === "PERCENT"
      ? pctInputToBps(values.discountValue)
      : values.discountMode === "FIXED"
        ? phpInputToCentavos(values.discountValue)
        : null;

  const billAddr = values.billingSameAsRegistered
    ? values.registeredAddress
    : values.billingAddress;

  const now = new Date().toISOString();

  // Map excess_policy for compatibility with collection-entries (`customer_credit`, `refund_request`, `other_income`, or new codes)
  const excessPolicyValue = values.overpaymentPolicy || "RETAIN_CREDIT";

  return {
    ...(isCreate ? { id: randomUUID(), pilot_sources: {} } : {}),
    customer_id: customerId,
    company_id: companyId ?? 1,
    ...(isCreate ? { active: 1, credit_hold: 0 } : {}),
    full_payment: values.partialPaymentsAllowed ? 0 : 1,
    atc: values.isWithholdingAgent ? values.defaultAtc.trim() || null : null,
    excess_policy: excessPolicyValue,

    // Identity
    customer_type: values.customerType || null,
    trade_name: values.tradeName.trim() || null,
    registration_no: values.registrationNo.trim() || null,
    industry: values.industry.trim() || null,
    line_of_business: values.lineOfBusiness.trim() || null,
    year_in_business: values.yearInBusiness ? Number(values.yearInBusiness) : null,

    // Registered Address & Geotag
    reg_region_code: values.registeredAddress.regionCode || null,
    reg_region_name: values.registeredAddress.regionName || null,
    reg_province_code: values.registeredAddress.provinceCode || null,
    reg_province_name: values.registeredAddress.provinceName || null,
    reg_city_code: values.registeredAddress.cityCode || null,
    reg_city_name: values.registeredAddress.cityName || null,
    reg_brgy_code: values.registeredAddress.brgyCode || null,
    reg_brgy_name: values.registeredAddress.brgyName || null,
    reg_street: values.registeredAddress.street || null,
    reg_unit_building: values.registeredAddress.unitBuilding || null,
    reg_zip_code: values.registeredAddress.zipCode || null,
    reg_landmark: values.registeredAddress.landmark || null,
    google_maps_link: values.googleMapsLink.trim() || null,
    latitude: values.latitude ? Number(values.latitude) : null,
    longitude: values.longitude ? Number(values.longitude) : null,

    // Billing Address
    billing_same_as_registered: values.billingSameAsRegistered,
    bill_region_code: billAddr.regionCode || null,
    bill_region_name: billAddr.regionName || null,
    bill_province_code: billAddr.provinceCode || null,
    bill_province_name: billAddr.provinceName || null,
    bill_city_code: billAddr.cityCode || null,
    bill_city_name: billAddr.cityName || null,
    bill_brgy_code: billAddr.brgyCode || null,
    bill_brgy_name: billAddr.brgyName || null,
    bill_street: billAddr.street || null,
    bill_unit_building: billAddr.unitBuilding || null,
    bill_zip_code: billAddr.zipCode || null,
    bill_landmark: billAddr.landmark || null,

    // Tax Profile
    bir_registration: values.birRegistration || null,
    tin_formatted: tinParts?.formatted || null,
    tin_base: tinParts?.tinBase || null,
    tin_branch_code: tinParts?.branchCode || null,
    rdo_code: values.rdoCode.trim() || null,
    vat_treatment: values.vatTreatment || null,
    vat_exemption_legal_basis:
      values.vatTreatment === "ZERO_RATED" || values.vatTreatment === "EXEMPT"
        ? values.vatExemptionLegalBasis.trim() || null
        : null,
    vat_certificate_valid_until:
      values.vatTreatment === "ZERO_RATED" || values.vatTreatment === "EXEMPT"
        ? values.vatCertificateValidUntil.trim() || null
        : null,
    is_withholding_agent: values.isWithholdingAgent,

    // Contacts
    ap_contact_name: values.apContactName.trim() || null,
    ap_contact_position: values.apContactPosition.trim() || null,
    ap_contact_email: values.apContactEmail.trim() || null,
    ap_contact_mobile: values.apContactMobile.trim() || null,

    // Billing & Payment
    billing_type: values.billingType || null,
    payment_term_code: values.paymentTerms || null,
    credit_limit_cents:
      creditLimitCents !== null && creditLimitCents > 0 ? creditLimitCents : null,
    discount_mode: values.discountMode || null,
    discount_value_cents_or_bps: discountValueCentsOrBps,
    discount_applies_to: values.discountAppliesTo,
    small_overpayment_threshold_cents: phpInputToCentavos(
      values.smallOverpaymentThresholdPhp,
    ),
    late_penalty_rate_bps: pctInputToBps(values.latePenaltyRatePct),
    returned_check_charge_cents: phpInputToCentavos(values.returnedCheckChargePhp),
    invoice_soa_delivery: values.invoiceSoaDelivery || null,
    account_owner_id: values.accountOwnerId ? Number(values.accountOwnerId) : null,
    grace_period_days: values.gracePeriodDays ? Number(values.gracePeriodDays) : null,
    auto_apply_credits: values.autoApplyCredits,

    ...(isCreate
      ? { created_at: now, created_by: actorId || null }
      : {}),
    updated_at: now,
    updated_by: actorId || null,
  };
}

async function upsertCustomerPolicyWithFallback(
  config: DirectusConfig,
  existingPolicyId: number | string | null,
  fullPayload: Record<string, unknown>,
): Promise<void> {
  try {
    if (existingPolicyId !== null) {
      await directusRequest(
        config,
        `items/ar_collection_customer_policies/${encodeURIComponent(
          String(existingPolicyId),
        )}`,
        {
          method: "PATCH",
          body: fullPayload,
        },
      );
    } else {
      await directusRequest(config, "items/ar_collection_customer_policies", {
        method: "POST",
        body: fullPayload,
      });
    }
  } catch (err) {
    if (err instanceof CustomerMasterlistHttpError) throw err;
    // Fallback to minimal pre-existing columns if extended SQL migration has not yet run on Directus
    const minimalPayload: Record<string, unknown> = {
      customer_id: fullPayload.customer_id,
      ...(fullPayload.company_id ? { company_id: fullPayload.company_id } : {}),
      ...(fullPayload.active !== undefined ? { active: fullPayload.active } : {}),
      ...(fullPayload.credit_hold !== undefined
        ? { credit_hold: fullPayload.credit_hold }
        : {}),
      full_payment: fullPayload.full_payment,
      atc: fullPayload.atc,
      excess_policy: fullPayload.excess_policy,
    };

    try {
      if (existingPolicyId !== null) {
        await directusRequest(
          config,
          `items/ar_collection_customer_policies/${encodeURIComponent(
            String(existingPolicyId),
          )}`,
          { method: "PATCH", body: minimalPayload },
        );
      } else {
        await directusRequest(config, "items/ar_collection_customer_policies", {
          method: "POST",
          body: minimalPayload,
        });
      }
    } catch (innerErr) {
      console.warn(
        "[CustomerMasterlist] Policy write fallback warning:",
        innerErr instanceof Error ? innerErr.message : String(innerErr),
      );
    }
  }
}

export async function createCustomer(
  config: DirectusConfig,
  actor: AuthenticatedActor,
  values: CustomerFormValues,
): Promise<{ customerId: number; customerCode: string; draftSubscriptionNo: string | null }> {
  const tinParts = await assertUniqueTinAndBranch(config, values.tin);
  const legacyTermId = await resolveLegacyPaymentTermId(config, values.paymentTerms);
  const customerCode = await generateNextCustomerCode(config, actor.businessDate);

  const creditLimitCents = phpInputToCentavos(values.creditLimitPhp);
  const creditLimitPhpDecimal =
    creditLimitCents !== null && creditLimitCents > 0
      ? Number((creditLimitCents / 100).toFixed(2))
      : 0;

  // 1. Insert into core `customer` table — New customers are Active at once (`isActive = 1`)
  const coreCustomerPayload: Record<string, unknown> = {
    customer_code: customerCode,
    customer_name: values.registeredName.trim(),
    store_name: (values.tradeName.trim() || values.registeredName.trim()),
    store_signage: (values.tradeName.trim() || values.registeredName.trim()),
    customer_tin: tinParts?.formatted || null,
    brgy: values.registeredAddress.brgyName || null,
    city: values.registeredAddress.cityName || null,
    province: values.registeredAddress.provinceName || null,
    contact_number: values.apContactMobile.trim() || "",
    customer_email: values.apContactEmail.trim() || null,
    payment_term: legacyTermId,
    credit_limit: creditLimitPhpDecimal,
    isActive: 1,
    isVAT: values.birRegistration === "VAT_REGISTERED" ? 1 : 0,
    isEWT: values.isWithholdingAgent ? 1 : 0,
    ...(values.latitude ? { latitude: Number(values.latitude) } : {}),
    ...(values.longitude ? { longitude: Number(values.longitude) } : {}),
    ...(actor.companyId ? { company_code: actor.companyId } : {}),
  };

  const createdRes = await directusRequest<{ id: number }>(
    config,
    "items/customer",
    {
      method: "POST",
      body: coreCustomerPayload,
    },
  );

  const customerId = Number(createdRes.data?.id);
  if (!Number.isInteger(customerId) || customerId <= 0) {
    throw new CustomerMasterlistHttpError(
      "Failed to retrieve created customer ID from Directus.",
      500,
    );
  }

  // 2. Insert extended AR & Tax profile into `ar_collection_customer_policies`
  const policyPayload = buildPolicyWritePayload(
    customerId,
    actor.companyId,
    actor.userId,
    values,
    tinParts,
    true,
  );
  await upsertCustomerPolicyWithFallback(config, null, policyPayload);

  // 3. Record `CREATED` history entry
  const snapshot = buildAuditSnapshotFromValues(values, tinParts);
  const initialDiffs = buildCustomerFieldDiffs({}, { ...snapshot, status: "Active" });
  await appendCustomerHistory(config, {
    customerId,
    companyId: actor.companyId,
    action: "CREATED",
    changes: initialDiffs,
    actorId: actor.userId,
    actorName: actor.userName,
  });

  // 4. Wizard Step 6–7: If subscription was ticked, create the first subscription as a Draft
  let draftSubscriptionNo: string | null = null;
  if (
    (values.billingType === "SUBSCRIPTION" || values.billingType === "BOTH") &&
    values.subscriptionDraft?.planId &&
    values.subscriptionDraft?.billingCycle &&
    values.subscriptionDraft?.startDate
  ) {
    const subDraft = values.subscriptionDraft;
    const lookupBundle = await fetchLookupBundle(config, actor);
    const chosenPlan = lookupBundle.lookups.subscriptionPlans.find(
      (p) => p.id === subDraft.planId,
    );
    const cycleMeta = SUBSCRIPTION_CYCLE_OPTIONS.find(
      (c) => c.value === subDraft.billingCycle,
    );
    const months = cycleMeta?.months ?? 1;
    const customCents = phpInputToCentavos(subDraft.customAmountPhp);
    const defaultCycleCents = (chosenPlan?.monthlyPriceCents ?? 0) * months;
    const amountCents =
      customCents !== null && customCents > 0 ? customCents : defaultCycleCents;

    const year = actor.businessDate.slice(0, 4);
    draftSubscriptionNo = `SUB-DRAFT-${year}-${String(customerId).padStart(5, "0")}`;

    try {
      await directusRequest(config, "items/ar_subscriptions", {
        method: "POST",
        body: {
          id: randomUUID(),
          subscription_no: draftSubscriptionNo,
          customer_id: customerId,
          company_id: actor.companyId,
          plan_id: subDraft.planId,
          billing_cycle: subDraft.billingCycle,
          start_date: subDraft.startDate,
          next_bill_date: subDraft.startDate,
          amount_cents: amountCents,
          grace_period_days: subDraft.gracePeriodDays
            ? Number(subDraft.gracePeriodDays)
            : 7,
          auto_apply_credits: subDraft.autoApplyCredits,
          status: "Draft",
          created_by: actor.userId || null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      });

      await appendCustomerHistory(config, {
        customerId,
        companyId: actor.companyId,
        action: "SUBSCRIPTION_DRAFT_CREATED",
        changes: [
          {
            field: "subscriptionDraft",
            label: "Initial subscription draft",
            oldValue: null,
            newValue: `${draftSubscriptionNo} (${chosenPlan?.name || subDraft.planId} · ${
              cycleMeta?.label || subDraft.billingCycle
            })`,
          },
        ],
        actorId: actor.userId,
        actorName: actor.userName,
      });
    } catch (subErr) {
      console.warn(
        "[CustomerMasterlist] Initial draft subscription table not yet provisioned:",
        subErr instanceof Error ? subErr.message : String(subErr),
      );
    }
  }

  invalidateCustomerMasterlistCache();
  return { customerId, customerCode, draftSubscriptionNo };
}

function profileToAuditSnapshot(profile: CustomerFullProfile): Record<string, unknown> {
  return {
    customerType: profile.customerType,
    registeredName: profile.registeredName,
    tradeName: profile.tradeName,
    registrationNo: profile.registrationNo,
    industry: profile.industry,
    lineOfBusiness: profile.lineOfBusiness,
    yearInBusiness: profile.yearInBusiness,
    registeredAddress: formatAddressLine(profile.registeredAddress),
    billingSameAsRegistered: profile.billingSameAsRegistered,
    billingAddress: profile.billingSameAsRegistered
      ? "Same as registered"
      : formatAddressLine(profile.billingAddress),
    googleMapsLink: profile.googleMapsLink,
    latitude: profile.latitude !== null ? String(profile.latitude) : null,
    longitude: profile.longitude !== null ? String(profile.longitude) : null,
    birRegistration: profile.birRegistration,
    tinFormatted: profile.tinFormatted,
    rdoCode: profile.rdoCode,
    vatTreatment: profile.vatTreatment,
    vatExemptionLegalBasis: profile.vatExemptionLegalBasis,
    vatCertificateValidUntil: profile.vatCertificateValidUntil,
    isWithholdingAgent: profile.isWithholdingAgent,
    defaultAtc: profile.defaultAtc,
    apContactName: profile.apContactName,
    apContactPosition: profile.apContactPosition,
    apContactEmail: profile.apContactEmail,
    apContactMobile: profile.apContactMobile,
    billingType: profile.billingType,
    paymentTerms: profile.paymentTerms,
    creditLimitCents: profile.creditLimitCents,
    discountMode: profile.discountMode,
    discountValueCentsOrBps: profile.discountValueCentsOrBps,
    discountAppliesTo: profile.discountAppliesTo,
    partialPaymentsAllowed: profile.partialPaymentsAllowed,
    overpaymentPolicy: profile.overpaymentPolicy,
    smallOverpaymentThresholdCents: profile.smallOverpaymentThresholdCents,
    latePenaltyRateBps: profile.latePenaltyRateBps,
    returnedCheckChargeCents: profile.returnedCheckChargeCents,
    invoiceSoaDelivery: profile.invoiceSoaDelivery,
    accountOwnerId: profile.accountOwnerId,
    gracePeriodDays: profile.gracePeriodDays,
    autoApplyCredits: profile.autoApplyCredits,
  };
}

export async function updateCustomer(
  config: DirectusConfig,
  actor: AuthenticatedActor,
  customerId: number,
  values: CustomerFormValues,
): Promise<{ customerId: number; changesCount: number }> {
  const existingProfile = await getCustomerProfile(config, actor, customerId);
  const tinParts = await assertUniqueTinAndBranch(config, values.tin, customerId);
  const legacyTermId = await resolveLegacyPaymentTermId(config, values.paymentTerms);

  const creditLimitCents = phpInputToCentavos(values.creditLimitPhp);
  const creditLimitPhpDecimal =
    creditLimitCents !== null && creditLimitCents > 0
      ? Number((creditLimitCents / 100).toFixed(2))
      : 0;

  // 1. Update core `customer`
  await directusRequest(config, `items/customer/${customerId}`, {
    method: "PATCH",
    body: {
      customer_name: values.registeredName.trim(),
      store_name: values.tradeName.trim() || values.registeredName.trim(),
      customer_tin: tinParts?.formatted || null,
      brgy: values.registeredAddress.brgyName || null,
      city: values.registeredAddress.cityName || null,
      province: values.registeredAddress.provinceName || null,
      contact_number: values.apContactMobile.trim() || "",
      customer_email: values.apContactEmail.trim() || null,
      payment_term: legacyTermId,
      credit_limit: creditLimitPhpDecimal,
      isVAT: values.birRegistration === "VAT_REGISTERED" ? 1 : 0,
      isEWT: values.isWithholdingAgent ? 1 : 0,
      latitude: values.latitude ? Number(values.latitude) : null,
      longitude: values.longitude ? Number(values.longitude) : null,
    },
  });

  // 2. Upsert `ar_collection_customer_policies`
  const policyRows = await fetchDirectusRows<{ id?: number | string }>(
    config,
    `items/ar_collection_customer_policies?fields=id&filter[customer_id][_eq]=${customerId}&limit=1`,
  ).catch(() => []);
  const existingPolicyId = policyRows[0]?.id ?? null;

  const policyPayload = buildPolicyWritePayload(
    customerId,
    actor.companyId,
    actor.userId,
    values,
    tinParts,
    false,
  );
  await upsertCustomerPolicyWithFallback(config, existingPolicyId, policyPayload);

  // 3. Diff & write field-level history (Rule: "Edits are saved to the customer's history with the old and new values.")
  const beforeSnap = profileToAuditSnapshot(existingProfile);
  const afterSnap = buildAuditSnapshotFromValues(values, tinParts);
  const diffs = buildCustomerFieldDiffs(beforeSnap, afterSnap);

  if (diffs.length > 0) {
    await appendCustomerHistory(config, {
      customerId,
      companyId: actor.companyId,
      action: "UPDATED",
      changes: diffs,
      actorId: actor.userId,
      actorName: actor.userName,
    });
  }

  invalidateCustomerMasterlistCache();
  return { customerId, changesCount: diffs.length };
}

export async function toggleCustomerStatus(
  config: DirectusConfig,
  actor: AuthenticatedActor,
  customerId: number,
  payload: CustomerStatusTogglePayload,
): Promise<{ customerId: number; status: "ACTIVE" | "INACTIVE" }> {
  const custRows = await fetchDirectusRows<RawCustomerRow>(
    config,
    `items/customer?fields=id,customer_name,isActive&filter[id][_eq]=${customerId}&limit=1`,
  );
  const customer = custRows[0];
  if (!customer) {
    throw new CustomerMasterlistHttpError("Customer not found.", 404);
  }

  const currentlyActive = parseFlag(customer.isActive);

  if (payload.action === "deactivate") {
    if (!currentlyActive) {
      invalidateCustomerMasterlistCache();
    return { customerId, status: "INACTIVE" };
    }

    // Rule (page 11): "A customer with a live subscription (Active, Past Due or Suspended) cannot be deactivated."
    const liveSubs = await fetchDirectusRows<RawSubscriptionRow>(
      config,
      `items/ar_subscriptions?fields=id,subscription_no,status&filter[customer_id][_eq]=${customerId}&filter[status][_in]=Active,Past%20Due,Suspended&limit=5`,
    ).catch(() => []);

    if (liveSubs.length > 0) {
      const labels = liveSubs
        .map((s) => `${s.subscription_no || s.id} (${s.status})`)
        .join(", ");
      throw new CustomerMasterlistHttpError(
        `Cannot deactivate customer while they have a live subscription: ${labels}. Cancel or terminate the subscription first.`,
        409,
      );
    }

    const now = new Date().toISOString();
    await directusRequest(config, `items/customer/${customerId}`, {
      method: "PATCH",
      body: { isActive: 0 },
    });

    const policyRows = await fetchDirectusRows<{ id?: number | string }>(
      config,
      `items/ar_collection_customer_policies?fields=id&filter[customer_id][_eq]=${customerId}&limit=1`,
    ).catch(() => []);

    await upsertCustomerPolicyWithFallback(config, policyRows[0]?.id ?? null, {
      customer_id: customerId,
      active: false,
      deactivation_reason: payload.reason?.trim() || null,
      deactivated_at: now,
      deactivated_by: actor.userId || null,
      updated_at: now,
      updated_by: actor.userId || null,
    });

    await appendCustomerHistory(config, {
      customerId,
      companyId: actor.companyId,
      action: "DEACTIVATED",
      reason: payload.reason?.trim() || null,
      changes: [
        {
          field: "status",
          label: "Status",
          oldValue: "Active",
          newValue: "Inactive",
        },
      ],
      actorId: actor.userId,
      actorName: actor.userName,
    });

    invalidateCustomerMasterlistCache();
    return { customerId, status: "INACTIVE" };
  }

  // Reactivate
  if (currentlyActive) {
    invalidateCustomerMasterlistCache();
  return { customerId, status: "ACTIVE" };
  }

  const now = new Date().toISOString();
  await directusRequest(config, `items/customer/${customerId}`, {
    method: "PATCH",
    body: { isActive: 1 },
  });

  const policyRows = await fetchDirectusRows<{ id?: number | string }>(
    config,
    `items/ar_collection_customer_policies?fields=id&filter[customer_id][_eq]=${customerId}&limit=1`,
  ).catch(() => []);

  await upsertCustomerPolicyWithFallback(config, policyRows[0]?.id ?? null, {
    customer_id: customerId,
    active: true,
    deactivation_reason: null,
    deactivated_at: null,
    deactivated_by: null,
    updated_at: now,
    updated_by: actor.userId || null,
  });

  await appendCustomerHistory(config, {
    customerId,
    companyId: actor.companyId,
    action: "REACTIVATED",
    reason: payload.reason?.trim() || null,
    changes: [
      {
        field: "status",
        label: "Status",
        oldValue: "Inactive",
        newValue: "Active",
      },
    ],
    actorId: actor.userId,
    actorName: actor.userName,
  });

  invalidateCustomerMasterlistCache();
  return { customerId, status: "ACTIVE" };
}

export async function getCustomerProfile(
  config: DirectusConfig,
  actor: AuthenticatedActor,
  customerId: number,
): Promise<CustomerFullProfile> {
  const [custRows, policyRows, lookupBundle, historyRows, subRows] =
    await Promise.all([
      fetchDirectusRows<RawCustomerRow>(
        config,
        `items/customer?fields=*&filter[id][_eq]=${customerId}&limit=1`,
      ),
      fetchDirectusRows<RawPolicyRow>(
        config,
        `items/ar_collection_customer_policies?fields=*&filter[customer_id][_eq]=${customerId}&limit=1`,
      ).catch(() => []),
      fetchLookupBundle(config, actor),
      fetchDirectusRows<Record<string, unknown>>(
        config,
        `items/ar_collection_customer_history?fields=*&filter[customer_id][_eq]=${customerId}&sort=-created_at&limit=200`,
      ).catch(() => []),
      fetchDirectusRows<RawSubscriptionRow>(
        config,
        `items/ar_subscriptions?fields=*&filter[customer_id][_eq]=${customerId}&sort=-created_at&limit=50`,
      ).catch(() => []),
    ]);

  const customer = custRows[0];
  if (!customer) {
    throw new CustomerMasterlistHttpError("Customer not found.", 404);
  }

  const policy = policyRows[0] || null;
  const customerCode = (customer.customer_code || `CUST-${customer.id}`).trim();

  // Fetch customer-scoped Invoices, Payments, Credit Memos, and Returns
  const [rawInvoices, rawMemos, rawReturns] = await Promise.all([
    customer.customer_code
      ? fetchDirectusRows<SalesInvoiceRow>(
          config,
          `items/sales_invoice?fields=invoice_id,invoice_no,customer_code,invoice_date,dispatch_date,due_date,payment_terms,transaction_status,payment_status,gross_amount,discount_amount,total_amount,net_amount,isPosted&filter[customer_code][_eq]=${encodeURIComponent(
            customer.customer_code,
          )}&sort=-invoice_date&limit=250`,
        ).catch(() => [])
      : Promise.resolve([]),
    fetchDirectusRows<{
      id: number;
      memo_number?: string | null;
      amount?: number | string | null;
      applied_amount?: number | string | null;
      reason?: string | null;
      status?: string | null;
      type?: number | string | null;
      created_at?: string | null;
    }>(
      config,
      `items/customers_memo?fields=id,memo_number,amount,applied_amount,reason,status,type,created_at&filter[customer_id][_eq]=${customerId}&sort=-created_at&limit=100`,
    ).catch(() => []),
    customer.customer_code
      ? fetchDirectusRows<{
          return_id?: number;
          id?: number;
          return_number?: string | null;
          return_no?: string | null;
          return_date?: string | null;
          total_amount?: number | string | null;
          status?: string | null;
          isPosted?: unknown;
          isReceived?: unknown;
          remarks?: string | null;
        }>(
          config,
          `items/sales_return?fields=*&filter[customer_code][_eq]=${encodeURIComponent(
            customer.customer_code,
          )}&limit=100`,
        ).catch(() => [])
      : Promise.resolve([]),
  ]);

  const invoiceIds = rawInvoices.map((i) => i.invoice_id);
  const [invPayments, invReturns, invMemos, invUnfulfilled] =
    invoiceIds.length > 0
      ? await Promise.all([
          fetchByIdsChunked<PaymentRow>(
            config,
            "sales_invoice_payments",
            "invoice_id,paid_amount,date_paid,collection_id.id,collection_id.collection_receipt_no,collection_id.docNo,collection_id.collection_date,collection_id.isPosted,collection_id.isCancelled",
            "invoice_id",
            invoiceIds,
          ).catch(() => []),
          fetchByIdsChunked<ReturnAllocRow>(
            config,
            "sales_invoice_sales_return",
            "invoice_no,amount",
            "invoice_no",
            invoiceIds,
          ).catch(() => []),
          fetchByIdsChunked<MemoInvoiceAllocRow>(
            config,
            "customer_memo_invoices",
            "invoice_id,amount,memo_id.id,memo_id.type,memo_id.status",
            "invoice_id",
            invoiceIds,
          ).catch(() => []),
          fetchByIdsChunked<UnfulfilledRow>(
            config,
            "unfulfilled_sales_transaction",
            "sales_invoice_id,variance_amount",
            "sales_invoice_id",
            invoiceIds,
          ).catch(() => []),
        ])
      : [[], [], [], []];

  const paidByInv = new Map<number, number>();
  const receiptCollectionIds = new Set<number>();
  const receiptFallbackMap = new Map<number, CustomerProfileReceipt>();

  for (const p of invPayments) {
    const invId =
      typeof p.invoice_id === "object" && p.invoice_id
        ? Number(p.invoice_id.invoice_id)
        : Number(p.invoice_id);
    const amt = toCents(p.paid_amount);
    if (Number.isInteger(invId)) {
      paidByInv.set(invId, (paidByInv.get(invId) || 0) + amt);
    }

    if (p.collection_id && typeof p.collection_id === "object" && p.collection_id.id) {
      const cid = Number(p.collection_id.id);
      receiptCollectionIds.add(cid);
      const existing = receiptFallbackMap.get(cid);
      const cancelled = parseFlag(p.collection_id.isCancelled);
      const posted = parseFlag(p.collection_id.isPosted);
      receiptFallbackMap.set(cid, {
        id: cid,
        receiptNo:
          p.collection_id.collection_receipt_no ||
          p.collection_id.docNo ||
          `CR-${cid}`,
        collectionDate: extractIsoDate(
          p.collection_id.collection_date || p.date_paid,
        ),
        paymentMode: "Collection Receipt",
        amountCents: (existing?.amountCents || 0) + amt,
        cwtCents: 0,
        status: cancelled ? "Voided" : posted ? "Posted" : "Draft",
      });
    }
  }

  // Enrich receipt payment modes & CWT from `collection_details` + `payment_methods`
  let receipts: CustomerProfileReceipt[] = Array.from(receiptFallbackMap.values());
  if (receiptCollectionIds.size > 0) {
    const colIds = Array.from(receiptCollectionIds);
    const [colDetails, payMethods] = await Promise.all([
      fetchByIdsChunked<{
        collection_id: number;
        payment_method: number | null;
        amount: number | string | null;
      }>(
        config,
        "collection_details",
        "collection_id,payment_method,amount",
        "collection_id",
        colIds,
      ).catch(() => []),
      fetchDirectusRows<{ method_id: number; method_name: string | null }>(
        config,
        `items/payment_methods?fields=method_id,method_name&limit=-1`,
      ).catch(() => []),
    ]);

    const methodMap = new Map<number, string>(
      payMethods.map((m) => [Number(m.method_id), m.method_name || `Method #${m.method_id}`]),
    );

    const detailsByCol = new Map<
      number,
      { cashCents: number; cwtCents: number; modes: Set<string> }
    >();
    for (const d of colDetails) {
      const cid = Number(d.collection_id);
      const cur = detailsByCol.get(cid) || {
        cashCents: 0,
        cwtCents: 0,
        modes: new Set<string>(),
      };
      const amt = toCents(d.amount);
      if (Number(d.payment_method) === 10) {
        cur.cwtCents += amt;
      } else {
        cur.cashCents += amt;
        if (d.payment_method != null) {
          cur.modes.add(
            methodMap.get(Number(d.payment_method)) || "Payment",
          );
        }
      }
      detailsByCol.set(cid, cur);
    }

    receipts = receipts
      .map((r) => {
        const det = detailsByCol.get(r.id);
        if (!det) return r;
        return {
          ...r,
          paymentMode:
            det.modes.size > 0 ? Array.from(det.modes).join(", ") : r.paymentMode,
          amountCents: det.cashCents > 0 ? det.cashCents : r.amountCents,
          cwtCents: det.cwtCents,
        };
      })
      .sort((a, b) => (b.collectionDate || "").localeCompare(a.collectionDate || ""));
  }

  const returnByInv = new Map<number, number>();
  for (const r of invReturns) {
    const id = Number(r.invoice_no);
    if (Number.isInteger(id)) {
      returnByInv.set(id, (returnByInv.get(id) || 0) + toCents(r.amount));
    }
  }

  const creditMemoByInv = new Map<number, number>();
  const debitMemoByInv = new Map<number, number>();
  for (const m of invMemos) {
    const invId = Number(m.invoice_id);
    if (!Number.isInteger(invId) || !m.memo_id || typeof m.memo_id !== "object") {
      continue;
    }
    if ((m.memo_id.status || "").trim().toUpperCase() !== "APPROVED") continue;
    const amt = toCents(m.amount);
    if (Number(m.memo_id.type) === 2) {
      debitMemoByInv.set(invId, (debitMemoByInv.get(invId) || 0) + amt);
    } else {
      creditMemoByInv.set(invId, (creditMemoByInv.get(invId) || 0) + amt);
    }
  }

  const unfulfilledByInv = new Map<number, number>();
  for (const u of invUnfulfilled) {
    const id = Number(u.sales_invoice_id);
    unfulfilledByInv.set(
      id,
      (unfulfilledByInv.get(id) || 0) + toCents(u.variance_amount),
    );
  }

  let openArCents = 0;
  let overdueArCents = 0;
  const invoices: CustomerProfileInvoice[] = [];

  for (const inv of rawInvoices) {
    const excluded = isExcludedInvoiceStatus(
      inv.transaction_status,
      inv.payment_status,
    );
    const gross = toCents(inv.gross_amount);
    const discount = toCents(inv.discount_amount);
    const fallbackTotal = toCents(inv.total_amount) || toCents(inv.net_amount);
    const baseNet = gross > 0 ? Math.max(0, gross - discount) : fallbackTotal;
    const paid = paidByInv.get(inv.invoice_id) || 0;
    const netReceivable =
      baseNet +
      (debitMemoByInv.get(inv.invoice_id) || 0) -
      (returnByInv.get(inv.invoice_id) || 0) -
      (creditMemoByInv.get(inv.invoice_id) || 0) -
      (unfulfilledByInv.get(inv.invoice_id) || 0);

    const balance = excluded ? 0 : Math.max(0, netReceivable - paid);

    const termRow =
      inv.payment_terms != null
        ? lookupBundle.paymentTermsById.get(Number(inv.payment_terms))
        : null;
    const termDays =
      termRow?.payment_days != null && Number.isFinite(Number(termRow.payment_days))
        ? Number(termRow.payment_days)
        : 0;

    let dueIso = extractIsoDate(inv.due_date);
    const dispatchIso = extractIsoDate(inv.dispatch_date);
    const invIso = extractIsoDate(inv.invoice_date);
    if (dispatchIso) dueIso = addDaysIso(dispatchIso, termDays);
    else if (!dueIso && invIso) dueIso = addDaysIso(invIso, termDays);

    const daysOverdue =
      balance > 0 && dueIso ? Math.max(0, diffDaysIso(actor.businessDate, dueIso)) : 0;

    if (!excluded && !parseFlag(inv.isPosted) && balance > 0) {
      openArCents += balance;
      if (daysOverdue > 0) overdueArCents += balance;
    }

    let derivedStatus = inv.payment_status || "Unpaid";
    if (excluded) {
      derivedStatus = "Void";
    } else if (balance <= 0 && paid > 0) {
      derivedStatus = "Paid";
    } else if (paid > 0 && balance > 0) {
      derivedStatus = "Partially Paid";
    } else if (balance > 0) {
      derivedStatus = "Unpaid";
    }

    invoices.push({
      invoiceId: inv.invoice_id,
      invoiceNo: inv.invoice_no || `SI-${inv.invoice_id}`,
      invoiceDate: invIso,
      dueDate: dueIso,
      grossCents: gross || baseNet,
      netReceivableCents: Math.max(0, netReceivable),
      paidCents: paid,
      balanceCents: balance,
      daysOverdue,
      status: derivedStatus,
    });
  }

  // Compute Credit Balance (unapplied approved credit memos + unapplied posted sales returns)
  const creditItems: CustomerProfileCreditItem[] = [];
  let unappliedCreditBalanceCents = 0;

  for (const m of rawMemos) {
    if ((m.status || "").trim().toUpperCase() !== "APPROVED") continue;
    if (Number(m.type) === 2) continue; // Debit memo
    const total = toCents(m.amount);
    const applied = toCents(m.applied_amount);
    const unapplied = Math.max(0, total - applied);
    if (unapplied > 0) {
      unappliedCreditBalanceCents += unapplied;
      creditItems.push({
        id: `CM-${m.id}`,
        documentNo: m.memo_number || `CM-${m.id}`,
        sourceType: "CREDIT_MEMO",
        date: extractIsoDate(m.created_at),
        totalCents: total,
        unappliedCents: unapplied,
        reason: asStr(m.reason),
      });
    }
  }

  const returnIds = rawReturns
    .map((r) => Number(r.return_id ?? r.id))
    .filter((id) => Number.isInteger(id) && id > 0);
  const usedReturnAllocs =
    returnIds.length > 0
      ? await fetchByIdsChunked<{ return_no: number; amount: number | string | null }>(
          config,
          "sales_invoice_sales_return",
          "return_no,amount",
          "return_no",
          returnIds,
        ).catch(() => [])
      : [];

  const usedByReturnId = new Map<number, number>();
  for (const u of usedReturnAllocs) {
    const rid = Number(u.return_no);
    usedByReturnId.set(rid, (usedByReturnId.get(rid) || 0) + toCents(u.amount));
  }

  for (const r of rawReturns) {
    const rid = Number(r.return_id ?? r.id);
    if (!parseFlag(r.isPosted) || !parseFlag(r.isReceived)) continue;
    const total = toCents(r.total_amount);
    const used = usedByReturnId.get(rid) || 0;
    const unapplied = Math.max(0, total - used);
    if (unapplied > 0) {
      unappliedCreditBalanceCents += unapplied;
      creditItems.push({
        id: `SR-${rid}`,
        documentNo: r.return_number || r.return_no || `SR-${rid}`,
        sourceType: "SALES_RETURN",
        date: extractIsoDate(r.return_date),
        totalCents: total,
        unappliedCents: unapplied,
        reason: asStr(r.remarks),
      });
    }
  }

  // Subscriptions
  const planNameById = new Map(
    lookupBundle.lookups.subscriptionPlans.map((p) => [p.id, p.name]),
  );
  const subscriptions: CustomerProfileSubscription[] = subRows.map((s) => ({
    id: String(s.id),
    subscriptionNo: asStr(s.subscription_no) || `SUB-${s.id}`,
    planId: asStr(s.plan_id) || "CUSTOM",
    planName: planNameById.get(asStr(s.plan_id) || "") || asStr(s.plan_id) || "Custom",
    billingCycle: (asStr(s.billing_cycle) as SubscriptionCycle) || "MONTHLY",
    startDate: extractIsoDate(s.start_date) || actor.businessDate,
    amountCents: asNullableInt(s.amount_cents) ?? 0,
    status: (asStr(s.status) as SubscriptionStatus) || "Draft",
  }));

  // Change History
  const history: CustomerHistoryEntry[] = historyRows.map((h) => {
    let parsedChanges: CustomerFieldDiff[] = [];
    if (Array.isArray(h.changes_json)) {
      parsedChanges = h.changes_json as CustomerFieldDiff[];
    } else if (typeof h.changes_json === "string") {
      try {
        const arr = JSON.parse(h.changes_json);
        if (Array.isArray(arr)) parsedChanges = arr;
      } catch {
        parsedChanges = [];
      }
    }

    return {
      id: String(h.id),
      action:
        (asStr(h.action) as CustomerHistoryEntry["action"]) || "UPDATED",
      changes: parsedChanges,
      reason: asStr(h.reason),
      actorId: asNullableInt(h.actor_id),
      actorName:
        asStr(h.actor_name) ||
        (asNullableInt(h.actor_id)
          ? lookupBundle.usersById.get(Number(h.actor_id)) || `User #${h.actor_id}`
          : "System"),
      createdAt: asStr(h.created_at) || new Date().toISOString(),
    };
  });

  // Resolve full fields
  const birRegRaw = asStr(policy?.bir_registration) as BirRegistrationType | null;
  const birRegistration: BirRegistrationType | null =
    birRegRaw === "VAT_REGISTERED" || birRegRaw === "NON_VAT"
      ? birRegRaw
      : customer.isVAT !== null && customer.isVAT !== undefined
        ? parseFlag(customer.isVAT)
          ? "VAT_REGISTERED"
          : "NON_VAT"
        : null;

  const tinFormatted =
    asStr(policy?.tin_formatted) || normalizeTinFromLegacy(customer.customer_tin);
  const tinParsed = parseTinParts(tinFormatted);

  const termCodeRaw = asStr(policy?.payment_term_code) as PaymentTermCode | null;
  let paymentTerms = termCodeRaw;
  if (!paymentTerms && customer.payment_term != null) {
    const tid =
      typeof customer.payment_term === "object"
        ? Number(customer.payment_term.id)
        : Number(customer.payment_term);
    const pt = lookupBundle.paymentTermsById.get(tid);
    if (pt) {
      paymentTerms = mapDaysToPaymentTermCode(
        pt.payment_days != null ? Number(pt.payment_days) : null,
      );
    }
  }

  const policyCreditCents = asNullableInt(policy?.credit_limit_cents);
  const legacyCreditCents =
    customer.credit_limit != null && Number(customer.credit_limit) > 0
      ? toCents(customer.credit_limit)
      : null;

  const billingSameAsRegistered =
    policy?.billing_same_as_registered !== undefined &&
    policy?.billing_same_as_registered !== null
      ? parseFlag(policy.billing_same_as_registered)
      : true;

  const regAddress = extractPsgcAddress(policy, "reg", customer);
  const billAddress = billingSameAsRegistered
    ? regAddress
    : extractPsgcAddress(policy, "bill");

  const accountOwnerId = asNullableInt(policy?.account_owner_id);

  return {
    id: customer.id,
    customerCode,
    status: parseFlag(customer.isActive) ? "ACTIVE" : "INACTIVE",
    creditHold: parseFlag(policy?.credit_hold),
    deactivationReason: asStr(policy?.deactivation_reason),
    deactivatedAt: asStr(policy?.deactivated_at),

    customerType: (asStr(policy?.customer_type) as CustomerType | null) || null,
    registeredName: (customer.customer_name || customerCode).trim(),
    tradeName: asStr(policy?.trade_name) || asStr(customer.store_name),
    registrationNo: asStr(policy?.registration_no),
    industry: asStr(policy?.industry),
    lineOfBusiness: asStr(policy?.line_of_business),
    yearInBusiness: asNullableInt(policy?.year_in_business),

    registeredAddress: regAddress,
    googleMapsLink: asStr(policy?.google_maps_link),
    latitude:
      asNullableFloat(policy?.latitude) ?? asNullableFloat(customer.latitude),
    longitude:
      asNullableFloat(policy?.longitude) ?? asNullableFloat(customer.longitude),
    billingSameAsRegistered,
    billingAddress: billAddress,

    birRegistration,
    tinFormatted,
    tinBase: asStr(policy?.tin_base) || tinParsed?.tinBase || null,
    tinBranchCode: asStr(policy?.tin_branch_code) || tinParsed?.branchCode || null,
    rdoCode: asStr(policy?.rdo_code),
    vatTreatment:
      (asStr(policy?.vat_treatment) as VatTreatmentType | null) ||
      (birRegistration === "VAT_REGISTERED" ? "VATABLE" : null),
    vatExemptionLegalBasis: asStr(policy?.vat_exemption_legal_basis),
    vatCertificateValidUntil: extractIsoDate(
      asStr(policy?.vat_certificate_valid_until),
    ),
    isWithholdingAgent:
      policy?.is_withholding_agent !== undefined &&
      policy?.is_withholding_agent !== null
        ? parseFlag(policy.is_withholding_agent)
        : Boolean(asStr(policy?.atc) || parseFlag(customer.isEWT)),
    defaultAtc: asStr(policy?.atc),

    apContactName: asStr(policy?.ap_contact_name),
    apContactPosition: asStr(policy?.ap_contact_position),
    apContactEmail:
      asStr(policy?.ap_contact_email) || asStr(customer.customer_email),
    apContactMobile:
      asStr(policy?.ap_contact_mobile) || asStr(customer.contact_number),

    billingType: (asStr(policy?.billing_type) as BillingType | null) || "ONE_TIME",
    paymentTerms,
    creditLimitCents:
      policyCreditCents !== null && policyCreditCents > 0
        ? policyCreditCents
        : legacyCreditCents,
    discountMode: (asStr(policy?.discount_mode) as DiscountMode | null) || null,
    discountValueCentsOrBps: asNullableInt(policy?.discount_value_cents_or_bps),
    discountAppliesTo: parseJsonArray(policy?.discount_applies_to, [
      "SALES",
      "SERVICE",
      "SUBSCRIPTION",
    ] as const) as DiscountApplicableDoc[],
    partialPaymentsAllowed:
      policy?.full_payment !== undefined && policy?.full_payment !== null
        ? !parseFlag(policy.full_payment)
        : true,
    overpaymentPolicy: normalizeExcessPolicyToMasterlist(
      asStr(policy?.excess_policy),
    ),
    smallOverpaymentThresholdCents: asNullableInt(
      policy?.small_overpayment_threshold_cents,
    ),
    latePenaltyRateBps: asNullableInt(policy?.late_penalty_rate_bps),
    returnedCheckChargeCents: asNullableInt(policy?.returned_check_charge_cents),
    invoiceSoaDelivery:
      (asStr(policy?.invoice_soa_delivery) as InvoiceSoaDelivery | null) || null,
    accountOwnerId,
    accountOwnerName: accountOwnerId
      ? lookupBundle.usersById.get(accountOwnerId) || `User #${accountOwnerId}`
      : null,
    gracePeriodDays: asNullableInt(policy?.grace_period_days),
    autoApplyCredits: parseFlag(policy?.auto_apply_credits),

    openArCents,
    overdueArCents,
    unappliedCreditBalanceCents,
    invoices,
    receipts,
    creditItems,
    subscriptions,
    history,
  };
}
