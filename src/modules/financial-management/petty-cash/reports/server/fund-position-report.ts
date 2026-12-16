import "server-only";

import { z } from "zod";
import type { FundPosition } from "../master-types";
import type { ReportPosition, ReportRow, ReportTable } from "../report-types";
import { countCents, countMoney } from "./cash-count-command";
import { cashCountDetails } from "./cash-count-history";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { reportNow, reportScope, reportVoucherFilters } from "./report-filters";

const Money = z.union([z.string(), z.number().transform(String)]).transform(countCents);
const Key = z.object({ id: directusId });
const Person = z.object({ user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const FundAccount = z.looseObject({ id: directusId.nullish(), code: z.string().optional(), name: z.string().optional() });
const Fund = Key.extend({
  doc_no: z.string(), name: z.string().nullable().transform(value => value ?? ""), status: z.string(),
  imprest_amount: Money.nullable(), expected_cash: Money,
  per_voucher_limit: Money.nullable(), approval_threshold: Money.nullable(), account_snapshot: FundAccount.nullable(),
  custodian_id: Person.nullable(),
  department_id: z.object({ department_name: z.string().nullable() }).nullable(),
});
const RegisterFund = Fund.extend({
  version: z.coerce.number().int().nonnegative(),
  custodian_id: Person.extend({ user_id: directusId }).nullable(),
  department_id: Fund.shape.department_id.unwrap().extend({ department_id: directusId }).nullable(),
  requested_by: Person.nullable(), approved_by: Person.nullable(),
});
const fundFields = "id,doc_no,name,status,imprest_amount,expected_cash,per_voucher_limit,approval_threshold,account_snapshot,"
  + "custodian_id.user_fname,custodian_id.user_mname,custodian_id.user_lname,department_id.department_name";
const registerFields = fundFields + ",version,custodian_id.user_id,department_id.department_id,"
  + ["requested_by", "approved_by"].flatMap(field => Object.keys(Person.shape).map(key => field + "." + key)).join(",");
const Open = z.object({ fund_id: directusId, sum: z.object({ paid_net_cash: Money.nullable() }) });
const Accrual = z.object({ fund_id: directusId, sum: z.object({ amount: Money.nullable() }) });
const Count = Key.extend({ fund_id: directusId, variance: Money, recorded_at: z.string() });
const Link = z.object({ event_id: z.object({ context_fund_id: directusId }), journal_id: z.object({ id: directusId }) });
const Line = z.object({ aje_id: directusId, coa_id: directusId, debit: Money, credit: Money });
const GroupCount = z.object({ fund_id: directusId, count: z.coerce.number().int().nonnegative() });
const SummaryCount = z.object({ count: z.coerce.number().int().nonnegative() });
const Settings = z.object({ usage_warning: Money.nullable(), usage_critical: Money.nullable(), stale_days: z.number().int().nullable() });
const column = (key: string, label: string, kind: "text" | "money" | "status" = "text") => ({ key, label, kind });
const money = (key: string, label: string) => column(key, label, "money");
const compare = new Intl.Collator("en", { sensitivity: "base" }).compare;
const textName = (person: z.output<typeof Fund>["custodian_id"]) => person
  ? [person.user_fname, person.user_mname, person.user_lname].filter(value => value != null).join(" ").trim() : "";
const group = (ids: number[]) => ({ _in: ids });
const eq = (id: number) => ({ _eq: id });

async function fundPositions(status: object, fundId: number | null, companyId: number | null, date: string, signal: AbortSignal) {
  const funds = await readAllPettyCashRows("petty_cash_funds", Fund, {
    fields: fundFields,
    filter: JSON.stringify({ status, ...(fundId !== null ? { id: eq(fundId) } : {}), ...(companyId !== null ? { company_id: eq(companyId) } : {}) }),
    sort: "id",
  }, signal);
  return materializeFundPositions(funds, date, signal);
}

async function materializeFundPositions<T extends z.output<typeof Fund>>(funds: T[], date: string, signal: AbortSignal) {
  const positions = [];
  for (let offset = 0; offset < funds.length; offset += 50) {
    const batch = funds.slice(offset, offset + 50), fund_id = group(batch.map(row => row.id));
    const coaIds = [...new Set(batch.flatMap(row => row.account_snapshot?.id ?? []))];
    const [open, accruals, counts, links] = await Promise.all([
      readPettyCashRows("petty_cash_vouchers", Open, { groupBy: "fund_id", "aggregate[sum]": "paid_net_cash", limit: "50",
        filter: JSON.stringify({ fund_id, state: { _in: ["UNREPLENISHED", "SUBMITTED"] } }) }, signal),
      readPettyCashRows("petty_cash_accruals", Accrual, { groupBy: "fund_id", "aggregate[sum]": "amount", limit: "50",
        filter: JSON.stringify({ fund_id, period_end: { _lte: date }, reversal_date: { _gt: date } }) }, signal),
      readAllPettyCashRows("petty_cash_counts", Count, { fields: "id,fund_id,variance,recorded_at", sort: "-recorded_at,-id",
        filter: JSON.stringify({ fund_id }) }, signal),
      coaIds.length ? readAllPettyCashRows("petty_cash_journal_links", Link, {
        fields: "event_id.context_fund_id,journal_id.id", sort: "id",
        filter: JSON.stringify({ event_id: { context_fund_id: fund_id },
          journal_id: { status: { _eq: "Posted" }, transaction_date: { _lte: date } } }),
      }, signal) : [],
    ]);
    const openByFund = new Map(open.map(row => [row.fund_id, row.sum.paid_net_cash ?? 0n]));
    const accrualByFund = new Map(accruals.map(row => [row.fund_id, row.sum.amount ?? 0n]));
    const latest = new Map<number, z.output<typeof Count>>();
    for (const row of counts) if (!latest.has(row.fund_id)) latest.set(row.fund_id, row);
    const ids = [...latest.values()].filter(row => row.variance !== 0n).map(row => row.id);
    const resolutions = ids.length ? await readPettyCashRows("petty_cash_count_resolutions", z.object({ count_id: directusId }), {
      fields: "count_id", limit: "50", filter: JSON.stringify({ count_id: group(ids) }),
    }, signal) : [];
    const resolved = new Set(resolutions.map(row => row.count_id));
    const linkedFund = new Map(links.map(row => [row.journal_id.id, row.event_id.context_fund_id]));
    const journalIds = [...linkedFund.keys()], accounts = new Map(batch.map(row => [row.id, row.account_snapshot?.id]));
    const ledger = new Map<number, bigint>();
    for (let start = 0; start < journalIds.length; start += 50) {
      const lines = await readAllPettyCashRows("adjusting_entry_details", Line, {
        fields: "aje_id,coa_id,debit,credit", sort: "id",
        filter: JSON.stringify({ aje_id: group(journalIds.slice(start, start + 50)), coa_id: group(coaIds) }),
      }, signal);
      for (const line of lines) {
        const fund = linkedFund.get(line.aje_id);
        if (fund !== undefined && accounts.get(fund) === line.coa_id)
          ledger.set(fund, (ledger.get(fund) ?? 0n) + line.debit - line.credit);
      }
    }
    for (const row of batch) {
      const last = latest.get(row.id), openVouchers = openByFund.get(row.id) ?? 0n;
      const outstanding = accrualByFund.get(row.id) ?? 0n, glBalance = ledger.get(row.id) ?? 0n;
      const lastCount = last ? { id: last.id, date: last.recorded_at.slice(0, 10), variance: last.variance, resolved: resolved.has(last.id) } : null;
      const glDifference = glBalance + outstanding - (row.status === "CLOSED" ? 0n : row.imprest_amount ?? 0n);
      positions.push({ row, openVouchers, outstanding, glBalance, glDifference, lastCount });
    }
  }
  return positions;
}

function registerUsage(open: bigint, imprest: bigint) {
  const numerator = open * 10000n;
  return imprest > 0n ? (numerator < 0n ? -((-numerator + imprest / 2n) / imprest) : (numerator + imprest / 2n) / imprest) : 0n;
}

export async function pettyCashMasterRegister(query: URLSearchParams, full: boolean, signal: AbortSignal) {
  const status = query.get("status") || "ALL", search = query.get("search") ?? "";
  if (!["ALL", "PENDING", "ACTIVE", "REJECTED", "CLOSED"].includes(status) || search.length > 200)
    throw new FundCommandError(400, "INVALID_REQUEST", "Invalid fund filter.");
  const page = Number(query.get("page") || "1"), pageSize = Number(query.get("pageSize") || "25");
  if (!full && (!Number.isInteger(page) || page < 1 || page > 2147483647 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50))
    throw new FundCommandError(400, "INVALID_REQUEST", "Invalid register page.");
  const term = search.trim().replace(/[\\%_]/g, "\\$&");
  const filter = JSON.stringify({ status: status === "ALL" ? { _nin: ["DRAFT", "DELETED"] } : { _eq: status },
    ...(term ? { _or: [{ doc_no: { _icontains: term } }, { name: { _icontains: term } }] } : {}) });
  const args = { fields: registerFields, filter, sort: "-id" };
  const [funds, counts] = await Promise.all([
    full ? readAllPettyCashRows("petty_cash_funds", RegisterFund, args, signal)
      : readPettyCashRows("petty_cash_funds", RegisterFund, { ...args, limit: String(pageSize), offset: String((page - 1) * pageSize) }, signal),
    full ? [] : readPettyCashRows("petty_cash_funds", SummaryCount, { "aggregate[count]": "*", filter }, signal),
  ]);
  const asOf = reportNow(), items = await registerPositions(funds, asOf, signal);
  return { items, total: full ? items.length : counts[0].count, page, pageSize, asOf, status, search };
}

export async function pettyCashMasterFundPosition(id: number, asOf: string, signal: AbortSignal) {
  const funds = await readPettyCashRows("petty_cash_funds", RegisterFund, {
    fields: registerFields, limit: "1", filter: JSON.stringify({ id: eq(id), status: { _neq: "DELETED" } }),
  }, signal);
  return (await registerPositions(funds, asOf, signal))[0] ?? null;
}

async function registerPositions(funds: z.output<typeof RegisterFund>[], asOf: string, signal: AbortSignal): Promise<FundPosition[]> {
  const positions = await materializeFundPositions(funds, asOf.slice(0, 10), signal);
  const countIds = positions.flatMap(position => position.lastCount?.id ?? []);
  const observations = await cashCountDetails(countIds, signal);
  const byId = new Map(observations.map(row => [row.id, row]));
  return positions.map(({ row, openVouchers, outstanding, glBalance, glDifference, lastCount }) => {
    const account = row.account_snapshot;
    return {
      fund: { id: row.id, docNo: row.doc_no, name: row.name, status: row.status, imprest: countMoney(row.imprest_amount ?? 0n),
        expectedCash: countMoney(row.expected_cash), perVoucherLimit: countMoney(row.per_voucher_limit ?? 0n), approvalThreshold: countMoney(row.approval_threshold ?? 0n),
        custodianId: row.custodian_id?.user_id ?? 0, custodian: textName(row.custodian_id), department: row.department_id?.department_name ?? "",
        departmentId: row.department_id?.department_id ?? null, version: row.version, requestedBy: textName(row.requested_by),
        approvedBy: textName(row.approved_by), account: account ? { ...account, ...(account.id == null ? { id: undefined } : { id: account.id }) } : {} },
      openVouchers: countMoney(openVouchers), usage: countMoney(registerUsage(openVouchers, row.imprest_amount ?? 0n)),
      glBalance: countMoney(glBalance), outstandingAccrual: countMoney(outstanding), glDifference: countMoney(glDifference),
      lastCount: lastCount ? byId.get(lastCount.id) ?? null : null,
    };
  });
}

const ordinaryColumns = [
  column("fund", "Fund"), column("custodian", "Custodian"), money("imprest", "Imprest"), money("cash", "Cash on hand"),
  money("openVouchers", "Open vouchers"), money("glBalance", "Fund GL balance"), money("outstanding", "Accrued, not reversed"),
  column("glCheck", "GL check"), column("lastCount", "Last count"), column("status", "Status", "status"),
];
const masterColumns = [
  column("fund", "Fund"), column("name", "Name"), column("department", "Department"), column("custodian", "Custodian"),
  money("imprest", "Imprest"), money("voucherLimit", "Per-voucher limit"), money("approvalAbove", "Approval above"), money("cash", "Cash on hand"),
  money("openVouchers", "Open vouchers"), money("glBalance", "GL balance"), column("lastCount", "Last count"), column("status", "Status", "status"),
];

export async function pettyCashFundPositionReport(kind: "funds" | "fund-master", query: URLSearchParams, full: boolean, signal: AbortSignal) {
  const scope = await reportScope(query, full, signal);
  await reportVoucherFilters(query, signal);
  const asOf = reportNow(), master = kind === "fund-master";
  const positions = await fundPositions(master ? { _nin: ["DRAFT", "DELETED"] } : { _in: ["ACTIVE", "CLOSED"] },
    scope.fundId, scope.companyId, asOf.slice(0, 10), signal);
  const columns = master ? masterColumns : ordinaryColumns;
  const moneyFields = new Set(columns.filter(col => col.kind === "money").map(col => col.key));
  const totals: Record<string, bigint> = Object.fromEntries([...moneyFields].map(key => [key, 0n]));
  const items: ReportRow[] = positions.map(({ row, openVouchers, outstanding, glBalance, glDifference, lastCount }) => {
    const values = { imprest: row.imprest_amount, voucherLimit: row.per_voucher_limit, approvalAbove: row.approval_threshold,
      cash: row.status === "ACTIVE" ? row.expected_cash : null, openVouchers, glBalance, outstanding };
    const amounts = Object.fromEntries(Object.entries(values).map(([key, value]) => {
      if (value === null) return [key, null];
      const formatted = countMoney(value);
      if (!moneyFields.has(key)) return [key, Number(formatted)];
      totals[key] += value;
      return [key, formatted];
    }));
    const last = lastCount ? (lastCount.variance === 0n ? "Balanced" : countMoney(lastCount.variance) + (lastCount.resolved ? " cleared" : " unresolved"))
      + " - " + lastCount.date : "Not counted";
    return { id: row.id, fund: row.doc_no + " - " + row.name, name: row.name, custodian: textName(row.custodian_id),
      department: row.department_id?.department_name ?? null, ...amounts, status: row.status, lastCount: last,
      glCheck: glDifference === 0n ? "Agrees" : "Differs by " + countMoney(glDifference) };
  });
  items.sort((a, b) => compare(String(a.fund), String(b.fund)) || Number(a.id) - Number(b.id));
  const offset = (scope.page - 1) * scope.size;
  const report: ReportTable = { kind, title: master ? "Master list" : "Fund check", columns,
    items: full ? items : items.slice(offset, offset + scope.size), total: items.length, page: scope.page, pageSize: full ? items.length : scope.size,
    totals: Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, countMoney(value)])), asOf,
    appliedFilters: { ...(scope.fundLabel ? { Fund: scope.fundLabel } : {}), ...(scope.labels.Company ? { Company: scope.labels.Company } : {}) },
    scope: "Current position as of today; fund filter only. Closed funds reconcile against zero.",
  };
  return { report, companyId: scope.companyId };
}

