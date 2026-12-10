import "server-only";

import { z } from "zod";
import { ACCOUNT_ROLES, type AccountRole, type Blocker, type Choice, type Fund, type FundReference, type Page, type Profile, type Readiness, type Settings, type TaxRule } from "../onboarding-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { ReplenishmentLedgerAccount, replenishmentAccountChoice, replenishmentLedgerFields } from "./replenishment-preview";
import { reportNow } from "./report-filters";
import { completeVoucherTin, VoucherPayee, voucherPayeeFields, VoucherTaxRule } from "./voucher-lookups";
import { voucherTimestamp } from "./voucher-reads";
import { personnelFlag } from "../../server/access";
import { pettyCashCompanySignatory } from "./report-reference-reads";

const roles = Object.keys(ACCOUNT_ROLES) as AccountRole[];
const Count = z.object({ count: z.coerce.number().int().nonnegative() });
const Mapping = z.object({ role: z.enum(roles), coa_id: directusId });
const Setting = z.object({ usage_warning: z.coerce.number(), usage_critical: z.coerce.number(), stale_days: z.coerce.number().int() });
const Payee = VoucherPayee.extend({ payee_kind: z.enum(["INDIVIDUAL", "CORPORATION"]) });
const Tax = VoucherTaxRule.extend({
  rule_kind: z.enum(["VAT", "EWT"]), payee_kind: z.enum(["INDIVIDUAL", "CORPORATION", "BOTH"]),
  effective_from: z.iso.date(), effective_to: z.iso.date().nullable(), state: z.enum(["DRAFT", "VERIFIED", "RETIRED"]),
  source_reference: z.string(), verification_note: z.string(), verified_by: directusId.nullable(), verified_timestamp_text: z.string().nullable(),
});
const eq = (value: string | number | boolean) => ({ _eq: value });
const contains = (value: string) => ({ _icontains: value.replace(/[\\%_]/g, "\\$&") });
const invalid = (message: string) => new FundCommandError(400, "INVALID_REQUEST", message);
const missing = (message: string) => new FundCommandError(404, "NOT_FOUND", message);

function pagination(query: URLSearchParams) {
  const page = directusId.safeParse(query.get("page") || "1"), size = directusId.safeParse(query.get("pageSize") || "25");
  const search = (query.get("search") ?? "").trim();
  if (!page.success || page.data > 2147483647 || !size.success || size.data > 50 || search.length > 200)
    throw invalid("Use a valid search and page (at most 50 rows).");
  return { page: page.data, pageSize: size.data, search, offset: String((page.data - 1) * size.data), limit: String(size.data) };
}

async function currentMappings(signal: AbortSignal, role?: AccountRole) {
  return readAllPettyCashRows("petty_cash_account_mappings", Mapping, {
    fields: "role,coa_id", sort: "coa_id,id",
    filter: JSON.stringify({ settings_id: eq(1), is_current: eq(1), ...(role ? { role: eq(role) } : {}) }),
  }, signal);
}
const readiness = (blockers: Blocker[]): Readiness => ({ ready: blockers.length === 0, blockers });
function accountReadiness(accounts: Settings["resolvedAccounts"], relevant: AccountRole[]) {
  const blockers: Blocker[] = [];
  for (const role of relevant) {
    const choices = accounts[role], field = "accounts." + role;
    if (!choices.length) blockers.push({ code: "ACCOUNT_MISSING", field, message: "Map " + role.replaceAll("_", " ").toLowerCase() + " before this operation." });
    for (const choice of choices) if (!choice.eligible)
      blockers.push({ code: "ACCOUNT_UNSUITABLE", field, message: choice.code + " · " + choice.name + ": " + choice.reason });
  }
  if (relevant.includes("FUNDING_CASH") && accounts.FUNDING_CASH[0] && accounts.FUNDING_CASH[0].id === accounts.PETTY_CASH_FUND[0]?.id)
    blockers.push({ code: "DUPLICATE_ACCOUNT", field: "accounts.PETTY_CASH_FUND", message: "Funding cash/bank and the Petty Cash Fund account must be different." });
  return readiness(blockers);
}

