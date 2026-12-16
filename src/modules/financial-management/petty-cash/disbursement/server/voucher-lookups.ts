import "server-only";

import { z } from "zod";
import type { Choice, Page } from "../onboarding-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { ReplenishmentLedgerAccount, replenishmentAccountChoice, replenishmentLedgerFields } from "./replenishment-preview";
import { reportNow } from "./report-filters";

const Count = z.object({ count: z.coerce.number().int().nonnegative() });
const Payee = z.object({
  id: directusId, payee_name: z.string(), payee_kind: z.string(), version: z.coerce.number().int(),
  tin: z.string().nullable(), tax_address: z.string().nullable(), postal_code: z.string().nullable(),
  vat_registered: z.union([z.boolean(), z.literal(0), z.literal(1)]).transform(Boolean),
});
export const VoucherPayee = Payee.extend({
  is_active: z.union([z.boolean(), z.literal(0), z.literal(1)]).transform(Boolean),
  default_expense_coa_id: ReplenishmentLedgerAccount.nullable(),
});
export const voucherPayeeFields = Object.keys(Payee.shape).join(",") + ",is_active,"
  + replenishmentLedgerFields.split(",").map(name => "default_expense_coa_id." + name).join(",");
export function voucherPayeeChoice(row: z.output<typeof VoucherPayee>): Choice {
  return { id: row.id, code: "PC-" + row.id, name: row.payee_name, status: row.is_active ? "ACTIVE" : "INACTIVE",
    classification: row.payee_kind, eligible: row.is_active, reason: null,
    details: { profileId: row.id, version: row.version, tin: row.tin ?? "", address: row.tax_address ?? "", postalCode: row.postal_code ?? "",
      vatRegistered: row.vat_registered, defaultExpenseAccount: row.default_expense_coa_id ? replenishmentAccountChoice(row.default_expense_coa_id, "EXPENSE") : {} },
  };
}
export const VoucherTaxRule = z.object({
  id: directusId, code: z.string(), rate: z.coerce.number().transform(rate => rate.toFixed(6)),
  version: z.coerce.number().int(), document_types: z.array(z.string()),
});
export function completeVoucherTin(tin: string | null) {
  return /^\d{9,12}$/.test((tin ?? "").replace(/[\s-]/g, ""));
}
const literal = (search: string) => search.replace(/[\\%_]/g, "\\$&");
const invalid = (message: string) => new FundCommandError(400, "INVALID_REQUEST", message);

