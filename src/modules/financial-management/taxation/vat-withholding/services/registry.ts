import "server-only";

import { asString, listItems } from "./directus";
import type { RegistryCompany } from "../types";

/**
 * The company registry (`company_list` on the FM instance) is the only place the
 * group's Directus endpoints and tokens live. Nothing downstream hard-codes a URL.
 */

interface CompanyListRow {
  company_id?: number | string;
  company_code?: string | null;
  company_name?: string | null;
  company_tin?: string | null;
  directus?: string | null;
  directus_token?: string | null;
  springboot?: string | null;
  springboot_token?: string | null;
  status?: string | null;
}

const FIELDS = [
  "company_id",
  "company_code",
  "company_name",
  "company_tin",
  "directus",
  "directus_token",
  "springboot",
  "springboot_token",
  "status",
];

export async function listRegistryCompanies(): Promise<RegistryCompany[]> {
  const { rows } = await listItems<CompanyListRow>("company_list", {
    fields: FIELDS,
    filter: { status: { _eq: "ACTIVE" } },
    sort: "company_id",
    limit: 50,
  });

  const companies: RegistryCompany[] = [];
  for (const row of rows) {
    const baseUrl = asString(row.directus);
    const token = asString(row.directus_token);
    const companyId = Number(row.company_id ?? 0);
    if (!companyId || !baseUrl || !token) continue;

    companies.push({
      companyId,
      code: asString(row.company_code) || `#${companyId}`,
      name: asString(row.company_name) || `Company ${companyId}`,
      tin: asString(row.company_tin) || null,
      baseUrl,
      token,
      springUrl: asString(row.springboot) || null,
      springToken: asString(row.springboot_token) || null,
      reachable: true,
      unreachableReason: null,
    });
  }
  return companies;
}

/**
 * Figures are answered by the central ERP for every company; a company's own Directus
 * is only a fallback, so its ping no longer decides whether the row can be read.
 */
export async function listRegistryCompaniesWithHealth(options: { fresh?: boolean } = {}): Promise<RegistryCompany[]> {
  void options;
  return listRegistryCompanies();
}

export async function getRegistryCompany(companyId: number): Promise<RegistryCompany | null> {
  const companies = await listRegistryCompanies();
  return companies.find((company) => company.companyId === companyId) ?? null;
}
