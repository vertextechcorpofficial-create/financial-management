import "server-only";

import type { RegistryCompany } from "../types";

export interface Erp2307Candidate {
  companyId: number | null;
  companyCode: string;
  periodKey: string;
  direction: "RECEIVED" | "ISSUED";
  source: "SALES_INVOICE" | "PURCHASE_ORDER";
  sourceRef: string;
  transactionDate: string | null;
  counterpartyCompanyId: number | null;
  counterpartyName: string | null;
  counterpartyTin: string | null;
  incomeType: string | null;
  incomeAmount: number;
  taxRate: number | null;
  taxWithheld: number;
}

interface Erp2307CandidatesData {
  candidates?: Erp2307Candidate[];
}

/**
 * Reads BIR Form 2307 prefill candidates from ERP_SERVER (`/api/taxation/2307-candidates`).
 */
export async function fetchErp2307Candidates(
  company: RegistryCompany,
  taxYear: number,
  springToken?: string | null,
): Promise<Erp2307Candidate[] | null> {
  const base = (company.springUrl || process.env.SPRING_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const bearer = springToken?.trim();
  const serviceToken = (company.springToken || process.env.ERP_SERVICE_TOKEN || "").trim();
  if (!base || (!bearer && !serviceToken)) return null;

  const headers: Record<string, string> = { Accept: "application/json" };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (serviceToken) headers["X-Service-Token"] = serviceToken;

  try {
    const params = new URLSearchParams({
      year: String(taxYear),
      quarter: "ALL",
      direction: "ALL",
      companyCode: company.code,
    });
    const res = await fetch(`${base}/api/taxation/2307-candidates?${params.toString()}`, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as { success?: boolean; data?: Erp2307CandidatesData } | null;
    const data = body?.success ? body.data : null;
    if (!data || !Array.isArray(data.candidates)) return null;
    return data.candidates;
  } catch {
    return null;
  }
}