export async function onboardingSettings(signal: AbortSignal): Promise<Settings> {
  return (await previewOnboardingSettings({}, signal)).before;
}

export async function previewOnboardingSettings(updates: Partial<Settings["accounts"]>, signal: AbortSignal) {
  const [[saved], mappings] = await Promise.all([
    readPettyCashRows("petty_cash_settings", Setting, { fields: Object.keys(Setting.shape).join(","), filter: JSON.stringify({ id: eq(1) }), limit: "1" }, signal),
    currentMappings(signal),
  ]);
  const ids = [...new Set([...mappings.map(row => row.coa_id), ...Object.values(updates).flat()])];
  const choices = new Map<number, z.output<typeof ReplenishmentLedgerAccount>>();
  for (let offset = 0; offset < ids.length; offset += 50) {
    const batch = ids.slice(offset, offset + 50);
    const rows = await readPettyCashRows("chart_of_accounts", ReplenishmentLedgerAccount, {
      fields: replenishmentLedgerFields, filter: JSON.stringify({ coa_id: { _in: batch } }), limit: String(batch.length),
    }, signal);
    for (const row of rows) choices.set(row.coa_id, row);
  }
  const current = Object.fromEntries(roles.map(role => [role, mappings.filter(row => row.role === role).map(row => row.coa_id)])) as Settings["accounts"];
  function project(accounts: Settings["accounts"]): Settings {
    const resolvedAccounts = Object.fromEntries(roles.map(role => [role, accounts[role].flatMap(id => {
      const account = choices.get(id);
      return account ? [replenishmentAccountChoice(account, role)] : [];
    })])) as Settings["resolvedAccounts"];
    return { usageWarning: saved?.usage_warning ?? 60, usageCritical: saved?.usage_critical ?? 85, staleDays: saved?.stale_days ?? 30,
      accounts, resolvedAccounts, readiness: {
        FUNDING: accountReadiness(resolvedAccounts, ["FUNDING_CASH", "PETTY_CASH_FUND"]), EXPENSE: accountReadiness(resolvedAccounts, ["EXPENSE"]),
        INPUT_VAT: accountReadiness(resolvedAccounts, ["INPUT_VAT"]), EWT: accountReadiness(resolvedAccounts, ["EWT_PAYABLE"]),
        VARIANCE: accountReadiness(resolvedAccounts, ["CASH_OVER_SHORT"]),
      },
    };
  }
  const before = project(current);
  const after = Object.keys(updates).length ? project({ ...current, ...updates }) : before;
  return { before, after };
}

function payeeProfile(row: z.output<typeof Payee>, allowedExpenses: Set<number>): Profile {
  const tin = row.tin ?? "", address = row.tax_address ?? "", postalCode = row.postal_code ?? "";
  const expense = row.default_expense_coa_id ? replenishmentAccountChoice(row.default_expense_coa_id, "EXPENSE") : null;
  const blockers: Blocker[] = [];
  if (!row.is_active) blockers.push({ code: "PAYEE_INACTIVE", field: "active", message: "This payee is inactive." });
  if (!completeVoucherTin(tin)) blockers.push({ code: "TIN_MISSING", field: "tin",
    message: "TIN is incomplete. This is not a tax exemption; VAT/EWT/certificate eligibility requires complete identity." });
  if (!address.trim() || !postalCode.trim()) blockers.push({ code: "PAYEE_ADDRESS_INCOMPLETE", field: "taxAddress",
    message: "Registered tax address and ZIP are required for certificate readiness." });
  if (expense && !expense.eligible) blockers.push({ code: "EXPENSE_ACCOUNT_UNSUITABLE", field: "defaultExpenseCoaId", message: expense.reason ?? "" });
  if (expense && !allowedExpenses.has(expense.id)) blockers.push({ code: "EXPENSE_ACCOUNT_NOT_ALLOWED", field: "defaultExpenseCoaId",
    message: "The default expense account is not in the current allowed expense accounts." });
  const payee: Choice = { id: row.id, code: "PC-" + row.id, name: row.payee_name,
    status: row.is_active ? "ACTIVE" : "INACTIVE", classification: row.payee_kind, eligible: row.is_active, reason: null,
    details: { profileId: row.id, tin, address, postalCode, vatRegistered: row.vat_registered },
  };
  return { id: row.id, version: row.version, payeeName: row.payee_name, tin, payeeKind: row.payee_kind, vatRegistered: row.vat_registered,
    taxAddress: address, postalCode, defaultExpenseCoaId: expense?.id ?? null, active: row.is_active,
    payee, defaultExpenseAccount: expense, readiness: readiness(blockers),
  };
}

