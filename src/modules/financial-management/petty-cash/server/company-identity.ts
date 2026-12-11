// Trusted shared kernel (Rule 2 exception, documented decision): stays in the Petty Cash
// feature folder — do not promote app-wide; sibling workspaces may import this file.
import "server-only";

import { z } from "zod";
import { directusId, readPettyCashRows } from "./directus";

const companyFields = {
  companyId: "company_id", companyCode: "company_code", registeredName: "company_name", tin: "company_tin",
  postalCode: "company_zipCode", contact: "company_contact", email: "company_email", registrationNumber: "company_registrationNumber", logo: "company_logo",
};
const addressFields = ["company_address", "company_brgy", "company_city", "company_province"];
const profileFields = [...Object.values(companyFields).slice(3), ...addressFields];
const activeCompany = { status: { _eq: "ACTIVE" }, is_deleted: { _eq: 0 } };
const RawCompany = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));

function identity(row: z.output<typeof RawCompany>) {
  const value = (key: string) => row[key] == null ? "" : String(row[key]).trim();
  const fields = Object.entries(companyFields).map(([key, source]) => [key, value(source)]);
  fields.push(["address", addressFields.map(value).filter(Boolean).join(", ")]);
  return Object.fromEntries(fields.filter(([, content]) => content !== "")) as Record<string, string>;
}

export async function pettyCashCompany(input: { fundId?: number | null; companyId?: number | null; allowDefault?: boolean }, signal?: AbortSignal) {
  let companyId = input.companyId ?? null;
  if (companyId === null && input.fundId != null) {
    const [fund] = await readPettyCashRows("petty_cash_funds", z.object({ company_id: directusId.nullable() }), {
      fields: "company_id", filter: JSON.stringify({ id: { _eq: input.fundId } }), limit: "1",
    }, signal);
    companyId = fund?.company_id ?? null;
  }
  if (companyId === null && (input.fundId != null || !input.allowDefault)) {
    return { company: null, message: "Assign a company to this fund before printing." };
  }
  const [row] = await readPettyCashRows("company_list", RawCompany, {
    fields: [...Object.values(companyFields), ...addressFields].join(","),
    filter: JSON.stringify({ ...activeCompany, ...(companyId === null ? { is_default: { _eq: 1 } } : { company_id: { _eq: companyId } }) }),
    sort: "company_id", limit: "1",
  }, signal);
  if (!row) return { company: null, message: companyId === null ? "Configure a default company before printing."
    : "The company assigned for printing is unavailable. Verify the company directory." };

  const company = identity(row);
  if (company.registeredName && ["tin", "registrationNumber", "logo", "contact", "email", "postalCode", "address"].some(key => !company[key])) {
    const [profile] = await readPettyCashRows("company", RawCompany, {
      fields: profileFields.join(","), filter: JSON.stringify({ company_name: { _eq: company.registeredName } }), sort: "company_id", limit: "1",
    }, signal);
    if (profile) return { company: { ...identity(profile), ...company }, message: null };
  }
  return { company, message: null };
}
