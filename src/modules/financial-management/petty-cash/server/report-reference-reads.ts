import "server-only";

import { z } from "zod";
import type { Choice, Page } from "../onboarding-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "./directus";
import { ReportFilterError } from "./report-filters";

const Fund = z.object({ id: directusId, doc_no: z.string(), name: z.string(), company_id: directusId.nullable(), status: z.string() });
const Account = z.object({ coa_id: directusId, gl_code: z.string().nullable(), account_title: z.string().nullable() });
const Count = z.object({ count: z.coerce.number().int().nonnegative() });

export async function pettyCashReportLookup(kind: "funds" | "accounts", query: URLSearchParams, signal: AbortSignal): Promise<Page<Choice>> {
  const rawSearch = query.get("search") ?? "";
  const paging = z.object({ page: directusId, pageSize: directusId }).safeParse({ page: query.get("page") || "1", pageSize: query.get("pageSize") || "25" });
  if (!paging.success || paging.data.page > 2_147_483_647 || paging.data.pageSize > 50 || rawSearch.length > 200)
    throw new ReportFilterError("Invalid lookup page.");
  const { page, pageSize } = paging.data;
  const term = rawSearch.trim().replace(/[\\%_]/g, "\\$&");
  const args = { offset: String((page - 1) * pageSize), limit: String(pageSize) };
  const base = { classification: "", status: "HISTORICAL", eligible: true, reason: null };
  if (kind === "funds") {
    const filter = JSON.stringify({ status: { _nin: ["DRAFT", "DELETED"] },
      ...(term ? { _or: [{ doc_no: { _icontains: term } }, { name: { _icontains: term } }] } : {}),
    });
    const [rows, [summary]] = await Promise.all([
      readPettyCashRows("petty_cash_funds", Fund, { ...args, filter, fields: "id,doc_no,name,company_id,status", sort: "name,id" }, signal),
      readPettyCashRows("petty_cash_funds", Count, { filter, "aggregate[count]": "*" }, signal),
    ]);
    return { items: rows.map(row => ({ ...base, id: row.id, code: row.doc_no, name: row.name,
      details: row.company_id === null ? { status: row.status } : { status: row.status, companyId: row.company_id } })),
      page, pageSize, total: summary.count };
  }
  const filter = JSON.stringify(term ? { _or: [{ gl_code: { _icontains: term } }, { account_title: { _icontains: term } }] } : {});
  const [rows, [summary]] = await Promise.all([
    readPettyCashRows("chart_of_accounts", Account, { ...args, filter, fields: "coa_id,gl_code,account_title", sort: "account_title,coa_id" }, signal),
    readPettyCashRows("chart_of_accounts", Count, { filter, "aggregate[count]": "*" }, signal),
  ]);
  return { items: rows.map(row => ({ ...base, id: row.coa_id, code: row.gl_code ?? "", name: row.account_title ?? "", details: {} })),
    page, pageSize, total: summary.count };
}

function quarter(date: string) {
  return date.slice(0, 4) + "-Q" + Math.ceil(Number(date.slice(5, 7)) / 3);
}

export async function pettyCashReportMetadata(canManageCompanies: boolean, signal: AbortSignal) {
  const rows = await readAllPettyCashRows("petty_cash_vouchers", z.object({ current_revision_id: z.object({
    voucher_date: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])-\d\d/),
  }) }), {
    fields: "current_revision_id.voucher_date", sort: "id",
    filter: JSON.stringify({ state: { _in: ["UNREPLENISHED", "SUBMITTED", "REPLENISHED"] }, current_revision_id: { ewt: { _gt: 0 } } }),
  }, signal);
  const quarters = [...new Set(rows.map(row => quarter(row.current_revision_id.voucher_date)))].sort().reverse();
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString();
  return { quarters, quarter: quarters[0] ?? quarter(today), canManageCompanies };
}

export async function pettyCashCompanySignatory(companyId: string, signal: AbortSignal) {
  const [record] = await readPettyCashRows("petty_cash_company_signatories", z.object({
    user_id: directusId, title: z.string(), tin: z.string(),
  }), { fields: "user_id,title,tin", filter: JSON.stringify({ company_id: { _eq: companyId } }), limit: "1" }, signal);
  if (!record) return {};
  const [person] = await readPettyCashRows("user", z.object({
    user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable(),
  }), {
    fields: "user_fname,user_mname,user_lname", filter: JSON.stringify({ user_id: { _eq: record.user_id } }), limit: "1",
  }, signal);
  const name = [person?.user_fname, person?.user_mname, person?.user_lname].filter(Boolean).join(" ").trim();
  return { userId: record.user_id, name, title: record.title, tin: record.tin };
}