async function payeeRow(id: string, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_payee_profiles", Payee, { fields: voucherPayeeFields, filter: JSON.stringify({ id: eq(id) }), limit: "1" }, signal);
  if (!row) throw missing("Petty Cash payee profile not found.");
  return row;
}

export async function onboardingPayee(id: string, signal: AbortSignal) {
  const [row, accounts] = await Promise.all([payeeRow(id, signal), currentMappings(signal, "EXPENSE")]);
  return payeeProfile(row, new Set(accounts.map(account => account.coa_id)));
}

export async function previewOnboardingPayee(values: Pick<Profile, "payeeName" | "tin" | "payeeKind" | "vatRegistered"
  | "taxAddress" | "postalCode" | "defaultExpenseCoaId" | "active">, id: number, version: number, signal: AbortSignal) {
  const [mappings, [expense]] = await Promise.all([
    currentMappings(signal, "EXPENSE"),
    values.defaultExpenseCoaId !== null ? readPettyCashRows("chart_of_accounts", ReplenishmentLedgerAccount, {
      fields: replenishmentLedgerFields, filter: JSON.stringify({ coa_id: eq(values.defaultExpenseCoaId) }), limit: "1",
    }, signal) : [],
  ]);
  if (values.defaultExpenseCoaId !== null && !expense) return null;
  return payeeProfile({ id, version, payee_name: values.payeeName, tin: values.tin, payee_kind: values.payeeKind,
    vat_registered: values.vatRegistered, tax_address: values.taxAddress, postal_code: values.postalCode,
    default_expense_coa_id: expense ?? null, is_active: values.active }, new Set(mappings.map(row => row.coa_id)));
}
const OptionalBoolean = z.union([z.literal("true"), z.literal("1"), z.literal("on"), z.literal("yes"), z.literal("false"),
  z.literal("0"), z.literal("off"), z.literal("no")]).transform(value => ["true", "1", "on", "yes"].includes(value));

export async function onboardingPayees(query: URLSearchParams, signal: AbortSignal): Promise<Page<Profile>> {
  const { page, pageSize, search, offset, limit } = pagination(query);
  const kind = (query.get("payeeKind") ?? "ALL").trim().toUpperCase() || "ALL";
  const account = (query.get("defaultExpense") ?? "ALL").trim().toUpperCase() || "ALL";
  const vat = OptionalBoolean.nullable().safeParse(query.get("vatRegistered")?.toLowerCase() || null);
  if (!["ALL", "INDIVIDUAL", "CORPORATION"].includes(kind)) throw invalid("Invalid payee type filter.");
  if (!vat.success) throw invalid("Select a valid VAT registration filter.");
  const accountId = directusId.safeParse(account);
  if (account !== "ALL" && account !== "NONE" && !accountId.success) throw invalid("Invalid default account filter.");
  const filter = JSON.stringify({
    ...(kind !== "ALL" ? { payee_kind: eq(kind) } : {}), ...(vat.data !== null ? { vat_registered: eq(vat.data) } : {}),
    ...(account === "NONE" ? { default_expense_coa_id: { _null: true } } : accountId.success ? { default_expense_coa_id: eq(accountId.data) } : {}),
    ...(search ? { _or: [{ payee_name: contains(search) }, { tin: contains(search.replace(/[\s-]/g, "")) },
      ...(!search.replace(/[\s-]/g, "") ? [{ tin: { _null: true } }] : [])] } : {}),
  });
  const [rows, [count], mappings] = await Promise.all([
    readPettyCashRows("petty_cash_payee_profiles", Payee, { fields: voucherPayeeFields, filter, sort: "payee_name,id", limit, offset }, signal),
    readPettyCashRows("petty_cash_payee_profiles", Count, { filter, "aggregate[count]": "*" }, signal),
    currentMappings(signal, "EXPENSE"),
  ]);
  const allowed = new Set(mappings.map(row => row.coa_id));
  return { items: rows.map(row => payeeProfile(row, allowed)), page, pageSize, total: count.count };
}

