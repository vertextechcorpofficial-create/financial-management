import type { AccountReference, CompanyReference } from "../../reference-types";
import type { BankConfiguration } from "../setup-types";
import { directusItem, directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";

interface DirectusBankRow {
  bank_id?: unknown;
  bank_name?: unknown;
  branch?: unknown;
  account_number?: unknown;
  opening_balance?: unknown;
  currency?: unknown;
  is_active?: unknown;
  account_status?: unknown;
  company_id?: unknown;
  gl_coa_id?: unknown;
  reconciliation_version?: unknown;
}

interface DirectusCompanyRow {
  company_id?: unknown;
  company_code?: unknown;
  company_name?: unknown;
}

interface DirectusAccountRow {
  coa_id?: unknown;
  gl_code?: unknown;
  account_title?: unknown;
  status?: unknown;
  bsis_code?: { bsis_code?: unknown } | null;
  account_type?: { account_name?: unknown } | null;
}

function positiveId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function flag(value: unknown): boolean {
  return value === true || Number(value) === 1 || value === "1";
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : String(value ?? "").trim() || fallback;
}

function rawText(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function moneyText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const parsed = Number(raw.replaceAll(",", ""));
  return Number.isFinite(parsed) ? parsed.toFixed(2) : raw;
}

function company(row: DirectusCompanyRow | null): CompanyReference | null {
  const id = positiveId(row?.company_id);
  if (!id) return null;
  return {
    id,
    code: rawText(row?.company_code),
    name: rawText(row?.company_name)
  };
}

function account(row: DirectusAccountRow | null): AccountReference | null {
  const id = positiveId(row?.coa_id);
  if (!id) return null;
  const classification = [
    text(row?.bsis_code?.bsis_code),
    text(row?.account_type?.account_name)
  ].filter(Boolean).join(" / ");
  return {
    id,
    code: text(row?.gl_code),
    name: text(row?.account_title),
    status: text(row?.status).toLowerCase(),
    classification
  };
}

function bankBase(row: DirectusBankRow): Omit<BankConfiguration, "company" | "account"> {
  const accountNumber = text(row.account_number);
  const id = positiveId(row.bank_id);
  if (!id) throw new Error("The bank account has an invalid ID.");
  return {
    id,
    bankName: rawText(row.bank_name),
    branch: rawText(row.branch),
    accountNumber: accountNumber || null,
    openingBalance: moneyText(row.opening_balance),
    currency: rawText(row.currency),
    status: rawText(row.account_status),
    isActive: flag(row.is_active) && rawText(row.account_status) === "ACTIVE",
    companyId: positiveId(row.company_id),
    glCoaId: positiveId(row.gl_coa_id),
    version: Number(row.reconciliation_version ?? 0) || 0
  };
}

async function bankConfiguration(bankId: number, signal?: AbortSignal): Promise<BankConfiguration> {
  const bank = await directusItem<DirectusBankRow>("bank_accounts", bankId, {
    fields: "bank_id,bank_name,branch,account_number,opening_balance,currency,is_active,account_status,company_id,gl_coa_id,reconciliation_version",
    signal
  });
  if (!bank) throw new BankReconciliationRequestError(404, "Bank account not found.");
  const base = bankBase(bank);
  const [companyRow, accountRow] = await Promise.all([
    base.companyId
      ? directusItem<DirectusCompanyRow>("company_list", base.companyId, {
        fields: "company_id,company_code,company_name",
        signal
      })
      : null,
    base.glCoaId
      ? directusItem<DirectusAccountRow>("chart_of_accounts", base.glCoaId, {
        fields: "coa_id,gl_code,account_title,status,bsis_code.bsis_code,account_type.account_name",
        signal
      })
      : null
  ]);
  return {
    ...base,
    company: company(companyRow),
    account: account(accountRow)
  };
}

export async function getBankConfiguration(bankId: number, signal?: AbortSignal): Promise<BankConfiguration> {
  return bankConfiguration(bankId, signal);
}

export async function getBankConfigurationForOnboarding(bankId: number, signal?: AbortSignal) {
  const [bank, companies] = await Promise.all([
    bankConfiguration(bankId, signal),
    directusItems<DirectusCompanyRow>("company_list", {
      fields: "company_id,company_code,company_name",
      "filter[is_deleted][_eq]": "0",
      sort: "company_name,company_id",
      limit: "-1"
    }, { signal })
  ]);
  return {
    bank,
    companies: companies.map(company).filter((row): row is CompanyReference => row !== null)
  };
}
