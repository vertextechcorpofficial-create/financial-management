import "server-only";

import { z } from "zod";
import type { ReportRow, ReportTable } from "../report-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { ReportAccount, reportNow, reportScope, reportVoucherFilters } from "./report-filters";

const Money = z.union([z.string(), z.number().transform(String)]).transform(countCents);
const Person = z.object({ user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const Fund = z.object({ id: directusId, doc_no: z.string() });
const Link = z.object({
  event_id: z.object({ context_fund_id: directusId.nullable() }),
  journal_id: z.object({ id: directusId, je_no: z.string(), transaction_date: z.string(), description: z.string().nullable(),
    posted_by: directusId.nullable() }),
});
const Line = z.object({ id: directusId, aje_id: directusId, debit: Money, credit: Money,
  coa_id: ReportAccount.extend({ coa_id: directusId }).nullable(),
});
const text = (key: string, label: string) => ({ key, label, kind: "text" as const });
const amounts = [{ key: "debit", label: "Debit", kind: "money" as const }, { key: "credit", label: "Credit", kind: "money" as const }];
const compare = new Intl.Collator("en", { sensitivity: "base" }).compare;
const name = (row: z.output<typeof Person>) => [row.user_fname, row.user_mname, row.user_lname]
  .filter(part => part !== null).join(" ").trim();
const label = (row: z.output<typeof Line>["coa_id"]) => row?.gl_code != null && row.account_title != null
  ? row.gl_code + " - " + row.account_title : null;

export async function pettyCashJournalReport(kind: "journal" | "gl-lines" | "tb", query: URLSearchParams, full: boolean, signal: AbortSignal) {
  const scope = await reportScope(query, full, signal);
  await reportVoucherFilters(query, signal);
  const companyFunds = scope.companyId !== null && scope.fundId === null ? await readAllPettyCashRows("petty_cash_funds", Fund, {
    fields: "id,doc_no", sort: "id", filter: JSON.stringify({ company_id: { _eq: scope.companyId } }),
  }, signal) : null;
  const source = companyFunds?.length === 0 ? [] : await readAllPettyCashRows("petty_cash_journal_links", Link, {
    fields: "event_id.context_fund_id,journal_id.id,journal_id.je_no,journal_id.transaction_date,journal_id.description,journal_id.posted_by",
    sort: "id",
    filter: JSON.stringify({
      ...(scope.fundId !== null ? { event_id: { context_fund_id: { _eq: scope.fundId } } } : companyFunds
        ? { event_id: { context_fund_id: { _in: companyFunds.map(row => row.id) } } } : {}),
      journal_id: { status: { _eq: "Posted" }, source_module: { _eq: "PETTY_CASH" },
        ...(scope.hasDates ? { transaction_date: {
          ...(query.get("from") ? { _gte: query.get("from") } : {}),
          ...(query.get("to") ? { _lte: query.get("to") } : {}),
        } } : {}),
      },
    }),
  }, signal);
  const isTrialBalance = kind === "tb";
  const fundLabels = new Map(companyFunds?.map(row => [row.id, row.doc_no]));
  const people = new Map<number, string>();
  const journalIds = [...new Set(source.map(link => link.journal_id.id))];
  const fundIds = isTrialBalance ? [] : [...new Set(source.flatMap(link => link.event_id.context_fund_id ?? []))]
    .filter(id => !fundLabels.has(id));
  const userIds = isTrialBalance ? [] : [...new Set(source.flatMap(link => link.journal_id.posted_by ?? []))];
  const linesByJournal = new Map<number, z.output<typeof Line>[]>();
  for (let start = 0; start < Math.max(journalIds.length, fundIds.length, userIds.length); start += 50) {
    const journals = journalIds.slice(start, start + 50), funds = fundIds.slice(start, start + 50), users = userIds.slice(start, start + 50);
    const [lines, fundRows, userRows] = await Promise.all([
      journals.length ? readAllPettyCashRows("adjusting_entry_details", Line, {
        fields: "id,aje_id,debit,credit,coa_id.coa_id,coa_id.gl_code,coa_id.account_title",
        sort: "id", filter: JSON.stringify({ aje_id: { _in: journals } }),
      }, signal) : [],
      funds.length ? readPettyCashRows("petty_cash_funds", Fund, {
        fields: "id,doc_no", limit: "50", filter: JSON.stringify({ id: { _in: funds } }),
      }, signal) : [],
      users.length ? readPettyCashRows("user", Person, {
        fields: Object.keys(Person.shape).join(","), limit: "50", filter: JSON.stringify({ user_id: { _in: users } }),
      }, signal) : [],
    ]);
    for (const row of fundRows) fundLabels.set(row.id, row.doc_no);
    for (const row of userRows) people.set(row.user_id, name(row));
    for (const line of lines) {
      const grouped = linesByJournal.get(line.aje_id) ?? [];
      grouped.push(line);
      linesByJournal.set(line.aje_id, grouped);
    }
  }
  const rows: ReportRow[] = [];
  let debit = 0n, credit = 0n;
  if (isTrialBalance) {
    const balances = new Map<number | null, { account: string | null; balance: bigint }>();
    for (const { journal_id: journal } of source) {
      for (const line of linesByJournal.get(journal.id) ?? []) {
        const id = line.coa_id?.coa_id ?? null;
        const balance = (balances.get(id)?.balance ?? 0n) + line.debit - line.credit;
        balances.set(id, { account: label(line.coa_id), balance });
      }
    }
    for (const [id, { account, balance }] of balances) {
      if (!balance) continue;
      const dr = balance > 0n ? balance : 0n, cr = balance < 0n ? -balance : 0n;
      debit += dr; credit += cr;
      rows.push({ id, account, debit: countMoney(dr), credit: countMoney(cr) });
    }
    rows.sort((a, b) => (a.account === null ? (b.account === null ? 0 : -1)
      : b.account === null ? 1 : compare(String(a.account), String(b.account))) || Number(a.id) - Number(b.id));
  } else {
    for (const { journal_id: journal, event_id: event } of source) {
      for (const line of linesByJournal.get(journal.id) ?? []) {
        debit += line.debit; credit += line.credit;
        rows.push({ id: line.id, date: journal.transaction_date.slice(0, 10), journal: journal.je_no,
          code: line.coa_id?.gl_code ?? null, name: line.coa_id?.account_title ?? null, account: label(line.coa_id),
          debit: countMoney(line.debit), credit: countMoney(line.credit),
          fund: event.context_fund_id === null ? null : fundLabels.get(event.context_fund_id) ?? null, memo: journal.description,
          postedBy: journal.posted_by === null ? "" : people.get(journal.posted_by) ?? "" });
      }
    }
    rows.sort((a, b) => String(b.date).localeCompare(String(a.date)) || compare(String(b.journal), String(a.journal)) || Number(a.id) - Number(b.id));
  }
  const columns: ReportTable["columns"] = isTrialBalance ? [text("account", "Account"), ...amounts]
    : [text("date", "Date"), text("journal", "Journal"),
      ...(kind === "gl-lines" ? [text("code", "Account code"), text("name", "Account name")] : [text("account", "Account")]),
      ...amounts, text("fund", "Fund"), text("memo", "Memo"), text("postedBy", "Posted by")];
  const offset = (scope.page - 1) * scope.size;
  const report: ReportTable = {
    kind, title: isTrialBalance ? "Trial balance" : "Journal entries", columns, items: full ? rows : rows.slice(offset, offset + scope.size),
    total: rows.length, page: scope.page, pageSize: full ? rows.length : scope.size, totals: { debit: countMoney(debit), credit: countMoney(credit) },
    appliedFilters: { ...(scope.fundLabel ? { Fund: scope.fundLabel } : {}), ...scope.labels }, asOf: reportNow(),
    scope: isTrialBalance ? "Net balances of posted linked Petty Cash journal lines within the accounting dates; no opening-balance inference."
      : "Fund and accounting dates. Includes posted accruals and dated reversals in the selected scope.",
  };
  return { report, companyId: scope.companyId };
}
