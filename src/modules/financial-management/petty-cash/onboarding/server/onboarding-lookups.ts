import "server-only";

import { z } from "zod";
import type { Choice, Page } from "../onboarding-types";
import { personnelFlag } from "../../server/access";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { OnboardingCompany } from "./onboarding-companies";
import { ReplenishmentLedgerAccount, replenishmentAccountChoice, replenishmentLedgerFields } from "./replenishment-preview";

type Filter = Record<string, unknown>;
type Collection = Parameters<typeof readPettyCashRows>[0];
export const OnboardingLookup = z.enum(["accounts", "personnel", "departments", "branches", "companies"]);
type Lookup = z.infer<typeof OnboardingLookup>;
const name = z.string().nullable();
const count = z.coerce.number().int().nonnegative();
const referenceId = z.union([directusId, z.literal(0), z.literal("0").transform(() => 0), z.null()]);
const Count = z.object({ count });
const Department = z.object({ department_id: directusId, department_name: name, parent_division: referenceId });
const Division = z.object({ division_id: directusId, division_name: name });
const Person = z.object({
  user_id: directusId, user_fname: name, user_mname: name, user_lname: name, user_department: referenceId,
  is_deleted: personnelFlag, is_blocked: personnelFlag, separation_date: name,
});
const Branch = z.object({ id: directusId, branch_code: name, branch_name: name, isActive: personnelFlag, division_id: referenceId });
const Company = OnboardingCompany.extend({ status: name, is_deleted: personnelFlag });
const manila = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });
const roles = ["EXPENSE", "INPUT_VAT", "EWT_PAYABLE", "PETTY_CASH_FUND", "FUNDING_CASH", "DUE_FROM_CUSTODIAN", "DUE_TO_CUSTODIAN", "REPLENISHMENT_CLEARING", "CASH_OVER_SHORT"];
const expenseTypes = ["COST OF SALES", "COST OF SERVICE", "GENERAL AND ADMINISTRATIVE EXPENSES", "FINANCE COST"];
const pettyCashTitles = ["petty cash", "cash on hand", "imprest"];
const fundingTitles = ["cash in bank", "cash on hand", "cash at bank", "bank account", "checking", "savings"];
const liveFundStates = ["DRAFT", "PENDING", "ACTIVE"];
const undeleted = { _or: [{ is_deleted: { _eq: 0 } }, { is_deleted: { _null: true } }] };
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const compare = new Intl.Collator("en", { sensitivity: "base" }).compare;
const literal = (value: string) => value.replace(/[\\%_]/g, "\\$&");
const contains = (fields: string[], term: string) => ({ _or: fields.map(field => ({ [field]: { _icontains: literal(term) } })) });
const conditions = (filters: Filter[]) => JSON.stringify(filters.length ? { _and: filters } : {});
const badRequest = (message: string) => new FundCommandError(400, "INVALID_REQUEST", message);
const positive = (value: string | null, fallback: number) => value === null || value === "" ? fallback : /^\d+$/.test(value) ? Number(value) : NaN;

function accountFilters(role: string): Filter[] {
  if (!["EXPENSE", "PETTY_CASH_FUND", "FUNDING_CASH", "DUE_FROM_CUSTODIAN", "DUE_TO_CUSTODIAN", "REPLENISHMENT_CLEARING"].includes(role)) return [];
  const filters: Filter[] = [
    { status: { _in: ["Pending", "Approved"] } },
    { bsis_code: { bsis_code: { _eq: role === "EXPENSE" ? "IS" : "BS" } } },
    { account_type: { account_name: { _in: role === "EXPENSE" ? expenseTypes : [["DUE_TO_CUSTODIAN", "REPLENISHMENT_CLEARING"].includes(role) ? "CURRENT LIABILITIES" : "CURRENT ASSETS"] } } },
    ...[{ _nstarts_with: "DMY-" }, { _nstarts_with: "QA-" }, { _nin: ["RTEST", "TEST"] }]
      .map(predicate => ({ _or: [{ gl_code: { _null: true } }, { gl_code: predicate }] })),
    { account_title: { _ncontains: "dummy" } }, { account_title: { _ncontains: "test" } },
  ];
  if (role === "PETTY_CASH_FUND") filters.push({ _or: pettyCashTitles.map(title => ({ account_title: { _icontains: title } })) });
  if (role === "FUNDING_CASH") filters.push(
    { _or: fundingTitles.map(title => ({ account_title: { _icontains: title } })) }, { account_title: { _ncontains: "petty cash" } },
  );
  return filters;
}