export async function onboardingPayeeAccountOptions(signal: AbortSignal) {
  const schema = z.object({ default_expense_coa_id: directusId });
  const filter = JSON.stringify({ default_expense_coa_id: { _nnull: true } });
  const ids = await readAllPettyCashRows("petty_cash_payee_profiles", schema, {
    fields: "default_expense_coa_id", filter, groupBy: "default_expense_coa_id", sort: "default_expense_coa_id",
  }, signal);
  const accountIds = ids.map(row => row.default_expense_coa_id);
  const accounts: Choice[] = [];
  for (let offset = 0; offset < accountIds.length; offset += 50) {
    const batch = accountIds.slice(offset, offset + 50);
    const rows = await readPettyCashRows("chart_of_accounts", ReplenishmentLedgerAccount, {
      fields: replenishmentLedgerFields, filter: JSON.stringify({ coa_id: { _in: batch } }), limit: String(batch.length),
    }, signal);
    accounts.push(...rows.map(row => replenishmentAccountChoice(row, "EXPENSE")));
  }
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return accounts.sort((a, b) => compare(a.code, b.code) || compare(a.name, b.name));
}

function taxRule(row: z.output<typeof Tax>): TaxRule {
  return { id: row.id, version: row.version, ruleKind: row.rule_kind, code: row.code, payeeKind: row.payee_kind, rate: Number(row.rate),
    effectiveFrom: row.effective_from, effectiveTo: row.effective_to, documentTypes: row.document_types, state: row.state,
    sourceReference: row.source_reference, verificationNote: row.verification_note, verifiedBy: row.verified_by,
    verifiedAt: row.verified_timestamp_text ? voucherTimestamp(row.verified_timestamp_text) : null,
  };
}

export async function onboardingTaxRule(id: string, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_tax_rules", Tax, { fields: Object.keys(Tax.shape).join(","), filter: JSON.stringify({ id: eq(id) }), limit: "1" }, signal);
  if (!row) throw missing("Tax rule not found.");
  return taxRule(row);
}

