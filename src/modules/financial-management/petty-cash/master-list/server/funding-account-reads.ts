import "server-only";

import { z } from "zod";
import type { Choice, Page } from "../onboarding-types";
import { directusId, readPettyCashRows } from "../../server/directus";

const Bank = z.object({
  bank_id: directusId, bank_name: z.string().nullable(), account_name: z.string().nullable(),
  account_number: z.string().nullable(), branch: z.string().nullable(), account_type: z.string().nullable(),
  account_status: z.string().nullable(), is_active: z.union([z.boolean(), z.number(), z.string()]).nullable(),
  gl_coa_id: directusId.nullable(), company_id: directusId.nullable(),
});
const Ledger = z.object({
  coa_id: directusId, gl_code: z.string().nullable(), account_title: z.string().nullable(), status: z.string().nullable(),
  bsis_code: z.object({ bsis_code: z.string().nullable() }).nullable(),
  account_type: z.object({ account_name: z.string().nullable() }).nullable(),
});
const Count = z.object({ count: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) });
const ledgerFields = "coa_id,gl_code,account_title,status,bsis_code.bsis_code,account_type.account_name";

export async function fundLedgerAccount(id: number, signal: AbortSignal) {
  const [ledger] = await readPettyCashRows("chart_of_accounts", Ledger, {
    fields: ledgerFields, filter: JSON.stringify({ coa_id: { _eq: id } }), limit: "1",
  }, signal);
  if (!ledger || !ledger.gl_code || !ledger.account_title
    || !["pending", "approved"].includes(ledger.status?.toLowerCase() ?? "")
    || ledger.bsis_code?.bsis_code !== "BS" || ledger.account_type?.account_name !== "CURRENT ASSETS"
    || /^(DMY-|QA-)|^(RTEST|TEST)$/i.test(ledger.gl_code) || /dummy|test/i.test(ledger.account_title)
    || !/petty cash|cash on hand|imprest/i.test(ledger.account_title)) return null;
  return { id: ledger.coa_id, code: ledger.gl_code, name: ledger.account_title };
}

function fundingChoice(bank: z.output<typeof Bank>, ledger?: z.output<typeof Ledger>): Choice {
  const bankName = bank.bank_name?.trim() ?? "";
  const accountName = bank.account_name?.trim() ?? "";
  const accountNumber = bank.account_number?.trim() ?? "";
  const branch = bank.branch?.trim() ?? "";
  const accountType = bank.account_type?.trim() ?? "";
  const glCode = ledger?.gl_code?.trim() ?? "";
  const glTitle = ledger?.account_title?.trim() ?? "";
  const glStatus = ledger?.status?.trim() ?? "";
  const active = bank.is_active === true || bank.is_active === 1 || bank.is_active === "1";
  const status = bank.account_status?.trim() || (active ? "ACTIVE" : "INACTIVE");
  const glAccountCode = glCode.toUpperCase();
  const title = glTitle.toLowerCase();
  let reason: string | null = null;
  if (!ledger) reason = "Link this bank account to a Cash in Bank or Cash on Hand GL account under Current Assets.";
  else if (!glCode && !glTitle) reason = "The linked GL account no longer exists.";
  else if (!["pending", "approved"].includes(glStatus.toLowerCase())) reason = `The linked GL account must be Pending or Approved; current status: ${glStatus || "unknown"}.`;
  else if (ledger.bsis_code?.bsis_code?.trim() !== "BS" || ledger.account_type?.account_name?.trim() !== "CURRENT ASSETS")
    reason = "The linked GL account must be a Cash in Bank or Cash on Hand account under Current Assets.";
  else if (/^(DMY-|QA-)|^(RTEST|TEST)$/.test(glAccountCode) || /dummy|test|petty cash/.test(title)
    || !/cash in bank|cash on hand|cash at bank|bank account|checking|savings/.test(title))
    reason = "Select a Cash in Bank or Cash on Hand GL account; test, dummy, and petty cash accounts cannot be used.";

  return {
    id: ledger?.coa_id ?? -bank.bank_id, code: bankName,
    name: accountName ? `${accountName} (${accountNumber})` : `Account ${accountNumber}`,
    status, classification: [branch, accountType].filter(Boolean).join(" \u00b7 ") || "Bank account",
    eligible: reason === null, reason,
    details: { kind: "BANK_ACCOUNT", bankId: bank.bank_id, bankName, accountName, accountNumber, branch,
      accountType, glCoaId: ledger?.coa_id ?? null, glCode, glTitle, glStatus, companyId: bank.company_id, isActive: active },
  };
}

export async function fundingAccountChoices(
  { search, page, pageSize, id }: { search: string; page: number; pageSize: number; id?: number }, signal: AbortSignal,
): Promise<Page<Choice>> {
  const filter = JSON.stringify({ _and: [
    { _or: [{ account_status: { _eq: "ACTIVE" } }, { _and: [
      { account_status: { _empty: true } }, { is_active: { _eq: 1 } },
    ] }] },
    ...(search ? [{ _or: ["bank_name", "account_name", "account_number", "branch"].map(field => ({ [field]: { _icontains: search } })) }] : []),
    ...(id === undefined ? [] : [{ gl_coa_id: { _eq: id } }]),
  ] });
  const [banks, [total]] = await Promise.all([
    readPettyCashRows("bank_accounts", Bank, {
      fields: Object.keys(Bank.shape).join(","), filter, sort: "bank_name,account_name,bank_id",
      limit: String(pageSize), offset: String((page - 1) * pageSize),
    }, signal),
    readPettyCashRows("bank_accounts", Count, { "aggregate[count]": "*", filter }, signal),
  ]);
  const ids = [...new Set(banks.flatMap(bank => bank.gl_coa_id === null ? [] : [bank.gl_coa_id]))];
  const ledgers = ids.length ? await readPettyCashRows("chart_of_accounts", Ledger, {
    fields: ledgerFields,
    filter: JSON.stringify({ coa_id: { _in: ids } }), limit: String(ids.length),
  }, signal) : [];
  const accounts = new Map(ledgers.map(ledger => [ledger.coa_id, ledger]));
  return { items: banks.map(bank => fundingChoice(bank, accounts.get(bank.gl_coa_id ?? 0))), page, pageSize, total: total.count };
}