async function groupCounts(
  collection: "user" | "petty_cash_funds", field: "department_id" | "user_department" | "custodian_id",
  ids: number[], filters: Filter[], signal: AbortSignal,
) {
  if (!ids.length) return new Map<number, number>();
  const rows = await readPettyCashRows(collection, z.object({ [field]: directusId, count }), {
    "aggregate[count]": "*", groupBy: field, limit: String(ids.length),
    filter: conditions([{ [field]: { _in: ids } }, ...filters]),
  }, signal);
  return new Map(rows.map(row => [directusId.parse(row[field]), count.parse(row.count)]));
}

function reference(id: number, code: string, label: string, status: string, resource: Lookup, details: Choice["details"], classification = ""): Choice {
  const eligible = status !== "INACTIVE";
  return { id, code, name: label, status, classification, eligible,
    reason: eligible ? null : `This ${resource} record is inactive or unavailable.`, details };
}

export async function onboardingLookup(resource: Lookup, query: URLSearchParams, signal: AbortSignal): Promise<Page<Choice>> {
  const page = positive(query.get("page"), 1), pageSize = positive(query.get("pageSize"), 25);
  const search = query.get("search") ?? "", term = search.trim();
  const id = positive(query.get("id"), 0), excludeId = positive(query.get("excludeFundId"), 0);
  const availability = (query.get("fundRequest") || "false").toLowerCase();
  const fundRequest = ["true", "on", "yes", "1"].includes(availability);
  const role = query.get("role") || "EXPENSE";
  if (![page, pageSize].every(value => Number.isSafeInteger(value) && value > 0) || pageSize > 50 || search.length > 200
    || !Number.isSafeInteger(id) || !Number.isSafeInteger(excludeId) || (!fundRequest && !["false", "off", "no", "0"].includes(availability)))
    throw badRequest("Invalid lookup page or search.");
  if ((fundRequest || excludeId) && resource !== "departments" || query.get("excludeFundId") && (!fundRequest || !excludeId))
    throw badRequest("Fund request availability requires a department lookup and a valid fund identifier.");
  if (resource === "accounts" && !roles.includes(role)) throw badRequest("Unknown account mapping role.");

  const offset = (page - 1) * pageSize;
  const today = manila.format(new Date());
  async function select<T extends z.ZodType>(
    collection: Collection, schema: T, fields: string, key: string, sort: string, filters: Filter[],
    matches?: { label: (row: z.output<T>) => string; code: (row: z.output<T>) => number },
  ) {
    const filter = conditions(id ? [{ [key]: { _eq: id } }] : filters);
    const options = { fields, filter, sort };
    if (id) {
      const rows = await readPettyCashRows(collection, schema, { ...options, limit: "1" }, signal);
      return { rows, total: rows.length };
    }
    if (term && matches) {
      const all = await readAllPettyCashRows(collection, schema, options, signal);
      const needle = normalize(term);
      const rows = all.filter(row => normalize(matches.label(row)).includes(needle) || String(matches.code(row)).includes(term));
      rows.sort((a, b) => compare(matches.label(a), matches.label(b)) || matches.code(a) - matches.code(b));
      return { rows: rows.slice(offset, offset + pageSize), total: rows.length };
    }
    const [rows, [summary]] = await Promise.all([
      readPettyCashRows(collection, schema, { ...options, limit: String(pageSize), offset: String(offset) }, signal),
      readPettyCashRows(collection, Count, { filter, "aggregate[count]": "*" }, signal),
    ]);
    return { rows, total: summary.count };
  }

  if (resource === "accounts") {
    const filters = accountFilters(role);
    if (term) filters.push(contains(["gl_code", "account_title"], term));
    const { rows, total } = await select("chart_of_accounts", ReplenishmentLedgerAccount, replenishmentLedgerFields, "coa_id", "account_title,coa_id", filters);
    const items = rows.map(row => replenishmentAccountChoice(row, role)).filter(row => !id || role !== "EXPENSE" || row.eligible);
    return { page, pageSize, total: id ? items.length : total, items };
  }
  if (resource === "branches") {
    const { rows, total } = await select("branches", Branch, Object.keys(Branch.shape).join(","), "id", "branch_name,id",
      [{ isActive: { _eq: 1 } }, ...(term ? [contains(["branch_code", "branch_name"], term)] : [])]);
    return { page, pageSize, total, items: rows.map(row => reference(row.id, row.branch_code ?? "", row.branch_name ?? "",
      row.isActive ? "ACTIVE" : "INACTIVE", resource, { divisionId: row.division_id })) };
  }
  if (resource === "companies") {
    const { rows, total } = await select("company_list", Company, Object.keys(Company.shape).join(","), "company_id", "company_name,company_id",
      [{ status: { _eq: "ACTIVE" }, is_deleted: { _eq: 0 } }, ...(term ? [contains(["company_code", "company_name"], term)] : [])]);
    return { page, pageSize, total, items: rows.map(row => reference(row.company_id, row.company_code ?? "", row.company_name ?? "",
      row.status === "ACTIVE" && !row.is_deleted ? "ACTIVE" : "INACTIVE", resource, {
        tin: row.company_tin, postalCode: row.company_zipCode,
        address: [row.company_address, row.company_brgy, row.company_city, row.company_province].filter(Boolean).join(", "),
      })) };
  }
  if (resource === "departments") {
    const { rows, total } = await select("department", Department, Object.keys(Department.shape).join(","), "department_id", "department_name,department_id",
      term && !/^\d+$/.test(term) ? [contains(["department_name"], term)] : [],
      /^\d+$/.test(term) ? { label: row => row.department_name ?? "", code: row => row.department_id } : undefined);
    const departmentIds = rows.map(row => row.department_id);
    const divisionIds = [...new Set(rows.flatMap(row => row.parent_division || []))];
    const [divisions, funds, personnel] = await Promise.all([
      divisionIds.length ? readPettyCashRows("division", Division, { fields: "division_id,division_name", limit: String(divisionIds.length),
        filter: conditions([{ division_id: { _in: divisionIds } }]) }, signal) : [],
      groupCounts("petty_cash_funds", "department_id", departmentIds, [{ status: { _in: liveFundStates } },
        ...(excludeId ? [{ id: { _neq: excludeId } }] : [])], signal),
      groupCounts("user", "user_department", departmentIds, [undeleted], signal),
    ]);
    const byId = new Map(divisions.map(row => [row.division_id, row]));
    const items = rows.map(row => {
      const division = row.parent_division === null ? undefined : byId.get(row.parent_division);
      const fundCount = funds.get(row.department_id) ?? 0;
      const item = reference(row.department_id, String(row.department_id), row.department_name ?? "", "REGISTERED", resource, {
        divisionId: division?.division_id ?? null, funds: fundCount, personnel: personnel.get(row.department_id) ?? 0,
      }, division?.division_name ?? "");
      return fundRequest && fundCount ? { ...item, eligible: false, reason: "A petty cash fund already exists for this department." } : item;
    });
    return { page, pageSize, total, items };
  }

  const displayName = (row: z.output<typeof Person>) => [row.user_fname, row.user_mname || null, row.user_lname].filter(value => value !== null).join(" ").trim();
  const filters: Filter[] = [undeleted, { _or: [{ is_blocked: { _eq: 0 } }, { is_blocked: { _null: true } }] },
    { _or: [{ separation_date: { _null: true } }, { separation_date: { _gt: today } }] }];
  if (term && !/^\d+$/.test(term)) {
    for (const word of term.split(/\s+/)) filters.push(contains(["user_fname", "user_mname", "user_lname"], word));
  }
  const { rows, total } = await select("user", Person, Object.keys(Person.shape).join(","), "user_id", "user_fname,user_mname,user_lname,user_id",
    filters, { label: displayName, code: row => row.user_id });
  const departmentIds = [...new Set(rows.flatMap(row => row.user_department || []))];
  const [departments, funds] = await Promise.all([
    departmentIds.length ? readPettyCashRows("department", Department, { fields: Object.keys(Department.shape).join(","),
      limit: String(departmentIds.length), filter: conditions([{ department_id: { _in: departmentIds } }]) }, signal) : [],
    groupCounts("petty_cash_funds", "custodian_id", rows.map(row => row.user_id), [{ status: { _eq: "ACTIVE" } }], signal),
  ]);
  const byId = new Map(departments.map(row => [row.department_id, row.department_name]));
  return { page, pageSize, total, items: rows.map(row => reference(row.user_id, String(row.user_id), displayName(row),
    row.is_deleted || row.is_blocked || row.separation_date && row.separation_date.slice(0, 10) <= today ? "INACTIVE" : "ACTIVE",
    resource, { departmentId: row.user_department, activeFunds: funds.get(row.user_id) ?? 0 }, byId.get(row.user_department ?? 0) ?? "")) };
}