async function activeFundPosition(query: URLSearchParams, signal: AbortSignal) {
  const keys = new URLSearchParams();
  for (const key of ["companyId", "fundId"]) {
    const value = query.get(key);
    if (value !== null) keys.set(key, value);
  }
  const scope = await reportScope(keys, true, signal), asOf = reportNow(), date = asOf.slice(0, 10);
  const [[settings], positions, [pendingVouchers], [pendingReplenishments], [pendingChanges]] = await Promise.all([
    readPettyCashRows("petty_cash_settings", Settings, { fields: "usage_warning,usage_critical,stale_days", filter: JSON.stringify({ id: eq(1) }), limit: "1" }, signal),
    fundPositions({ _eq: "ACTIVE" }, scope.fundId, scope.companyId, date, signal),
    readPettyCashRows("petty_cash_vouchers", SummaryCount, { "aggregate[count]": "*", filter: JSON.stringify({ state: { _eq: "FOR_APPROVAL" } }) }, signal),
    readPettyCashRows("petty_cash_replenishments", SummaryCount, { "aggregate[count]": "*", filter: JSON.stringify({ state: { _eq: "PENDING" } }) }, signal),
    readPettyCashRows("petty_cash_fund_changes", SummaryCount, { "aggregate[count]": "*", filter: JSON.stringify({ state: { _eq: "PENDING" } }) }, signal),
  ]);
  const stale = new Map<number, number>(), today = Date.parse(date);
  const staleDays = settings ? settings.stale_days : 30;
  const cutoff = staleDays === null ? 0 : today - staleDays * 86_400_000;
  if (staleDays !== null && cutoff >= Date.parse("1000-01-01")) {
    for (let offset = 0; offset < positions.length; offset += 50) {
      const ids = positions.slice(offset, offset + 50).map(({ row }) => row.id), day = new Date(cutoff).toISOString().slice(0, 10);
      const counts = await readPettyCashRows("petty_cash_vouchers", GroupCount, { groupBy: "fund_id", "aggregate[count]": "*", limit: "50",
        filter: JSON.stringify({ fund_id: group(ids), state: { _eq: "UNREPLENISHED" }, current_revision_id: { voucher_date: { _lt: day } } }),
      }, signal);
      for (const count of counts) stale.set(count.fund_id, count.count);
    }
  }
  const alerts: string[] = [];
  const warning = settings ? settings.usage_warning : 6000n, critical = settings ? settings.usage_critical : 8500n;
  const usage = positions.map(({ row, openVouchers, glDifference, lastCount }) => {
    const fraction = registerUsage(openVouchers, row.imprest_amount ?? 0n);
    const value = countMoney(fraction);
    if (warning !== null && fraction >= warning)
      alerts.push(`${row.doc_no} is ${value}% used. Request replenishment.${critical !== null && fraction >= critical ? " Critical usage." : ""}`);
    const count = stale.get(row.id);
    if (count) alerts.push(`${row.doc_no} has ${count} unreplenished voucher(s) older than ${staleDays} days.`);
    if (lastCount && lastCount.variance !== 0n && !lastCount.resolved)
      alerts.push(`${row.doc_no}: last cash count variance ${countMoney(lastCount.variance)} has not been cleared through a linked posting.`);
    if (glDifference !== 0n) alerts.push(`${row.doc_no}: fund GL plus outstanding accruals differs from imprest by ${countMoney(glDifference)}.`);
    return { label: row.doc_no + " - " + row.name, value };
  });
  if (pendingVouchers.count) alerts.push(`${pendingVouchers.count} voucher(s) waiting for approval.`);
  if (pendingReplenishments.count) alerts.push(`${pendingReplenishments.count} replenishment request(s) waiting for approval.`);
  if (pendingChanges.count) alerts.push(`${pendingChanges.count} fund change request(s) waiting for approval.`);
  const position: ReportPosition = { usage, alerts, usageWarning: warning === null ? null : countMoney(warning),
    usageCritical: critical === null ? null : countMoney(critical), asOf };
  return { position, funds: positions };
}

export async function pettyCashCurrentPosition(query: URLSearchParams, signal: AbortSignal): Promise<ReportPosition> {
  return (await activeFundPosition(query, signal)).position;
}

export async function pettyCashMasterSummary(signal: AbortSignal) {
  const { position, funds } = await activeFundPosition(new URLSearchParams(), signal);
  let imprest = 0n, cash = 0n, openVouchers = 0n;
  for (const fund of funds) {
    imprest += fund.row.imprest_amount ?? 0n;
    cash += fund.row.expected_cash;
    openVouchers += fund.openVouchers;
  }
  return { activeFunds: funds.length, imprest: countMoney(imprest), cash: countMoney(cash), openVouchers: countMoney(openVouchers),
    alerts: position.alerts, usageWarning: position.usageWarning, usageCritical: position.usageCritical, asOf: position.asOf };
}
