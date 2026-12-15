import "server-only";

import { z } from "zod";
import { directusId, readPettyCashRows } from "../../server/directus";

const Fund = z.object({ doc_no: z.string(), name: z.string(), company_id: directusId.nullable() });
export const reportVoucherStates = ["FOR_APPROVAL", "UNREPLENISHED", "SUBMITTED", "REPLENISHED", "REJECTED", "VOID"];
export const ReportAccount = z.object({ gl_code: z.string().nullable(), account_title: z.string().nullable() });

export const reportNow = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, -1);

export class ReportFilterError extends Error {}

export function pettyCashDateRange(from: string | null, to: string | null) {
  for (const raw of [from, to]) {
    if (!raw) continue;
    const date = new Date(raw + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(date.getTime())
      || date.toISOString().slice(0, 10) !== raw || raw < "1000-01-01" || raw > "9998-12-31") {
      throw new ReportFilterError("Use a valid From/To date range.");
    }
  }
  if (from && to && from > to) throw new ReportFilterError("Start date cannot be after end date.");
  return { ...(from ? { _gte: from + "T00:00:00" } : {}),
    ...(to ? { _lt: new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10) + "T00:00:00" } : {}) };
}

export async function reportScope(query: URLSearchParams, full: boolean, signal: AbortSignal) {
  function positive(key: string) {
    const raw = query.get(key);
    if (!raw) return null;
    const parsed = directusId.safeParse(raw);
    if (!parsed.success) throw new ReportFilterError("Use valid report identifiers and pagination.");
    return parsed.data;
  }
  const page = full ? 1 : positive("page") ?? 1;
  const size = full ? 50 : positive("pageSize") ?? 25;
  const from = query.get("from"), to = query.get("to");
  const dateFilter = pettyCashDateRange(from, to);
  if (page > 42_949_672 || size > 50) throw new ReportFilterError("Use a valid report page and a page size of 1 to 50.");
  const fundId = positive("fundId");
  let companyId = positive("companyId");
  let fundLabel: string | null = null;
  if (fundId !== null) {
    const [fund] = await readPettyCashRows("petty_cash_funds", Fund, {
      fields: "doc_no,name,company_id", filter: JSON.stringify({ id: { _eq: fundId }, status: { _neq: "DELETED" } }), limit: "1",
    }, signal);
    if (!fund) throw new ReportFilterError("The selected fund is unavailable.");
    if (companyId !== null && companyId !== fund.company_id) throw new ReportFilterError("The selected fund belongs to a different company or is unassigned.");
    companyId = fund.company_id;
    fundLabel = fund.doc_no + " - " + fund.name;
  }
  const labels: Record<string, string> = {};
  if (companyId !== null) {
    const [company] = await readPettyCashRows("company_list", z.object({ company_name: z.string() }), {
      fields: "company_name", filter: JSON.stringify({ company_id: { _eq: companyId } }), limit: "1",
    }, signal);
    if (!company) throw new ReportFilterError("The selected company is unavailable.");
    labels.Company = company.company_name;
  }
  if (from) labels.From = from;
  if (to) labels.To = to;
  return { page, size, fundId, companyId, fundLabel, labels, dateFilter, hasDates: Boolean(from || to) };
}

export async function reportVoucherFilters(query: URLSearchParams, signal: AbortSignal) {
  const status = (query.get("status") ?? "").trim();
  if (status && !reportVoucherStates.includes(status)) throw new ReportFilterError("Select a valid voucher status.");
  const quarter = query.get("quarter");
  if (quarter?.trim() && (!/^[1-9]\d{3}-Q[1-4]$/.test(quarter) || quarter.slice(0, 4) > "9998"))
    throw new ReportFilterError("Select a valid reporting quarter.");
  function identifier(name: string) {
    const value = query.get(name);
    if (!value) return null;
    const result = directusId.safeParse(value);
    if (!result.success) throw new ReportFilterError("Use valid fund, account and payee identifiers.");
    return result.data;
  }
  const accountId = identifier("accountId"), payeeId = identifier("payeeId");
  const [accounts, payees] = await Promise.all([
    accountId ? readPettyCashRows("chart_of_accounts", ReportAccount, {
      fields: "gl_code,account_title", filter: JSON.stringify({ coa_id: { _eq: accountId } }), limit: "1",
    }, signal) : [],
    payeeId ? readPettyCashRows("petty_cash_payee_profiles", z.object({ payee_name: z.string() }), {
      fields: "payee_name", filter: JSON.stringify({ id: { _eq: payeeId } }), limit: "1",
    }, signal) : [],
  ]);
  if (accountId && !accounts.length) throw new ReportFilterError("The selected account is unavailable.");
  if (payeeId && !payees.length) throw new ReportFilterError("The selected payee is unavailable.");
  return { accountId, payeeId, status, account: accounts[0], payee: payees[0] };
}
