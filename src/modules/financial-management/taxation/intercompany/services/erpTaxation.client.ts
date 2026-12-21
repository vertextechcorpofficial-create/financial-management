import "server-only";

import type { RegistryCompany } from "../types";

export interface ErpIntercompanyMonthlyRow {
  month: string;
  quarter: string;
  companyId: number | null;
  companyCode: string;
  counterpartyCompanyId: number | null;
  counterpartyCode: string;
  counterpartyName: string;
  direction: "SALE" | "PURCHASE";
  incomeType?: string;
  documents: number;
  base: number;
  vat: number;
  withheld: number;
}

interface ErpIntercompanyData {
  sample?: boolean;
  monthly?: ErpIntercompanyMonthlyRow[];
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

/**
 * Reads one company's own intercompany sales and purchases from ERP_SERVER (`/api/taxation/intercompany`).
 */
export async function fetchErpIntercompanyMonthly(
  company: RegistryCompany,
  taxYear: number,
  springToken?: string | null,
): Promise<{ monthly: ErpIntercompanyMonthlyRow[]; notices: string[] } | null> {
  const base = (process.env.SPRING_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const bearer = springToken?.trim();
  const serviceToken = (company.springToken || process.env.ERP_SERVICE_TOKEN || "").trim();
  if (!base || (!bearer && !serviceToken)) return null;

  const headers: Record<string, string> = { Accept: "application/json" };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (serviceToken) headers["X-Service-Token"] = serviceToken;

  try {
    const params = new URLSearchParams({ year: String(taxYear), companyCode: company.code });
    const res = await fetch(`${base}/api/taxation/intercompany?${params.toString()}`, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as { success?: boolean; data?: ErpIntercompanyData } | null;
    const data = body?.success ? body.data : null;
    if (!data || !Array.isArray(data.monthly)) return null;

    return {
      monthly: data.monthly,
      notices: readNotices(data.notices, data.sample),
    };
  } catch {
    return null;
  }
}