export async function onboardingTaxRules(query: URLSearchParams, signal: AbortSignal): Promise<Page<TaxRule>> {
  const { page, pageSize, search, offset, limit } = pagination(query);
  const kind = query.get("ruleKind") || null;
  const profileId = directusId.nullable().safeParse(query.get("profileId") || null);
  const date = z.iso.date().nullable().safeParse(query.get("date") || null);
  const eligible = OptionalBoolean.safeParse((query.get("eligibleOnly") || "false").toLowerCase());
  if (kind && !["VAT", "EWT"].includes(kind)) throw invalid("Invalid tax rule kind.");
  if (!profileId.success || !date.success || !eligible.success) throw invalid("Enter a valid payee profile, date and eligibility filter.");
  const payee = profileId.data ? await payeeRow(String(profileId.data), signal) : null;
  if (eligible.data && payee && (!payee.is_active || !completeVoucherTin(payee.tin))) return { page, pageSize, items: [], total: 0 };
  const on = date.data ?? reportNow().slice(0, 10);
  const conditions = [
    ...(kind ? [{ rule_kind: eq(kind) }] : []), ...(payee ? [{ payee_kind: { _in: [payee.payee_kind, "BOTH"] } }] : []),
    ...(eligible.data ? [{ state: eq("VERIFIED"), effective_from: { _lte: on } }, { _or: [{ effective_to: { _null: true } }, { effective_to: { _gte: on } }] }] : []),
    ...(eligible.data && payee && !payee.vat_registered ? [{ rule_kind: { _neq: "VAT" } }] : []),
    ...(search ? [{ _or: [{ code: contains(search) }, { source_reference: contains(search) }] }] : []),
  ];
  const filter = JSON.stringify(conditions.length ? { _and: conditions } : {});
  const [rows, [count]] = await Promise.all([
    readPettyCashRows("petty_cash_tax_rules", Tax, { fields: Object.keys(Tax.shape).join(","), filter, sort: "code,-effective_from,id", limit, offset }, signal),
    readPettyCashRows("petty_cash_tax_rules", Count, { filter, "aggregate[count]": "*" }, signal),
  ]);
  return { items: rows.map(taxRule), page, pageSize, total: count.count };
}

const ref = z.object({ id: directusId, code: z.string().nullish(), name: z.string().nullish() });
const Policy = z.object({ policyVersion: z.coerce.number().int().nullish(), branch: ref.nullish(), department: ref.nullish(),
  division: ref.nullish(), custodian: ref.nullish(), requestedBy: ref.nullish(),
});
const Person = z.object({ user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const Json = z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()]);
const Amount = z.union([z.number(), z.string().transform(Number)]);
const FundRecord = z.object({ id: directusId, doc_no: z.string(), name: z.string().nullable(), status: z.string(),
  imprest_amount: Amount.nullable(), per_voucher_limit: Amount.nullable(), approval_threshold: Amount.nullable(), expected_cash: Amount,
  version: z.coerce.number().int(), created_timestamp_text: z.string(), policy_snapshot: Json.pipe(Policy.nullable()),
  account_snapshot: Json.pipe(ref.partial().nullable()),
  branch_id: z.object({ id: directusId, branch_code: z.string().nullable(), branch_name: z.string().nullable() }).nullable(),
  department_id: z.object({ department_id: directusId, department_name: z.string().nullable() }).nullable(),
  division_id: z.object({ division_id: directusId, division_name: z.string().nullable() }).nullable(),
  custodian_id: Person.nullable(), requested_by: Person.nullable(),
  company_id: z.object({ company_id: directusId, company_code: z.string().nullable(), company_name: z.string().nullable() }).nullable(),
});
const personFields = (key: string) => Object.keys(Person.shape).map(field => key + "." + field).join(",");
const fundFields = "id,doc_no,name,status,imprest_amount,per_voucher_limit,approval_threshold,expected_cash,version,created_timestamp_text,policy_snapshot,account_snapshot,"
  + "branch_id.id,branch_id.branch_code,branch_id.branch_name,department_id.department_id,department_id.department_name,division_id.division_id,division_id.division_name,"
  + "company_id.company_id,company_id.company_code,company_id.company_name," + personFields("custodian_id") + "," + personFields("requested_by");
const name = (person: z.output<typeof Person> | null) => [person?.user_fname, person?.user_mname, person?.user_lname].filter(Boolean).join(" ").trim();
const reference = (id?: number, code?: string | null, title?: string | null): FundReference | null =>
  id ? { id, code: code ?? "", name: title ?? "" } : null;

