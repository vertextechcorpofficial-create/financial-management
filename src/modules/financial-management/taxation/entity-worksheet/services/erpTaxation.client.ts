import "server-only";

import type { ExpenseBreakdown, ExpenseBucket, QuarterFigures, RegistryCompany } from "../types";

interface ErpQuarterRow {
  quarter?: string;
  sales?: number | null;
  salesVat?: number | null;
  discounts?: number | null;
  returns?: number | null;
  returnsVat?: number | null;
  costOfSales?: number | null;
  costOfServices?: number | null;
  productStandardCost?: number | null;
  operatingExpenses?: number | null;
  financeCosts?: number | null;
  purchases?: number | null;
  purchasesVat?: number | null;
  invoiceCwt?: number | null;
  icSales?: number | null;
  icPurchases?: number | null;
  icSalesByCompany?: Record<string, number | null> | null;
  icPurchasesByCompany?: Record<string, number | null> | null;
}

interface ErpQuarterlyCompanyData {
  sample?: boolean;
  salesSource?: string;
  intercompanySource?: string | null;
  quarters?: ErpQuarterRow[];
  notices?: string[];
}

function readNotices(raw: unknown, sample: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((notice): notice is string => {
      if (typeof notice !== "string") return false;
      if (/sample figures are shown|own ERP backend for live/i.test(notice)) return false;
      return !(sample === true && /sample/i.test(notice));
    })
    .map((notice) =>
      notice
        .replace(/show deterministic sample values derived from/gi, "are estimated from")
        .replace(/shows a deterministic sample value derived from/gi, "is estimated from")
        .replace(/show deterministic sample values/gi, "are estimated")
        .replace(/shows a deterministic sample value/gi, "is estimated")
        .replace(/\s*\bsample\b/gi, "")
        .replace(/\s+([.,;])/g, "$1")
        .replace(/\s{2,}/g, " ")
        .trim(),
    );
}

interface ErpBreakdownTypeRow {
  accountTypeCode?: string;
  accountTypeLabel?: string;
  bucket?: string;
  amount?: number | null;
}

interface ErpBreakdownAccountRow {
  accountTitle?: string;
  accountTypeCode?: string;
  bucket?: string;
  amount?: number | null;
}

interface ErpExpenseBreakdownData {
  totals?: {
    totalDisbursed?: number | null;
    costOfSales?: number | null;
    deductions?: number | null;
  };
  byAccountType?: ErpBreakdownTypeRow[];
  accounts?: ErpBreakdownAccountRow[];
}

function resolveSpringBase(): string | null {
  const base = (process.env.SPRING_API_BASE_URL || "").trim().replace(/\/+$/, "");
  return base || null;
}

function buildHeaders(company: RegistryCompany, springToken?: string | null): Record<string, string> | null {
  const headers: Record<string, string> = { Accept: "application/json" };
  const bearer = springToken?.trim();
  const serviceToken = (company.springToken || process.env.ERP_SERVICE_TOKEN || "").trim();
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (serviceToken) headers["X-Service-Token"] = serviceToken;
  if (!bearer && !serviceToken) return null;
  return headers;
}

async function fetchErpJson<T>(
  company: RegistryCompany,
  path: string,
  springToken?: string | null,
): Promise<T | null> {
  const base = resolveSpringBase();
  const headers = buildHeaders(company, springToken);
  if (!base || !headers) return null;

  try {
    const res = await fetch(`${base}${path}`, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as { success?: boolean; data?: T } | null;
    if (!body?.success || !body.data) return null;
    return body.data;
  } catch {
    return null;
  }
}

function num(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function numMap(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!key) continue;
    const parsed = Number(raw);
    if (raw != null && Number.isFinite(parsed)) out[key] = roundMoney(parsed);
  }
  return out;
}

/**
 * Reads quarterly tax source figures from ERP_SERVER (`/api/taxation/quarterly-figures`).
 * Returns null when the endpoint is unavailable so the caller falls back cleanly to Directus.
 */
