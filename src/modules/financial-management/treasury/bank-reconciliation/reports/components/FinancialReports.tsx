"use client";

import { Fragment, useState, type ReactNode } from "react";
import type { ReportFilters, ReportViewData } from "../report-types";
import { exportTime } from "../services/reconcileExport";
import { filterAging, filterJournal } from "../services/reportSelection";
import { postingStatus, POSTING_TOTAL_NOTE } from "../services/postingExport";
import { JOURNAL_STATUSES } from "../utils/journalFilters";
import { transactionMoney } from "../utils/transactionDisplay";
import { SectionCard } from "../../components/ui/SectionCard";
import { StatusBadge, statusTone } from "../../components/ui/StatusBadge";
import { ClearFiltersButton, FilterBar, FilterField, SearchInput } from "../../components/ui/FilterBar";
import { EmptyState, InlineNotice } from "../../components/ui/Feedback";
import { displayDate } from "../../components/ui/format";
import { pageCountFor, pageSlice, TablePager } from "../../components/ui/TablePager";

type Data<K extends ReportViewData["report"]> = Extract<ReportViewData, { report: K }>;
type FilterProps = { actions: ReactNode; filters: ReportFilters; changeFilters: (filters: ReportFilters) => void };
const selectClass = "block h-9 w-full rounded-lg border border-border bg-background px-3 text-sm";

function accounting(currency: string) {
  return (value: string | null | undefined) => value == null ? "Unavailable" : value.startsWith("-")
    ? `(${transactionMoney(value.slice(1), currency)})` : transactionMoney(value, currency);
}

export function StatementReport({ data, actions }: { data: Data<"statement">; actions: ReactNode }) {
  const money = accounting(data.period.currency);
  const reconciled = data.reconciliation.status === "RECONCILED";
  return <SectionCard
    id="r-statement"
    title="Reconciliation statement"
    description="Adjusted bank and book balances with the items that explain the difference."
    actions={<div className="flex flex-wrap items-center gap-2"><StatusBadge status={data.reconciliation.status || "OPEN"} label={data.reconciliation.statusLabel} tone={reconciled ? "success" : "warning"} />{actions}</div>}
    bodyClassName="space-y-4"
  >
    <div className="grid gap-4 xl:grid-cols-2">{data.statement.map(side => <section key={side.part} aria-label={side.title} className="min-w-0 overflow-hidden rounded-xl border border-border/50">
      <div className="border-b border-border/50 bg-muted/20 p-3"><p className="text-[11px] uppercase tracking-wide text-muted-foreground">{side.part}</p><h3 className="font-semibold">{side.title}</h3></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[500px] text-sm"><thead className="sr-only"><tr><th>Reference</th><th>Description</th><th>Item amount</th><th>Total</th></tr></thead><tbody>
        <tr className="border-b border-border/50 font-medium"><td colSpan={3} className="p-3">{side.openingLabel}</td><td className="whitespace-nowrap p-3 text-right tabular-nums">{money(side.openingBalance)}</td></tr>
        {side.groups.map(group => <Fragment key={group.label}><tr className="bg-muted/40 font-medium"><td colSpan={3} className="p-3">{group.label}</td><td className="whitespace-nowrap p-3 text-right tabular-nums">{money(group.total)}</td></tr>{group.items.length ? group.items.map((item, index) => <tr key={index} className="border-b border-border/30 align-top"><td className="max-w-40 break-words p-3">{item.reference}</td><td className="min-w-36 break-words p-3">{item.description}</td><td className="whitespace-nowrap p-3 text-right tabular-nums">{money(item.amount)}</td><td /></tr>) : <tr><td /><td className="p-3 text-muted-foreground">None</td><td colSpan={2} /></tr>}</Fragment>)}
      </tbody><tfoot><tr className="border-t border-border/50 font-semibold"><td colSpan={3} className="p-3">{side.adjustedLabel}</td><td className="whitespace-nowrap p-3 text-right tabular-nums">{money(side.adjustedBalance)}</td></tr></tfoot></table></div>
    </section>)}</div>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/50 bg-muted/20 p-3 text-sm"><p>Difference: <strong aria-label="Report difference">{money(data.reconciliation.difference)}</strong></p><p className="text-muted-foreground">{data.reconciliation.unpostedCount} adjustments to post</p></div>
  </SectionCard>;
}

