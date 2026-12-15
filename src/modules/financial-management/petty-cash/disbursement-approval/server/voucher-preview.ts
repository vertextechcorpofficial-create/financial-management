import "server-only";

import { z } from "zod";
import { VOUCHER_DOCUMENTS, type VoucherAmounts } from "../voucher-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { ReplenishmentLedgerAccount, replenishmentAccountChoice, replenishmentLedgerFields, replenishmentPreviewToken, replenishmentTokenDecimal } from "./replenishment-preview";
import { reportNow } from "./report-filters";
import { completeVoucherTin, VoucherPayee, voucherPayeeChoice, voucherPayeeFields, VoucherTaxRule } from "./voucher-lookups";

const nullableId = directusId.nullish().transform(value => value ?? null);
const text = z.string().nullish().transform(value => value ?? "");
const VoucherInputLine = z.object({
  key: text, documentType: text, receiptNo: text, expenseCoaId: nullableId,
  gross: z.union([z.string(), z.number()]).nullish().transform(value => String(value ?? "")),
  vatIncluded: z.boolean().nullish(), vatRuleId: nullableId, ewtRuleId: nullableId,
});
const Input = z.object({
  voucherId: nullableId, fundId: nullableId, payeeProfileId: nullableId, date: z.iso.date().nullish(), particulars: text,
  lines: z.array(VoucherInputLine.nullable()).nullish(),
});
const Fund = z.object({ id: directusId, status: z.string(), approved_at: z.string().nullable(), version: z.coerce.number().int(),
  per_voucher_limit: z.union([z.string(), z.number()]).transform(String) });
const TaxRule = VoucherTaxRule.extend({ rule_kind: z.string(), state: z.string(), payee_kind: z.string(),
  effective_from: z.iso.date(), effective_to: z.iso.date().nullable(), source_reference: z.string().nullable() });
const Mapping = z.object({ role: z.enum(["INPUT_VAT", "EWT_PAYABLE"]), coa_id: directusId });
const Claim = z.object({ normalized_receipt: z.string() });
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const prohibited = /cash ?advance|(^|[^a-z])iou([^a-z]|$)|\bloans?\b|salar(y|ies)|payroll|13th|personal (check|cheque)|encash/i;
const maxCents = 999999999999999999n;
const trim = (value: string) => value.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "");
const normalizeReceipt = (value: string) => trim(value).toUpperCase();
const eq = (id: number) => ({ _eq: id });
const invalidRequest = (message: string) => new FundCommandError(400, "INVALID_REQUEST", message);
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);
const missing = (message: string) => new FundCommandError(404, "NOT_FOUND", message);

export class VoucherValidationError extends FundCommandError {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(400, "VALIDATION_FAILED", "Check the highlighted fields.");
  }
}

function positiveCents(value: string) {
  const parts = /^\+?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!parts) return null;
  const [, whole, fraction = "", exponent = "0"] = parts;
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return null;
  const significant = digits.replace(/0+$/, "");
  const zeros = Number(exponent) + 2 - fraction.length + digits.length - significant.length;
  if (!Number.isSafeInteger(zeros) || zeros < 0 || significant.length + zeros > 18) return null;
  return BigInt(significant + "0".repeat(zeros));
}

function halfUp(numerator: bigint, denominator: bigint) {
  const rounded = ((numerator < 0n ? -numerator : numerator) * 2n + denominator) / (denominator * 2n);
  return numerator < 0n ? -rounded : rounded;
}

function amounts(gross: bigint, vatRate: string, ewtRate: string) {
  const vat = BigInt(vatRate.replace(".", "")), ewt = BigInt(ewtRate.replace(".", ""));
  const percentage = 100_000_000n;
  // Spring rounds the VAT division at 16 decimal places before rounding to centavos.
  const precision = 100_000_000_000_000n;
  const inputVat = halfUp(halfUp(gross * vat * precision, percentage + vat), precision);
  const expenseBase = gross - inputVat;
  const withheld = halfUp(expenseBase * ewt, percentage);
  return [gross, expenseBase, inputVat, withheld, gross - withheld] as const;
}