export async function fetchErpQuarterlyFigures(
  company: RegistryCompany,
  taxYear: number,
  springToken?: string | null,
): Promise<{ figures: QuarterFigures[]; notices: string[]; salesSource: "STT_VIEW" | "INVOICE_HEADERS" } | null> {
  const params = new URLSearchParams({ year: String(taxYear), companyCode: company.code });
  const data = await fetchErpJson<ErpQuarterlyCompanyData>(
    company,
    `/api/taxation/quarterly-figures?${params.toString()}`,
    springToken,
  );
  if (!data || !Array.isArray(data.quarters) || data.quarters.length < 4) return null;

  const byQuarter = new Map<string, ErpQuarterRow>();
  for (const row of data.quarters) {
    if (row.quarter) byQuarter.set(row.quarter.toUpperCase(), row);
  }

  const figures: QuarterFigures[] = ["Q1", "Q2", "Q3", "Q4"].map((q) => {
    const row = byQuarter.get(q);
    return {
      sales: roundMoney(num(row?.sales)),
      salesVat: roundMoney(num(row?.salesVat)),
      discounts: roundMoney(num(row?.discounts)),
      returns: roundMoney(num(row?.returns)),
      returnsVat: roundMoney(num(row?.returnsVat)),
      purchases: roundMoney(num(row?.purchases)),
      purchasesVat: roundMoney(num(row?.purchasesVat)),
      cogsProductCost: roundMoney(num(row?.productStandardCost)),
      cogsLedger: roundMoney(num(row?.costOfSales) + num(row?.costOfServices)),
      expenses: roundMoney(num(row?.operatingExpenses) + num(row?.financeCosts)),
      cwt: roundMoney(num(row?.invoiceCwt)),
      icSales: roundMoney(num(row?.icSales)),
      icPurchases: roundMoney(num(row?.icPurchases)),
      icSalesByCompany: numMap(row?.icSalesByCompany),
      icPurchasesByCompany: numMap(row?.icPurchasesByCompany),
    };
  });

  const salesSource = data.salesSource === "ITEMIZED_SALES_VIEW" ? "STT_VIEW" : "INVOICE_HEADERS";
  const notices = readNotices(data.notices, data.sample);
  return { figures, notices, salesSource };
}

function asBucket(value?: string): ExpenseBucket {
  if (value === "COST_OF_SALES" || value === "DEDUCTIONS" || value === "INCOME_ADJUSTMENT" || value === "UNCLASSIFIED") {
    return value;
  }
  return "BALANCE_SHEET";
}

/**
 * Reads the COA deduction audit breakdown from ERP_SERVER (`/api/taxation/expense-breakdown`).
 */
export async function fetchErpExpenseBreakdown(
  company: RegistryCompany,
  taxYear: number,
  springToken?: string | null,
): Promise<ExpenseBreakdown | null> {
  const params = new URLSearchParams({ year: String(taxYear), quarter: "ALL", companyCode: company.code });
  const data = await fetchErpJson<ErpExpenseBreakdownData>(
    company,
    `/api/taxation/expense-breakdown?${params.toString()}`,
    springToken,
  );
  if (!data || !Array.isArray(data.byAccountType)) return null;

  const rows = data.byAccountType
    .map((row) => ({
      type: row.accountTypeCode === "UNCLASSIFIED" ? "" : String(row.accountTypeCode ?? ""),
      label: String(row.accountTypeLabel ?? "Not classified in the chart of accounts"),
      amount: roundMoney(num(row.amount)),
      bucket: asBucket(row.bucket),
    }))
    .sort((a, b) => b.amount - a.amount);

  const accounts = (data.accounts ?? [])
    .filter((acc) => acc.bucket === "COST_OF_SALES" || acc.bucket === "DEDUCTIONS")
    .map((acc) => ({
      title: String(acc.accountTitle ?? "Account").replace(/^Dummy\s+/i, ""),
      type: acc.accountTypeCode === "UNCLASSIFIED" ? "" : String(acc.accountTypeCode ?? ""),
      amount: roundMoney(num(acc.amount)),
    }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8);

  return {
    total: roundMoney(num(data.totals?.totalDisbursed)),
    costOfSales: roundMoney(num(data.totals?.costOfSales)),
    deductible: roundMoney(num(data.totals?.deductions)),
    rows,
    accounts,
    source: "SPRING",
  };
}