function fundRecord(row: z.output<typeof FundRecord>): Fund {
  const snapshot = row.policy_snapshot && Object.hasOwn(row.policy_snapshot, "requestedBy") ? row.policy_snapshot : null;
  const { branch_id: branch, department_id: department, division_id: division, custodian_id: custodian, requested_by: requester, company_id: company } = row;
  const stored = (value: z.output<typeof ref> | null | undefined) => reference(value?.id, value?.code, value?.name);
  return { id: row.id, docNo: row.doc_no, name: row.name, status: row.status, imprestAmount: row.imprest_amount,
    perVoucherLimit: row.per_voucher_limit, approvalThreshold: row.approval_threshold, expectedCash: row.expected_cash,
    version: row.version, createdAt: voucherTimestamp(row.created_timestamp_text), policyVersion: snapshot?.policyVersion ?? null,
    branch: snapshot ? stored(snapshot.branch) : reference(branch?.id, branch?.branch_code, branch?.branch_name),
    department: snapshot ? stored(snapshot.department) : reference(department?.department_id, String(department?.department_id), department?.department_name),
    division: snapshot ? stored(snapshot.division) : reference(division?.division_id, String(division?.division_id), division?.division_name),
    custodian: snapshot ? stored(snapshot.custodian) : reference(custodian?.user_id, String(custodian?.user_id), name(custodian)),
    requestedBy: snapshot ? stored(snapshot.requestedBy) : reference(requester?.user_id, String(requester?.user_id), name(requester)),
    fundAccount: reference(row.account_snapshot?.id, row.account_snapshot?.code, row.account_snapshot?.name),
    company: reference(company?.company_id, company?.company_code, company?.company_name),
  };
}

export async function onboardingFund(id: string, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_funds", FundRecord, {
    fields: fundFields, filter: JSON.stringify({ id: eq(id), status: { _neq: "DELETED" } }), limit: "1",
  }, signal);
  if (!row) throw missing("Petty Cash fund request not found.");
  return fundRecord(row);
}

export async function onboardingFunds(query: URLSearchParams, signal: AbortSignal): Promise<Page<Fund>> {
  const { page, pageSize, search, offset, limit } = pagination(query);
  const department = directusId.nullable().safeParse(query.get("departmentId") || null);
  const custodian = directusId.nullable().safeParse(query.get("custodianId") || null);
  const status = (query.get("status") ?? "ALL").trim().toUpperCase() || "ALL";
  if (!department.success) throw invalid("Invalid department filter.");
  if (!custodian.success) throw invalid("Invalid custodian filter.");
  if (!["ALL", "PENDING", "ACTIVE", "REJECTED", "CLOSED"].includes(status)) throw invalid("Invalid fund status.");
  const scope = { status: status === "ALL" ? { _neq: "DELETED" } : eq(status),
    ...(department.data != null ? { department_id: eq(department.data) } : {}), ...(custodian.data != null ? { custodian_id: eq(custodian.data) } : {}),
  };
  if (search) {
    // A requester search can span first, middle and last names. Load only the matching scope's labels before paging.
    const labels = await readAllPettyCashRows("petty_cash_funds", FundRecord.pick({ id: true, doc_no: true, name: true, requested_by: true }), {
      fields: "id,doc_no,name," + personFields("requested_by"), filter: JSON.stringify(scope), sort: "-id",
    }, signal);
    const normalized = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
    const term = normalized(search);
    const matches = labels.filter(row => [row.doc_no, row.name ?? "", name(row.requested_by)].some(value => normalized(value).includes(term)));
    const ids = matches.slice(Number(offset), Number(offset) + pageSize).map(row => row.id);
    const rows = ids.length ? await readPettyCashRows("petty_cash_funds", FundRecord, {
      fields: fundFields, filter: JSON.stringify({ ...scope, id: { _in: ids } }), sort: "-id", limit,
    }, signal) : [];
    return { items: rows.map(fundRecord), total: matches.length, page, pageSize };
  }
  const filter = JSON.stringify(scope);
  const [rows, [count]] = await Promise.all([
    readPettyCashRows("petty_cash_funds", FundRecord, { fields: fundFields, filter, sort: "-id", limit, offset }, signal),
    readPettyCashRows("petty_cash_funds", Count, { filter, "aggregate[count]": "*" }, signal),
  ]);
  return { items: rows.map(fundRecord), total: count.count, page, pageSize };
}