function formatAmounts([gross, expenseBase, inputVat, ewt, netCash]: readonly bigint[]): VoucherAmounts {
  return { gross: countMoney(gross), expenseBase: countMoney(expenseBase), inputVat: countMoney(inputVat), ewt: countMoney(ewt), netCash: countMoney(netCash) };
}

async function readSelected<T extends z.ZodType>(collection: "chart_of_accounts" | "petty_cash_tax_rules", schema: T, fields: string, key: string, ids: (number | null)[], signal: AbortSignal) {
  const keys = [...new Set(ids.filter(id => id !== null))];
  const rows: z.output<T>[] = [];
  for (let offset = 0; offset < keys.length; offset += 50) {
    const batch = keys.slice(offset, offset + 50);
    rows.push(...await readPettyCashRows(collection, schema, { fields, limit: String(batch.length), filter: JSON.stringify({ [key]: { _in: batch } }) }, signal));
  }
  return rows;
}

async function claimedReceipts(payee: number, owner: number | null, receipts: string[], signal: AbortSignal) {
  const identifiers = [...new Set(receipts)].filter(receipt => receipt && receipt.length <= 128);
  const claimed = new Set<string>();
  // Receipt values can be long, so cap the URL size of each Directus query.
  for (let offset = 0; offset < identifiers.length; offset += 10) {
    const rows = await readAllPettyCashRows("petty_cash_receipt_claims", Claim, { fields: "normalized_receipt", sort: "id",
      filter: JSON.stringify({ payee_profile_id: eq(payee), normalized_receipt: { _in: identifiers.slice(offset, offset + 10) },
        released_at: { _null: true }, ...(owner === null ? {} : { voucher_id: { _neq: owner } }) }),
    }, signal);
    for (const row of rows) claimed.add(row.normalized_receipt);
  }
  return claimed;
}