export function AgingReport({ data, actions, filters, changeFilters }: FilterProps & { data: Data<"aging"> }) {
  const money = accounting(data.period.currency);
  const aging = filterAging(data.aging, filters), filtered = aging !== data.aging;
  const [page, setPage] = useState(1), [pageSize, setPageSize] = useState(10);
  const pageCount = pageCountFor(aging.items.length, pageSize), rows = pageSlice(aging.items, page, pageSize);
  function updateFilters(next: ReportFilters) {
    setPage(1);
    changeFilters(next);
  }
  return <SectionCard
    id="r-aging"
    title="Outstanding items aging"
    description="Open ledger items as of the period end, grouped by age."
    actions={actions}
    bodyClassName="space-y-4"
  >
    <FilterBar label="Aging filters" className="rounded-xl border border-border/50 bg-muted/10 px-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <FilterField label="Item type" htmlFor="aging-item-type"><select id="aging-item-type" className={selectClass} value={filters.itemType ?? ""} onChange={e => updateFilters({ ...filters, itemType: e.target.value })}><option value="">All item types</option><option value="DIT">Deposits in transit</option><option value="OC">Outstanding checks</option></select></FilterField>
      <FilterField label="Aging bucket" htmlFor="aging-bucket"><select id="aging-bucket" className={selectClass} value={filters.bucket ?? ""} disabled={!aging.available} onChange={e => updateFilters({ ...filters, bucket: e.target.value })}><option value="">All buckets</option>{aging.buckets.map((bucket, index) => <option key={bucket} value={String(index)}>{bucket}</option>)}</select></FilterField>
      <div className="flex items-end justify-end"><ClearFiltersButton disabled={!filtered} onClick={() => updateFilters({})}>Clear aging filters</ClearFiltersButton></div>
    </FilterBar>
    <p className="text-sm text-muted-foreground">Open ledger items as of {data.period.periodEnd ? displayDate(data.period.periodEnd) : "period end"}. {filtered ? `${aging.count} of ${data.aging.count} items match` : `${aging.count} items`}, net {money(aging.net)}. Follow up items past 90 days. Review stale checks before deciding on reversal.</p>
    {!aging.available ? <InlineNotice tone="warning">Set the period end in Reconcile to calculate aging and stale-check flags.</InlineNotice> : null}
    {aging.items.length === 0 ? <EmptyState title={filtered ? "No outstanding items match these filters" : "No outstanding items"} description={filtered ? "Clear the filters to see every open item." : "Deposits in transit and outstanding checks will appear here."} /> : <>
      <div className="hidden overflow-x-auto lg:block"><table className="w-full min-w-[1000px] text-sm"><thead><tr className="border-b border-border/50 text-left"><th className="p-2">Type</th><th className="p-2">Date</th><th className="p-2">Ref</th><th className="p-2">Description</th><th className="p-2 text-right">Days</th>{aging.buckets.map(bucket => <th key={bucket} className="p-2 text-right">{bucket}</th>)}</tr></thead><tbody>{rows.map(item => <tr key={item.id} className="border-b border-border/30 align-top"><td className="p-2">{item.type}{item.stale ? <span className="mt-1 block text-xs font-medium text-amber-700 dark:text-amber-400">Stale, over 180 days</span> : null}</td><td className="whitespace-nowrap p-2">{displayDate(item.date)}</td><td className="max-w-40 break-words p-2">{item.reference}</td><td className="min-w-48 max-w-80 break-words p-2">{item.description}</td><td className="p-2 text-right tabular-nums">{item.days ?? "Unavailable"}</td>{aging.buckets.map((bucket, index) => <td key={bucket} className="whitespace-nowrap p-2 text-right tabular-nums">{item.bucket === index ? money(item.amount) : ""}</td>)}</tr>)}</tbody><tfoot><tr className="border-t border-border/50 font-semibold"><td colSpan={5} className="p-2">{filtered ? "Matching items total" : "Total"}</td>{aging.totals.map((total, index) => <td key={index} className="whitespace-nowrap p-2 text-right tabular-nums">{money(total)}</td>)}</tr></tfoot></table></div>
      <ul className="divide-y divide-border lg:hidden">{rows.map(item => <li key={item.id} className="space-y-1 py-3 first:pt-0 last:pb-0"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="font-medium">{item.type}</p><p className="text-xs text-muted-foreground">{displayDate(item.date)} · {item.reference}</p></div><p className="whitespace-nowrap text-sm font-medium tabular-nums">{money(item.amount)}</p></div><p className="break-words text-sm">{item.description}</p><p className="text-xs text-muted-foreground">{item.days ?? "Unavailable"} days{item.stale ? " · stale, over 180 days" : ""}</p></li>)}</ul>
      <TablePager page={page} pageCount={pageCount} total={aging.items.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={size => { setPageSize(size); setPage(1); }} />
    </>}
  </SectionCard>;
}

export function JournalReport({ data, actions, filters, changeFilters }: FilterProps & { data: Data<"journal"> }) {
  const money = accounting(data.period.currency);
  const journal = filterJournal(data.journal, filters), filtered = journal !== data.journal;
  const [page, setPage] = useState(1), [pageSize, setPageSize] = useState(10);
  const pageCount = pageCountFor(journal.entries.length, pageSize), rows = pageSlice(journal.entries, page, pageSize);
  function updateFilters(next: ReportFilters) {
    setPage(1);
    changeFilters(next);
  }
  return <SectionCard
    id="r-journal"
    title="Adjusting entries journal"
    description="Every adjusting entry in the period, including withdrawn attempts and reversals."
    actions={actions}
    bodyClassName="space-y-4"
  >
    {journal.postingDate.message ? <InlineNotice tone="warning">{journal.postingDate.message}</InlineNotice> : null}
    <FilterBar label="Journal filters" className="rounded-xl border border-border/50 bg-muted/10 px-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto]">
      <FilterField label="Search journal" htmlFor="reports-journal-search"><SearchInput id="reports-journal-search" maxLength={200} value={filters.search ?? ""} placeholder="JE, GL journal, import reference, source, or explanation" onChange={search => updateFilters({ ...filters, search })} /></FilterField>
      <FilterField label="Journal status" htmlFor="reports-journal-status"><select id="reports-journal-status" className={selectClass} value={filters.status ?? ""} onChange={e => updateFilters({ ...filters, status: e.target.value })}><option value="">All statuses</option>{JOURNAL_STATUSES.map(status => <option key={status.value} value={status.value}>{status.label}</option>)}</select></FilterField>
      <div className="flex items-end justify-end"><ClearFiltersButton disabled={!filtered} onClick={() => updateFilters({})}>Clear journal filters</ClearFiltersButton></div>
    </FilterBar>
    <p className="text-sm text-muted-foreground">{filtered ? `${journal.entries.length} of ${data.journal.entries.length} entries match.` : `${journal.entries.length} entries.`} Whole-period balances. Ledger after posting {money(journal.summary.ledgerAfter)}. Confirmed net cash effect {money(journal.summary.postedCashEffect)}. Still to post {money(journal.summary.stillToPost)}.</p>
    {journal.entries.length === 0 ? <EmptyState title={filtered ? "No adjusting entries match these filters" : "No adjusting entries this period"} description={filtered ? "Clear the filters to see every entry." : "Queue applicable adjustments in Reconcile to review them here."} /> : <>
      <div className="overflow-x-auto"><table className="w-full min-w-[950px] text-sm"><thead><tr className="border-b border-border/50 text-left"><th className="p-2">JE #</th><th className="p-2">Date</th><th className="p-2">Account</th><th className="p-2 text-right">Debit</th><th className="p-2 text-right">Credit</th><th className="p-2">Explanation / source</th><th className="p-2">Status</th></tr></thead><tbody>{rows.map(entry => <Fragment key={entry.key}>{entry.lines.map((line, index) => <tr key={index} className={`align-top ${index === entry.lines.length - 1 ? "border-b border-border/50" : ""}`}>
        {index === 0 ? <><td rowSpan={entry.lines.length} className="whitespace-nowrap p-2">{entry.workbenchNumber || entry.journalNumber || "Draft"}{entry.workbenchNumber && entry.journalNumber ? <p className="mt-1 text-xs text-muted-foreground">GL: {entry.journalNumber}</p> : null}</td><td rowSpan={entry.lines.length} className="whitespace-nowrap p-2">{entry.date ? displayDate(entry.date) : "Not set"}</td></> : null}
        <td className="min-w-44 max-w-72 break-words p-2">{line.account ? `${line.account.code} · ${line.account.name}` : <span className="text-destructive">No account</span>}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{line.debit === "0.00" ? "" : money(line.debit)}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{line.credit === "0.00" ? "" : money(line.credit)}</td>
        {index === 0 ? <><td rowSpan={entry.lines.length} className="min-w-64 max-w-xl break-words p-2"><p>{entry.explanation}</p><p className="mt-1 text-xs text-muted-foreground">Source: {entry.sourceLabel}</p>{entry.importReference ? <p className="mt-1 text-xs text-muted-foreground">Import reference: {entry.importReference}</p> : null}{entry.postedBy ? <p className="mt-1 text-xs text-muted-foreground">Posted by {entry.postedBy}{entry.postedAt ? ` · ${exportTime(entry.postedAt)}` : ""}</p> : null}{entry.reversesNumber ? <p className="mt-1 text-xs">Reverses {entry.reversesNumber}</p> : null}{entry.reversedByNumber ? <p className="mt-1 text-xs">Reversed by {entry.reversedByNumber}</p> : null}{[entry.lastError, ...entry.issues].filter(Boolean).map(issue => <p key={issue} className="mt-1 text-xs text-destructive">{issue}</p>)}</td><td rowSpan={entry.lines.length} className="p-2"><StatusBadge status={entry.status} label={postingStatus(entry)} tone={statusTone(entry.status)} /></td></> : null}
      </tr>)}</Fragment>)}</tbody><tfoot><tr className="border-t border-border/50 font-semibold"><td colSpan={3} className="p-2">{filtered ? "Matching entries totals" : "Totals"}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{money(journal.totals.debit)}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{money(journal.totals.credit)}</td><td colSpan={2} /></tr></tfoot></table></div>
      <TablePager page={page} pageCount={pageCount} total={journal.entries.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={size => { setPageSize(size); setPage(1); }} />
      <p className="text-xs text-muted-foreground">{filtered ? "Totals include all debit and credit lines from matching entries." : POSTING_TOTAL_NOTE}</p>
    </>}
  </SectionCard>;
}