async function certificateBlockers(companyId: number | null, signal: AbortSignal): Promise<Blocker[]> {
  const Company = z.object({ company_name: z.string().nullable(), company_tin: z.string().nullable(), company_zipCode: z.string().nullable(),
    company_address: z.string().nullable(), company_brgy: z.string().nullable(), company_city: z.string().nullable(), company_province: z.string().nullable(),
  });
  const rows = companyId === null ? [] : await readPettyCashRows("company_list", Company, {
    fields: Object.keys(Company.shape).join(","), limit: "1", filter: JSON.stringify({ company_id: eq(companyId), status: eq("ACTIVE"), is_deleted: eq(0) }),
  }, signal);
  const [company] = rows;
  if (!company?.company_name?.trim() || companyId === null)
    return [{ code: "COMPANY_MISSING", field: "companyId", message: "Select an active company from the company directory." }];
  const blockers: Blocker[] = [];
  if (![company.company_address, company.company_brgy, company.company_city, company.company_province].some(part => part?.trim()))
    blockers.push({ code: "COMPANY_IDENTITY_INCOMPLETE", field: "company.address", message: "Complete the selected company record in shared Company management." });
  if (!company.company_zipCode?.trim())
    blockers.push({ code: "COMPANY_IDENTITY_INCOMPLETE", field: "company.postalCode", message: "Complete the selected company record in shared Company management." });
  if (!completeVoucherTin(company.company_tin))
    blockers.push({ code: "COMPANY_IDENTITY_INCOMPLETE", field: "company.tin", message: "Configure a valid TIN in shared Company management for the selected company." });
  const signatory = await pettyCashCompanySignatory(String(companyId), signal);
  const signatoryValid = "userId" in signatory && signatory.name?.trim() && signatory.title?.trim() && completeVoucherTin(signatory.tin ?? null);
  const [person] = signatoryValid ? await readPettyCashRows("user", z.object({
    is_deleted: personnelFlag, is_blocked: personnelFlag, separation_date: z.string().nullable(),
  }), { fields: "is_deleted,is_blocked,separation_date", filter: JSON.stringify({ user_id: eq(signatory.userId!) }), limit: "1" }, signal) : [];
  if (!person || person.is_deleted || person.is_blocked || person.separation_date && person.separation_date.slice(0, 10) <= reportNow().slice(0, 10))
    blockers.push({ code: "SIGNATORY_INCOMPLETE", field: "company.signatory",
      message: "Configure an active authorized signatory, title and valid TIN in Reports → Form 2307 signatory setup." });
  return blockers;
}

