import "server-only";

import { z } from "zod";
import type { ReportOverview, ReportRow, ReportTable } from "../report-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { ReportAccount as Account, ReportFilterError, reportNow, reportScope, reportVoucherFilters, reportVoucherStates } from "./report-filters";

const paidStates = ["UNREPLENISHED", "SUBMITTED", "REPLENISHED"];
const Money = z.union([z.string(), z.number().transform(String)]).transform(countCents);
const Revision = z.object({
  id: directusId, voucher_date: z.string(), search_payee: z.string().nullable(), payee_profile_id: directusId.nullable(),
  particulars: z.string().nullable(), gross: Money, net_cash: Money, input_vat: Money, ewt: Money,
});
const Voucher = z.object({ id: directusId, doc_no: z.string(), state: z.string(), paid_net_cash: Money.nullable(),
  fund_id: z.object({ doc_no: z.string() }), current_revision_id: Revision,
});
const ReceiptLine = z.object({ revision_id: directusId, receipt_no: z.string().nullable() });
const AccountLine = z.object({ expense_coa_id: Account.extend({ coa_id: directusId }).nullable(), gross: Money });
const Person = z.object({ user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const TaxDetail = z.object({ code: z.string().nullable().optional(), rate: z.union([z.string(), z.number()]).nullable().optional() });
const SourceIdentity = z.object({ payee: z.object({
  details: z.object({ tin: z.union([z.string(), z.number()]).nullable().optional() }).nullish(),
}).nullish() });
const RevisionDetail = z.object({
  id: directusId, source_snapshot: SourceIdentity, prepared_by: Person.nullable(), decided_by: Person.nullable(),
});
const Line = ReceiptLine.extend({
  id: directusId, line_no: z.coerce.number().int(), expense_coa_id: Account.nullable(), document_type: z.string(),
  gross: Money, expense_base: Money, input_vat: Money, ewt: Money, net_cash: Money,
  tax_snapshot: z.object({ ewt: TaxDetail.nullish() }),
});
export const WithholdingLine = Line.pick({ id: true, revision_id: true, expense_base: true, ewt: true, tax_snapshot: true });
const months = ["month1", "month2", "month3"] as const;
export function withholdingQuarterRange(quarter: string) {
  if (!/^[1-9]\d{3}-Q[1-4]$/.test(quarter) || quarter.slice(0, 4) > "9998")
    throw new ReportFilterError("Select a valid reporting quarter.");
  const firstMonth = (Number(quarter.at(-1)) - 1) * 3, year = Number(quarter.slice(0, 4));
  const dateAt = (offset: number) => new Date(Date.UTC(year, firstMonth + offset, 1));
  return { start: dateAt(0).toISOString().slice(0, 10), end: dateAt(3).toISOString().slice(0, 10),
    lastDay: new Date(dateAt(3).getTime() - 86_400_000).toISOString().slice(0, 10), dateAt };
}
const columns: ReportTable["columns"] = [
  { key: "voucher", label: "Voucher", kind: "text" }, { key: "date", label: "Date", kind: "text" },
  { key: "fund", label: "Fund", kind: "text" }, { key: "payee", label: "Payee", kind: "text" },
  { key: "particulars", label: "Particulars", kind: "text" }, { key: "receipts", label: "Receipts", kind: "text" },
  { key: "status", label: "Status", kind: "status" }, { key: "gross", label: "Gross", kind: "money" },
  { key: "cashPaid", label: "Cash paid", kind: "money" },
];
const accountLabel = (account: z.output<typeof Account> | null) => account?.gl_code != null && account.account_title != null
  ? account.gl_code + " - " + account.account_title : null;
const paid = (row: z.output<typeof Voucher>) => paidStates.includes(row.state) ? row.paid_net_cash : 0n;
const total = <T,>(rows: T[], get: (row: T) => bigint | null) => rows.reduce((sum, row) => sum + (get(row) ?? 0n), 0n);
const compareLabel = new Intl.Collator("en", { sensitivity: "base" }).compare;
const name = (person?: z.output<typeof Person> | null) => person
  ? [person.user_fname, person.user_mname, person.user_lname].filter(value => value !== null).join(" ").trim() : "";
const textOrNull = (value: string | number | null | undefined) => value == null ? null : String(value);
const moneyColumns = (values: [string, string][]): ReportTable["columns"] => values.map(([key, label]) => ({ key, label, kind: "money" }));
const textColumns = (values: [string, string][]): ReportTable["columns"] => values.map(([key, label]) => ({ key, label, kind: "text" }));
const sortText = (a: string | null, b: string | null) => a === null ? (b === null ? 0 : -1) : b === null ? 1 : compareLabel(a, b);

async function voucherReportSource(query: URLSearchParams, full: boolean, paidOnly: boolean, signal: AbortSignal, quarterRange?: { start: string; end: string }) {
  const scope = await reportScope(query, full, signal);
  const { accountId, payeeId, status, account, payee } = await reportVoucherFilters(query, signal);
  const labels = { ...(scope.fundLabel ? { Fund: scope.fundLabel } : {}), ...scope.labels,
    ...(status ? { Status: status.replaceAll("_", " ") } : {}),
    ...(account ? { "Expense account": accountLabel(account) ?? "" } : {}),
    ...(payee ? { Payee: payee.payee_name } : {}),
  };
  const filter = JSON.stringify({
    state: { _in: (paidOnly ? paidStates : reportVoucherStates).filter(state => quarterRange || !status || status === state) },
    ...(scope.fundId !== null ? { fund_id: { _eq: scope.fundId } } : scope.companyId !== null ? { fund_id: { company_id: { _eq: scope.companyId } } } : {}),
    current_revision_id: { id: { _nnull: true },
      ...(payeeId && !quarterRange ? { payee_profile_id: { _eq: payeeId } } : {}),
      ...(quarterRange ? { voucher_date: { _gte: quarterRange.start, _lt: quarterRange.end } }
        : scope.hasDates ? { voucher_date: {
        ...(query.get("from") ? { _gte: query.get("from") } : {}), ...(query.get("to") ? { _lte: query.get("to") } : {}),
      } } : {}),
    },
  });
  if (paidOnly && !quarterRange && status && !paidStates.includes(status)) return { scope, labels, rows: [], accountId };
  const source = await readAllPettyCashRows("petty_cash_vouchers", Voucher, {
    fields: "id,doc_no,state,paid_net_cash,fund_id.doc_no," + Object.keys(Revision.shape).map(field => "current_revision_id." + field).join(","),
    sort: "-current_revision_id.voucher_date,-id", filter,
  }, signal);
  if (accountId === null || quarterRange) return { scope, labels, rows: source, accountId };
  const matching = new Set<number>();
  for (let offset = 0; offset < source.length; offset += 50) {
    const lines = await readPettyCashRows("petty_cash_voucher_lines", z.object({ revision_id: directusId }), {
      groupBy: "revision_id", "aggregate[count]": "*", limit: "50",
      filter: JSON.stringify({ revision_id: { _in: source.slice(offset, offset + 50).map(row => row.current_revision_id.id) },
        active: { _eq: true }, expense_coa_id: { _eq: accountId } }),
    }, signal);
    for (const line of lines) matching.add(line.revision_id);
  }
  return { scope, labels, rows: source.filter(row => matching.has(row.current_revision_id.id)), accountId };
}

function pageReport(items: ReportRow[], scope: Awaited<ReturnType<typeof reportScope>>, full: boolean) {
  const start = (scope.page - 1) * scope.size;
  return { items: full ? items : items.slice(start, start + scope.size), total: items.length, page: scope.page,
    pageSize: full ? items.length : scope.size };
}

function lineTotals(items: ReportRow[], columns: ReportTable["columns"]) {
  return Object.fromEntries(columns.filter(column => column.kind === "money").map(({ key }) =>
    [key, countMoney(total(items, row => countCents(String(row[key] ?? 0))))]));
}

export async function pettyCashVoucherLineReport(query: URLSearchParams, full: boolean, signal: AbortSignal) {
  const { scope, labels, rows } = await voucherReportSource(query, full, false, signal);
  const all: ReportRow[] = [];
  const revisionFields = ["prepared_by", "decided_by"].flatMap(field => Object.keys(Person.shape).map(key => `${field}.${key}`));
  for (let start = 0; start < rows.length; start += 50) {
    const batch = rows.slice(start, start + 50);
    const byRevision = new Map(batch.map(row => [row.current_revision_id.id, row]));
    const revisionIds = [...byRevision.keys()], voucherIds = batch.map(row => row.id);
    const [lines, details, replenishments, accruals] = await Promise.all([
      readAllPettyCashRows("petty_cash_voucher_lines", Line, {
        fields: "id,revision_id,receipt_no,line_no,document_type,gross,expense_base,input_vat,ewt,net_cash,tax_snapshot,expense_coa_id.gl_code,expense_coa_id.account_title",
        sort: "id", filter: JSON.stringify({ revision_id: { _in: revisionIds }, active: { _eq: true } }),
      }, signal),
      readPettyCashRows("petty_cash_voucher_revisions", RevisionDetail, {
        fields: ["id", "source_snapshot", ...revisionFields].join(","), limit: "50",
        filter: JSON.stringify({ id: { _in: revisionIds } }),
      }, signal),
      readAllPettyCashRows("petty_cash_replenishment_items", z.object({
        voucher_id: directusId, replenishment_id: z.object({ id: directusId, doc_no: z.string() }),
      }), {
        fields: "voucher_id,replenishment_id.id,replenishment_id.doc_no", sort: "-replenishment_id.id,id",
        filter: JSON.stringify({ voucher_id: { _in: voucherIds }, replenishment_id: { state: { _in: ["PENDING", "POSTED"] } } }),
      }, signal),
      readAllPettyCashRows("petty_cash_accrual_items", z.object({ voucher_id: directusId, accrual_id: directusId }), {
        fields: "voucher_id,accrual_id", sort: "accrual_id,id", filter: JSON.stringify({ voucher_id: { _in: voucherIds } }),
      }, signal),
    ]);
    const byDetail = new Map(details.map(row => [row.id, row]));
    const byReplenishment = new Map(replenishments.reverse().map(row => [row.voucher_id, row.replenishment_id.doc_no]));
    const byAccrual = new Map(accruals.reverse().map(row => [row.voucher_id, row.accrual_id]));
    for (const line of lines) {
      const voucher = byRevision.get(line.revision_id);
      if (!voucher) continue;
      const revision = voucher.current_revision_id, detail = byDetail.get(line.revision_id);
      all.push({ id: line.id, voucher: voucher.doc_no, line: line.line_no, fund: voucher.fund_id.doc_no,
        date: revision.voucher_date.slice(0, 10), payee: revision.search_payee, tin: textOrNull(detail?.source_snapshot.payee?.details?.tin),
        particulars: revision.particulars, document: line.document_type, receipt: line.receipt_no, account: accountLabel(line.expense_coa_id),
        gross: countMoney(line.gross), expenseBase: countMoney(line.expense_base), inputVat: countMoney(line.input_vat),
        atc: line.tax_snapshot.ewt?.code ?? null, ewtRate: textOrNull(line.tax_snapshot.ewt?.rate),
        ewt: countMoney(line.ewt), netPayable: countMoney(line.net_cash), cashPaid: countMoney(paidStates.includes(voucher.state) ? line.net_cash : 0n),
        status: voucher.state, replenishment: byReplenishment.get(voucher.id) ?? null, accrual: byAccrual.get(voucher.id) ?? null,
        preparedBy: name(detail?.prepared_by), approvedBy: name(detail?.decided_by) });
    }
  }
  all.sort((a,b) => String(b.date).localeCompare(String(a.date)) || compareLabel(String(b.voucher), String(a.voucher))
    || Number(a.line) - Number(b.line) || Number(a.id) - Number(b.id));
  const columns: ReportTable["columns"] = [
    ...textColumns([["voucher", "Voucher"], ["line", "Line"], ["fund", "Fund"], ["date", "Date"], ["payee", "Payee"],
      ["tin", "TIN"], ["particulars", "Particulars"], ["document", "Document"], ["receipt", "Receipt no."], ["account", "Expense account"]]),
    ...moneyColumns([["gross", "Gross"], ["expenseBase", "Net of VAT"], ["inputVat", "Input VAT"]]),
    ...textColumns([["atc", "ATC"], ["ewtRate", "EWT rate %"]]),
    ...moneyColumns([["ewt", "EWT"], ["netPayable", "Net cash payable"], ["cashPaid", "Cash paid"]]),
    { key: "status", label: "Status", kind: "status" },
    ...textColumns([["replenishment", "Replenishment"], ["accrual", "Accrual"], ["preparedBy", "Prepared by"], ["approvedBy", "Approved by"]]),
  ];
  const report: ReportTable = { kind: "voucher-lines", title: "Voucher lines", columns, ...pageReport(all, scope, full),
    totals: lineTotals(all, columns), appliedFilters: labels, asOf: reportNow(),
    scope: "Voucher dates and all voucher filters; complete lines of matching vouchers." };
  return { report, companyId: scope.companyId };
}

export function withholdingLineTotals(revisions: Map<number, { payeeId: number | null; payee: string | null; tin: string | null; date: string }>,
  lines: z.output<typeof WithholdingLine>[]) {
  const groups = new Map<string, { id: number; payeeId: number | null; payee: string | null; tin: string | null; atc: string | null;
    month1: bigint; month2: bigint; month3: bigint; income: bigint; tax: bigint }>();
  for (const line of lines) {
    const revision = revisions.get(line.revision_id);
    if (!revision) continue;
    const { payeeId, payee, tin, date } = revision, atc = line.tax_snapshot.ewt?.code ?? null;
    const key = JSON.stringify([payeeId, payee, tin, atc]);
    const group = groups.get(key) ?? { id: line.id, payeeId, payee, tin, atc, month1: 0n, month2: 0n, month3: 0n, income: 0n, tax: 0n };
    group.id = Math.min(group.id, line.id);
    group[months[(Number(date.slice(5, 7)) - 1) % 3]] += line.expense_base;
    group.income += line.expense_base;
    group.tax += line.ewt;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a,b) => sortText(a.payee, b.payee) || sortText(a.atc, b.atc) || sortText(a.tin, b.tin) || a.id - b.id);
}

export function formatWithholdingRows(rows: ReturnType<typeof withholdingLineTotals>) {
  return rows.map(row => ({ ...row, month1: countMoney(row.month1), month2: countMoney(row.month2), month3: countMoney(row.month3),
    income: countMoney(row.income), tax: countMoney(row.tax) }));
}

export async function pettyCashWithholdingReport(query: URLSearchParams, full: boolean, signal: AbortSignal) {
  let quarter = query.get("quarter") ?? "";
  if (!quarter.trim()) {
    const [latest] = await readPettyCashRows("petty_cash_vouchers", z.object({ current_revision_id: z.object({ voucher_date: z.string() }) }), {
      fields: "current_revision_id.voucher_date", sort: "-current_revision_id.voucher_date", limit: "1",
      filter: JSON.stringify({ state: { _in: paidStates }, current_revision_id: { ewt: { _gt: 0 } } }),
    }, signal);
    const date = latest?.current_revision_id.voucher_date ?? reportNow();
    quarter = date.slice(0, 4) + "-Q" + Math.ceil(Number(date.slice(5, 7)) / 3);
  }
  const range = withholdingQuarterRange(quarter);
  const { scope, rows } = await voucherReportSource(query, full, true, signal, range);
  const revisions = new Map<number, { payeeId: number | null; payee: string | null; tin: string | null; date: string }>();
  const withholdingLines: z.output<typeof WithholdingLine>[] = [];
  for (let start = 0; start < rows.length; start += 50) {
    const batch = rows.slice(start, start + 50).map(row => row.current_revision_id);
    const ids = batch.map(row => row.id);
    const [lines, identities] = await Promise.all([
      readAllPettyCashRows("petty_cash_voucher_lines", WithholdingLine, {
        fields: Object.keys(WithholdingLine.shape).join(","), sort: "id",
        filter: JSON.stringify({ revision_id: { _in: ids }, active: { _eq: true }, ewt: { _gt: 0 } }),
      }, signal),
      readPettyCashRows("petty_cash_voucher_revisions", RevisionDetail.pick({ id: true, source_snapshot: true }), {
        fields: "id,source_snapshot", limit: "50", filter: JSON.stringify({ id: { _in: ids } }),
      }, signal),
    ]);
    const tins = new Map(identities.map(row => [row.id, textOrNull(row.source_snapshot.payee?.details?.tin)]));
    for (const revision of batch) revisions.set(revision.id, {
      payeeId: revision.payee_profile_id, payee: revision.search_payee, tin: tins.get(revision.id) ?? null, date: revision.voucher_date,
    });
    withholdingLines.push(...lines);
  }
  const sorted = withholdingLineTotals(revisions, withholdingLines), items = formatWithholdingRows(sorted);
  const columns = [...textColumns([["payee", "Payee"], ["tin", "TIN"], ["atc", "ATC"]]),
    ...moneyColumns([...months.map((name, index): [string, string] => [name, "Income " + range.dateAt(index).toLocaleString("en-US", { month: "long", timeZone: "UTC" }).toUpperCase()]),
      ["income", "Total income payment"], ["tax", "Tax withheld"]])];
  const taxes = new Map<string, bigint>();
  for (const row of sorted) taxes.set(row.atc ?? "", (taxes.get(row.atc ?? "") ?? 0n) + row.tax);
  const report: ReportTable = { kind: "ewt", title: "EWT / BIR 2307", columns, ...pageReport(items, scope, full),
    totals: { ...lineTotals(items, columns), ...Object.fromEntries([...taxes].map(([code, tax]) => ["atc:" + code, countMoney(tax)])) },
    appliedFilters: { ...(scope.fundLabel ? { Fund: scope.fundLabel } : {}), ...(scope.labels.Company ? { Company: scope.labels.Company } : {}), Quarter: quarter },
    asOf: reportNow(), scope: `Paid voucher dates in ${quarter} and selected fund only; other page filters do not affect this table.` };
  return { report, companyId: scope.companyId };
}

export async function pettyCashVoucherReport(query: URLSearchParams, full: boolean, signal: AbortSignal) {
  const { scope, labels, rows } = await voucherReportSource(query, full, false, signal);
  const offset = (scope.page - 1) * scope.size;
  const page = full ? rows : rows.slice(offset, offset + scope.size);
  const receipts = new Map<number, string[]>();
  for (let start = 0; start < page.length; start += 50) {
    const lines = await readAllPettyCashRows("petty_cash_voucher_lines", ReceiptLine, {
      fields: "revision_id,receipt_no", sort: "revision_id,line_no,id",
      filter: JSON.stringify({ active: { _eq: true }, revision_id: { _in: page.slice(start, start + 50).map(row => row.current_revision_id.id) } }),
    }, signal);
    for (const line of lines) {
      if (line.receipt_no === null) continue;
      const list = receipts.get(line.revision_id) ?? [];
      list.push(line.receipt_no);
      receipts.set(line.revision_id, list);
    }
  }
  const report: ReportTable = { kind: "vouchers", title: "Vouchers", columns, total: rows.length, page: scope.page,
    pageSize: full ? rows.length : scope.size, appliedFilters: labels,
    scope: "Voucher dates and all voucher filters. Cash paid excludes unpaid, rejected and void vouchers.", asOf: reportNow(),
    totals: { gross: countMoney(total(rows, row => row.current_revision_id.gross)), cashPaid: countMoney(total(rows, paid)) },
    items: page.map(row => {
      const revision = row.current_revision_id, cash = paid(row);
      return { id: row.id, voucher: row.doc_no, date: revision.voucher_date.slice(0, 10), fund: row.fund_id.doc_no,
        payee: revision.search_payee, particulars: revision.particulars, receipts: receipts.get(revision.id)?.join(", ") ?? null,
        status: row.state, gross: countMoney(revision.gross), cashPaid: cash === null ? null : countMoney(cash),
        netPayable: Number(countMoney(revision.net_cash)) };
    }),
  };
  return { report, companyId: scope.companyId };
}

export async function pettyCashVoucherOverview(query: URLSearchParams, signal: AbortSignal): Promise<ReportOverview> {
  const { rows, accountId } = await voucherReportSource(query, true, true, signal);
  const months = new Map<string, bigint>();
  const payees = new Map<string, { label: string; amount: bigint }>();
  const accounts = new Map<number, { label: string; amount: bigint }>();
  for (const { current_revision_id: revision } of rows) {
    const month = revision.voucher_date.slice(0, 7);
    months.set(month, (months.get(month) ?? 0n) + revision.gross);
    const label = revision.search_payee ?? "", key = JSON.stringify([revision.payee_profile_id, label]);
    payees.set(key, { label, amount: (payees.get(key)?.amount ?? 0n) + revision.gross });
  }
  for (let offset = 0; offset < rows.length; offset += 50) {
    const lines = await readAllPettyCashRows("petty_cash_voucher_lines", AccountLine, {
      fields: "expense_coa_id.coa_id,expense_coa_id.gl_code,expense_coa_id.account_title,gross", sort: "id",
      filter: JSON.stringify({ active: { _eq: true },
        revision_id: { _in: rows.slice(offset, offset + 50).map(row => row.current_revision_id.id) },
        ...(accountId ? { expense_coa_id: { _eq: accountId } } : {}) }),
    }, signal);
    for (const line of lines) {
      const id = line.expense_coa_id?.coa_id ?? 0;
      accounts.set(id, { label: accountLabel(line.expense_coa_id) ?? "", amount: (accounts.get(id)?.amount ?? 0n) + line.gross });
    }
  }
  const gross = total(rows, row => row.current_revision_id.gross), n = BigInt(rows.length);
  const average = n ? (gross < 0n ? -((-gross + n / 2n) / n) : (gross + n / 2n) / n) : 0n;
  const byAmount = (a: { amount: bigint }, b: { amount: bigint }) => a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0;
  const point = ({ label, amount }: { label: string; amount: bigint }) => ({ label, value: countMoney(amount) });
  return { metrics: {
    gross: countMoney(gross), cash: countMoney(total(rows, paid)), vouchers: String(rows.length), average: countMoney(average),
    vat: countMoney(total(rows, row => row.current_revision_id.input_vat)), ewt: countMoney(total(rows, row => row.current_revision_id.ewt)),
  }, accounts: [...accounts].sort(([a, left], [b, right]) => byAmount(left, right) || a - b).map(([, value]) => point(value)),
  months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([label, amount]) => point({ label, amount })),
  payees: [...payees.values()].sort((a, b) => byAmount(a, b) || compareLabel(a.label, b.label)).slice(0, 6).map(point),
  asOf: reportNow() };
}
