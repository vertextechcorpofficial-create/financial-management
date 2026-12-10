import "server-only";

import { z } from "zod";
import type { Choice } from "../onboarding-types";
import { directusId, readAllPettyCashRows } from "../../server/directus";

export const OnboardingCompany = z.object({
  company_id: directusId,
  company_name: z.string().nullable(),
  company_code: z.string().nullable(),
  company_tin: z.union([z.string(), z.number()]).nullable(),
  company_address: z.string().nullable(),
  company_brgy: z.string().nullable(),
  company_city: z.string().nullable(),
  company_province: z.string().nullable(),
  company_zipCode: z.union([z.string(), z.number()]).nullable(),
});

export async function onboardingCompanies(signal: AbortSignal): Promise<Choice[]> {
  const companies = await readAllPettyCashRows("company_list", OnboardingCompany, {
    fields: Object.keys(OnboardingCompany.shape).join(","), sort: "company_name,company_id",
    filter: JSON.stringify({ status: { _eq: "ACTIVE" }, is_deleted: { _eq: 0 } }),
  }, signal);
  return companies.map(company => ({
    id: company.company_id, code: company.company_code ?? "", name: company.company_name ?? "",
    status: "ACTIVE", classification: "", eligible: true, reason: null,
    details: {
      tin: company.company_tin == null ? "" : String(company.company_tin),
      address: [company.company_address, company.company_brgy, company.company_city, company.company_province]
        .map(value => value?.trim()).filter(Boolean).join(", "),
      postalCode: company.company_zipCode == null ? "" : String(company.company_zipCode),
    },
  }));
}