export async function voucherLookup(kind: string, query: URLSearchParams, signal: AbortSignal): Promise<Page<Choice>> {
  const parsed = z.object({ fundId: directusId, page: directusId, pageSize: directusId,
    profileId: directusId.nullable(), date: z.iso.date().nullable(), search: z.string().max(200),
  }).safeParse({ fundId: query.get("fundId"), page: query.get("page") ?? "1", pageSize: query.get("pageSize") ?? "25",
    profileId: query.get("profileId"), date: query.get("date"), search: query.get("search") ?? "",
  });
  if (!parsed.success || parsed.data.page > 2_147_483_647 || parsed.data.pageSize > 50) throw invalid("Invalid voucher search or page.");
  const { fundId, page, pageSize, profileId, search, date } = parsed.data;
  const [fund] = await readPettyCashRows("petty_cash_funds", z.object({ status: z.string() }), {
    fields: "status", filter: JSON.stringify({ id: { _eq: fundId } }), limit: "1",
  }, signal);
  if (!fund) throw new FundCommandError(404, "NOT_FOUND", "Fund not found.");
  if (fund.status !== "ACTIVE") throw new FundCommandError(409, "CONFLICT", "An Active fund is required to prepare a voucher.");

  const term = literal(search.trim()), start = (page - 1) * pageSize;
  const paging = { offset: String(start), limit: String(pageSize) };
  if (kind === "payees") {
    const filter = JSON.stringify({ is_active: { _eq: true },
      ...(term ? { _or: [{ payee_name: { _icontains: term } }, { tin: { _icontains: literal(search.replace(/[\s-]/g, "")) } }] } : {}),
    });
    const [rows, [count]] = await Promise.all([
      readPettyCashRows("petty_cash_payee_profiles", VoucherPayee, { ...paging, fields: voucherPayeeFields, filter, sort: "payee_name,id" }, signal),
      readPettyCashRows("petty_cash_payee_profiles", Count, { "aggregate[count]": "*", filter }, signal),
    ]);
    return { page, pageSize, total: count.count, items: rows.map(voucherPayeeChoice) };
  }
  if (kind === "accounts") {
    const filter = JSON.stringify({ status: { _in: ["Pending", "Approved"] },
      bsis_code: { bsis_code: { _eq: "IS" } },
      account_type: { account_name: { _in: ["COST OF SALES", "COST OF SERVICE", "GENERAL AND ADMINISTRATIVE EXPENSES", "FINANCE COST"] } },
      _and: [{ _or: [{ gl_code: { _null: true } }, { gl_code: { _nstarts_with: "DMY-" } }] },
        { _or: [{ gl_code: { _null: true } }, { gl_code: { _nstarts_with: "QA-" } }] },
        { _or: [{ gl_code: { _null: true } }, { gl_code: { _nin: ["RTEST", "TEST"] } }] },
        { account_title: { _ncontains: "dummy" } }, { account_title: { _ncontains: "test" } }],
      ...(term ? { _or: [{ gl_code: { _icontains: term } }, { account_title: { _icontains: term } }] } : {}),
    });
    const [rows, [count]] = await Promise.all([
      readPettyCashRows("chart_of_accounts", ReplenishmentLedgerAccount, { ...paging, fields: replenishmentLedgerFields, filter, sort: "account_title,coa_id" }, signal),
      readPettyCashRows("chart_of_accounts", Count, { "aggregate[count]": "*", filter }, signal),
    ]);
    return { page, pageSize, total: count.count, items: rows.map(row => replenishmentAccountChoice(row, "EXPENSE")) };
  }
  const ruleKind = query.get("kind") ?? "EWT", document = query.get("documentType") ?? "INVOICE";
  if (!["VAT", "EWT"].includes(ruleKind)) throw invalid("Unknown voucher lookup.");
  const empty = { page, pageSize, total: 0, items: [] };
  if (profileId === null) return empty;
  const [payee] = await readPettyCashRows("petty_cash_payee_profiles", Payee, {
    fields: Object.keys(Payee.shape).join(","), filter: JSON.stringify({ id: { _eq: profileId } }), limit: "1",
  }, signal);
  if (!payee) throw invalid("Select a configured payee.");
  if (!completeVoucherTin(payee.tin) || ruleKind === "VAT" && (!payee.vat_registered || document !== "INVOICE")) return empty;
  const on = date ?? reportNow().slice(0, 10);
  const rows = await readAllPettyCashRows("petty_cash_tax_rules", VoucherTaxRule, {
    fields: "id,code,rate,version,document_types", sort: "code,id",
    filter: JSON.stringify({ state: { _eq: "VERIFIED" }, rule_kind: { _eq: ruleKind }, payee_kind: { _in: [payee.payee_kind, "BOTH"] },
      effective_from: { _lte: on }, _or: [{ effective_to: { _null: true } }, { effective_to: { _gte: on } }],
      ...(term ? { code: { _icontains: term } } : {}) }),
  }, signal);
  const matching = rows.filter(row => !row.document_types.length || row.document_types.includes(document));
  return { page, pageSize, total: matching.length, items: matching.slice(start, start + pageSize).map(row => ({
    id: row.id, code: row.code, name: row.rate + "%", status: "VERIFIED", classification: ruleKind, eligible: true, reason: null,
    details: { rate: row.rate, version: row.version },
  })) };
}
