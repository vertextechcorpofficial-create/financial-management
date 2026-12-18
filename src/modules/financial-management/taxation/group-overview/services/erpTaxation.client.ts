import "server-only";

import type { QuarterFigures, RegistryCompany } from "../types";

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
 */
export async function fetchErpQuarterlyFigures(
  company: RegistryCompany,
  taxYear: number,
  springToken?: string | null,
): Promise<{ figures: QuarterFigures[]; notices: string[]; salesSource: "STT_VIEW" | "INVOICE_HEADERS" } | null> {
  const base = (process.env.SPRING_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const bearer = springToken?.trim();
  const serviceToken = (company.springToken || process.env.ERP_SERVICE_TOKEN || "").trim();
  if (!base || (!bearer && !serviceToken)) return null;

  const headers: Record<string, string> = { Accept: "application/json" };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (serviceToken) headers["X-Service-Token"] = serviceToken;

  try {
    const params = new URLSearchParams({ year: String(taxYear), companyCode: company.code });
    const res = await fetch(`${base}/api/taxation/quarterly-figures?${params.toString()}`, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as { success?: boolean; data?: ErpQuarterlyCompanyData } | null;
    const data = body?.success ? body.data : null;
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
  } catch {
    return null;
  }
}