export async function onboardingReadiness(query: URLSearchParams, signal: AbortSignal) {
  const operation = query.get("operation") || "FUNDING";
  const parsed = z.object({ profileId: directusId.nullable(), taxRuleId: directusId.nullable(), date: z.iso.date().nullable(),
    companyId: directusId.nullable(), documentType: z.string().nullable(),
  }).safeParse({ profileId: query.get("profileId") || null, taxRuleId: query.get("taxRuleId") || null, date: query.get("date") || null,
    companyId: query.get("companyId") || null, documentType: query.get("documentType") || null });
  if (!parsed.success) throw invalid("Enter valid identifiers and dates (YYYY-MM-DD).");
  if (!["FUNDING", "EXPENSE", "INPUT_VAT", "EWT", "VARIANCE", "CERTIFICATE"].includes(operation))
    throw invalid("Unknown Petty Cash readiness operation.");
  const { profileId, taxRuleId, date, companyId, documentType } = parsed.data;
  const [base, profile] = await Promise.all([
    operation === "CERTIFICATE" ? certificateBlockers(companyId, signal) : onboardingSettings(signal).then(settings => settings.readiness[operation].blockers),
    profileId === null ? null : onboardingPayee(String(profileId), signal),
  ]);
  const blockers = [...base], needsTaxIdentity = ["INPUT_VAT", "EWT", "CERTIFICATE"].includes(operation);
  if (!profile && needsTaxIdentity) blockers.push({ code: "PAYEE_PROFILE_REQUIRED", field: "profileId", message: "Select a configured payee profile for tax readiness." });
  if (profile) {
    if (!profile.active) blockers.push({ code: "PAYEE_INACTIVE", field: "active", message: "The Petty Cash payee is inactive." });
    if (needsTaxIdentity && !completeVoucherTin(profile.tin)) blockers.push({ code: "TIN_MISSING", field: "tin",
      message: "Complete the payee TIN before using this tax treatment; missing TIN is not an exemption." });
    if (operation === "INPUT_VAT" && !profile.vatRegistered)
      blockers.push({ code: "PAYEE_NON_VAT", field: "payeeKind", message: "Input VAT requires a VAT-registered payee." });
    if (operation === "CERTIFICATE") blockers.push(...profile.readiness.blockers.filter(item => item.code === "PAYEE_ADDRESS_INCOMPLETE"));
    if (operation === "EXPENSE") blockers.push(...profile.readiness.blockers.filter(item => item.code.startsWith("EXPENSE_ACCOUNT_")));
  }
  if (operation === "INPUT_VAT" || operation === "EWT") {
    const kind = operation === "EWT" ? "EWT" : "VAT", on = date ?? reportNow().slice(0, 10);
    if (taxRuleId === null) blockers.push({ code: "TAX_RULE_REQUIRED", field: "taxRuleId", message: "Select a verified, date-effective " + kind + " rule." });
    else {
      const rule = await onboardingTaxRule(String(taxRuleId), signal);
      if (rule.state !== "VERIFIED" || rule.ruleKind !== kind || on < rule.effectiveFrom || rule.effectiveTo && on > rule.effectiveTo ||
          profile && rule.payeeKind !== "BOTH" && rule.payeeKind !== profile.payeeKind)
        blockers.push({ code: "TAX_RULE_INELIGIBLE", field: "taxRuleId", message: "The tax rule is unverified, out of date or unsuitable for this payee classification." });
      if (rule.documentTypes.length && (!documentType || !rule.documentTypes.includes(documentType)))
        blockers.push({ code: "DOCUMENT_INELIGIBLE", field: "documentType", message: "The selected document type is not eligible under the verified tax rule." });
    }
  }
  return readiness(blockers);
}

export async function onboardingMasterLinks(actorId: number, isAdmin: boolean, signal: AbortSignal) {
  const slugs = { departments: "department", personnel: "employee-admin-master-list", company: "company-profile" };
  const rows = await readPettyCashRows("modules", z.object({ id: directusId, slug: z.string(), base_path: z.string() }), {
    fields: "id,slug,base_path", limit: "50", filter: JSON.stringify({ slug: { _in: Object.values(slugs) }, base_path: { _nnull: true },
      status: eq("active"), subsystem_id: { slug: eq("hrm") } }),
  }, signal);
  const grants = !isAdmin && rows.length ? await readAllPettyCashRows("user_access_modules", z.object({ module_id: directusId }), {
    fields: "module_id", sort: "id", filter: JSON.stringify({ user_id: eq(actorId), module_id: { _in: rows.map(row => row.id) } }),
  }, signal) : [];
  const granted = new Set(grants.map(grant => grant.module_id));
  return Object.fromEntries(Object.entries(slugs).map(([key, slug]) => {
    const matches = rows.filter(row => row.slug === slug);
    const matchedModule = matches.length === 1 ? matches[0] : null;
    return [key, { path: matchedModule?.base_path ?? null, allowed: matchedModule !== null && (isAdmin || granted.has(matchedModule.id)) }];
  }));
}