export async function evaluateVoucher(data: unknown, signal: AbortSignal) {
  const parsed = Input.safeParse(data);
  if (!parsed.success) throw invalidRequest("Enter valid identifiers, decimal amounts and dates (YYYY-MM-DD).");
  const input = parsed.data, errors: Record<string, string> = {};
  if (input.voucherId !== null) {
    const Header = z.object({ fund_id: z.object({ id: directusId, status: z.string() }), state: z.string(),
      accrued: z.union([z.boolean(), z.literal(0), z.literal(1)]),
    });
    const [owner] = await readPettyCashRows("petty_cash_vouchers", Header, { fields: "fund_id.id,fund_id.status,state,accrued", limit: "1",
      filter: JSON.stringify({ id: eq(input.voucherId) }) }, signal);
    if (!owner) throw missing("Voucher draft not found.");
    if (owner.fund_id.status !== "ACTIVE") throw conflict("An Active fund is required to prepare a voucher.");
    if (!(owner.state === "DRAFT" || ["FOR_APPROVAL", "UNREPLENISHED"].includes(owner.state) && !owner.accrued))
      throw conflict("Only an unpaid draft can be changed.");
    if (owner.fund_id.id !== input.fundId) throw conflict("A saved draft cannot be moved to another fund.");
  }
  const particulars = trim(input.particulars);
  if (input.fundId === null) errors.fundId = "Select an Active fund.";
  if (input.payeeProfileId === null) errors.payeeProfileId = "Select a configured payee.";
  if (!input.date) errors.date = "Enter a valid voucher date.";
  if (!particulars.trim() || particulars.length > 1000) errors.particulars = "Enter particulars of up to 1,000 characters.";
  const lineInputs = input.lines?.filter(line => line !== null);
  if (!lineInputs?.length || lineInputs.length !== input.lines?.length) errors.lines = "Add at least one complete receipt line.";
  if (input.fundId === null || input.payeeProfileId === null || !input.date || !lineInputs || Object.keys(errors).length)
    throw new VoucherValidationError(errors);

  const { fundId, payeeProfileId, date } = input;
  const [[fund], [payee]] = await Promise.all([
    readPettyCashRows("petty_cash_funds", Fund, { fields: Object.keys(Fund.shape).join(","), limit: "1", filter: JSON.stringify({ id: eq(fundId) }) }, signal),
    readPettyCashRows("petty_cash_payee_profiles", VoucherPayee, { fields: voucherPayeeFields, limit: "1", filter: JSON.stringify({ id: eq(payeeProfileId) }) }, signal),
  ]);
  if (!fund) throw missing("Fund not found.");
  if (fund.status !== "ACTIVE") throw conflict("An Active fund is required to prepare a voucher.");
  if (!fund.approved_at) throw new Error("The active fund has no approval date.");
  if (date > reportNow().slice(0, 10) || date < fund.approved_at.slice(0, 10))
    errors.date = "The voucher date must be on or after activation and no later than today in Manila.";
  if (!payee) throw new VoucherValidationError({ payeeProfileId: "Select a configured payee." });
  if (!payee.is_active) errors.payeeProfileId = "Select an active payee.";
  if (prohibited.test(particulars + " " + payee.payee_name))
    errors.particulars = "Cash advances, IOUs, loans, salaries/payroll and personal cheque encashment are not permitted. Use payroll or accounts payable.";

  const tin = completeVoucherTin(payee.tin);
  const taxRoles = [...new Set(lineInputs.flatMap(line => [
    ...(line.vatIncluded ? ["INPUT_VAT"] : []), ...(line.ewtRuleId !== null ? ["EWT_PAYABLE"] : []),
  ]))];
  const [mappings, rules, claims] = await Promise.all([
    taxRoles.length ? readAllPettyCashRows("petty_cash_account_mappings", Mapping, { fields: "role,coa_id", sort: "id",
      filter: JSON.stringify({ settings_id: eq(1), is_current: eq(1), role: { _in: taxRoles } }),
    }, signal) : [],
    readSelected("petty_cash_tax_rules", TaxRule, Object.keys(TaxRule.shape).join(","), "id", lineInputs.flatMap(line => [line.vatIncluded ? line.vatRuleId : null, line.ewtRuleId]), signal),
    claimedReceipts(payeeProfileId, input.voucherId, lineInputs.map(line => normalizeReceipt(line.receiptNo)), signal),
  ]);
  const accounts = await readSelected("chart_of_accounts", ReplenishmentLedgerAccount, replenishmentLedgerFields, "coa_id",
    [...lineInputs.map(line => line.expenseCoaId), ...mappings.map(mapping => mapping.coa_id)], signal);
  const ledger = new Map(accounts.map(row => [row.coa_id, row]));
  const tax = new Map(rules.map(row => [row.id, row]));
  const seenReceipts = new Set<string>(), seenKeys = new Set<string>();
  const sources: ReturnType<typeof replenishmentAccountChoice>[] = [];
  const totals = [0n, 0n, 0n, 0n, 0n];
  function rule(id: number | null, kind: "VAT" | "EWT", document: string, field: string) {
    if (id === null) {
      errors[field] = "Select a verified VAT rule.";
      return null;
    }
    const row = tax.get(id);
    if (!row) {
      errors[field] = "Select an existing verified tax rule.";
      return null;
    }
    if (row.state !== "VERIFIED" || row.rule_kind !== kind || date < row.effective_from || row.effective_to && date > row.effective_to
      || !["BOTH", payee.payee_kind].includes(row.payee_kind) || row.document_types.length && !row.document_types.includes(document) || !tin)
      errors[field] = "The tax rule is unverified, out of date, or unsuitable for this payee/document. Complete the payee tax identity when required.";
    return { id, code: row.code, version: row.version, rate: row.rate, sourceReference: row.source_reference ?? "" };
  }
  const lines = lineInputs.map((line, index) => {
    const field = "lines." + index + ".", receipt = normalizeReceipt(line.receiptNo), { key, documentType, vatRuleId, ewtRuleId, expenseCoaId } = line;
    if (!uuid.test(key) || seenKeys.has(key)) errors[field + "key"] = "Each receipt line needs a distinct identifier.";
    else seenKeys.add(key);
    if (!Object.hasOwn(VOUCHER_DOCUMENTS, documentType)) errors[field + "documentType"] = "Select a supported document type.";
    if (!receipt || receipt.length > 128 || seenReceipts.has(receipt)) errors[field + "receiptNo"] = "Enter a distinct receipt number of up to 128 characters.";
    else if (claims.has(receipt)) errors[field + "receiptNo"] = "This payee's receipt is already reserved by another voucher, possibly in another fund.";
    if (receipt && receipt.length <= 128) seenReceipts.add(receipt);
    const expense = expenseCoaId === null ? undefined : ledger.get(expenseCoaId);
    const account = expense ? replenishmentAccountChoice(expense, "EXPENSE") : null;
    if (!account?.eligible) errors[field + "expenseCoaId"] = "Select a suitable Pending or Approved expense account.";
    const gross = positiveCents(line.gross);
    if (gross === null) errors[field + "gross"] = "Enter a positive amount with at most two decimal places within the supported range.";
    const vatIncluded = line.vatIncluded === true;
    if (line.vatIncluded == null) errors[field + "vatIncluded"] = "Specify whether Input VAT is included.";
    if (vatIncluded && (!payee.vat_registered || !tin || documentType !== "INVOICE"))
      errors[field + "vatIncluded"] = "Input VAT requires an invoice from a VAT-registered payee with a complete TIN.";
    if (!vatIncluded && vatRuleId !== null) errors[field + "vatRuleId"] = "Clear the VAT rule or explicitly select VAT inclusion.";
    const vr = vatIncluded ? rule(vatRuleId, "VAT", documentType, field + "vatRuleId") : null;
    const er = ewtRuleId !== null ? rule(ewtRuleId, "EWT", documentType, field + "ewtRuleId") : null;
    for (const role of [...(vatIncluded ? ["INPUT_VAT"] : []), ...(ewtRuleId !== null ? ["EWT_PAYABLE"] : [])]) {
      const matches = mappings.filter(mapping => mapping.role === role);
      const source = matches.length === 1 ? ledger.get(matches[0].coa_id) : undefined;
      const choice = source ? replenishmentAccountChoice(source, role) : null;
      if (!choice?.eligible) errors[field + "taxAccounts"] = "Configure a suitable " + role.replaceAll("_", " ").toLowerCase() + " account before claiming this tax.";
      else sources.push(choice);
    }
    const values = amounts(gross ?? 0n, vr?.rate ?? "0.000000", er?.rate ?? "0.000000");
    values.forEach((amount, position) => { totals[position] += amount; });
    const result = formatAmounts(values);
    return { id: null, key, documentType, receiptNo: trim(line.receiptNo), expenseCoaId, account, gross: result.gross,
      vatIncluded, vatRuleId, ewtRuleId, taxSnapshot: { vat: vr ?? {}, ewt: er ?? {} }, amounts: result };
  });
  if (totals[0] > countCents(fund.per_voucher_limit)) errors.voucherGross = "Voucher gross exceeds the per-voucher hard limit. Do not split it; process it outside petty cash.";
  if (totals[0] > maxCents) errors.voucherGross = "The voucher total exceeds the supported monetary range.";
  if (Object.keys(errors).length) throw new VoucherValidationError(errors);
  const preview = { token: "", fundId, payeeProfileId, payee: voucherPayeeChoice(payee), date, particulars, lines, totals: formatAmounts(totals) };
  const token = replenishmentPreviewToken({ data: preview, fundVersion: fund.version, limit: replenishmentTokenDecimal(fund.per_voucher_limit),
    payeeVersion: payee.version, taxAccounts: sources });
  const defaultAccount = payee.default_expense_coa_id;
  return { preview: { ...preview, token }, sources: {
    fundVersion: fund.version, limit: fund.per_voucher_limit, payeeVersion: payee.version, mappings,
    accounts: [...accounts, ...(defaultAccount && !ledger.has(defaultAccount.coa_id) ? [defaultAccount] : [])]
      .map(row => replenishmentAccountChoice(row, "EXPENSE")),
    rules: rules.map(row => ({ id: row.id, version: row.version, rate: row.rate })),
    receipts: lines.map(line => normalizeReceipt(line.receiptNo)),
  } };
}

export async function previewVoucher(data: unknown, signal: AbortSignal) {
  return (await evaluateVoucher(data, signal)).preview;
}
