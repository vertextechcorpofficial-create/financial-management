"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useClosedPeriods } from "../hooks/useClosedPeriods";
import { useAuditHistory } from "../hooks/useAuditHistory";
import { AuditHistoryFilters } from "./AuditHistoryFilters";
import { exportTime } from "../services/reconcileExport";
import { transactionMoney } from "../utils/transactionDisplay";
import type { HistoryPage, ReportScope } from "../report-types";
import type { ReactNode } from "react";
import { HistorySkeleton } from "./BankReconciliationSkeletons";
import { SectionCard } from "../../components/ui/SectionCard";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { ClearFiltersButton, FilterField } from "../../components/ui/FilterBar";
import { TablePager } from "../../components/ui/TablePager";
import { EmptyState, ErrorAlert, InlineNotice } from "../../components/ui/Feedback";
import { displayDate } from "../../components/ui/format";

function Pagination({ data, loading, onPage }: { data: HistoryPage<unknown>; loading: boolean; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return <TablePager page={data.page} pageCount={pages} total={data.total} pageSize={data.pageSize} onPageChange={onPage} isLoading={loading} />;
}
function recordedValue(value: string | null, type: "money" | "text") {
  if (value == null) return "Not recorded";
  if (type !== "money" || !/^-?\d+(\.\d+)?$/.test(value)) return value;
  const [whole, fraction] = value.split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${fraction === undefined ? "" : `.${fraction}`}`;
}

type HistoryReportProps = {
  periodId: number; active: boolean;
  actions: (scope: ReportScope, disabled: boolean, refresh: () => void) => ReactNode;
  refreshContext: () => void;
};

export function AuditTrailReport({ periodId, active, actions, refreshContext }: HistoryReportProps) {
  const report = useAuditHistory(periodId, active), { data, loading, error } = report;
  if (!active) return null;
  const refresh = () => { report.refresh(); refreshContext(); };
  return <SectionCard
    id="r-audit"
    title="Audit trail"
    description="Full activity for the selected period, newest first, including bank setup and later reopening or next-period activity."
    actions={<div className="flex flex-wrap gap-2">{actions({ report: "audit", filters: report.filters, throughEventId: data?.throughEventId }, data?.throughEventId === undefined || Boolean(report.validation), refresh)}<Button type="button" variant="outline" size="sm" disabled={loading || Boolean(report.validation)} onClick={refresh}>Refresh audit trail</Button></div>}
    bodyClassName="space-y-4"
  >
    <p className="text-xs text-muted-foreground">Copy and downloads include all matches through the last audit refresh.</p>
    <AuditHistoryFilters report={report} />
    {data ? <p role="status" className="text-sm text-muted-foreground">{data.total} of {data.scopeTotal ?? data.total} events match{report.active ? " these filters" : " · All activity"}.</p> : null}
    {error ? <ErrorAlert title="Could not load the audit trail" message={error} onRetry={report.retry} /> : null}
    {loading ? <HistorySkeleton label="Loading audit trail" columns={4} rows={4} /> : null}
    {data ? <>
      {data.items.length === 0 ? <EmptyState title={report.active ? "No audit events match these filters" : "No activity recorded"} description={report.active ? "Clear the audit filters to see all activity." : "Events will appear here as the period is worked."} /> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><thead><tr className="border-b border-border/50 text-left">{["When", "Action", "By", "Detail"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{data.items.map(event => <tr key={event.id} className="border-b border-border/30 align-top">
        <td className="whitespace-nowrap p-2">{exportTime(event.occurredAt)}</td><td className="min-w-36 p-2">{event.actionLabel}{event.scope === "Bank setup" ? <p className="mt-1 text-xs text-muted-foreground">Bank setup</p> : null}</td><td className="min-w-32 max-w-48 break-words p-2">{event.actor.name}</td><td className="min-w-64 max-w-2xl break-words p-2"><p>{event.summary}</p>
          {(event.changes.length > 0 || event.facts.length > 0) ? <details className="mt-2"><summary aria-label={`Show details for event ${event.id}`} className="cursor-pointer text-primary">Show details</summary><div className="mt-2 space-y-3 rounded-xl border border-border/50 bg-muted/10 p-3">
            {event.changes.length > 0 ? <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-border/50 text-left"><th className="p-2">Field</th><th className="p-2">Before</th><th className="p-2">After</th></tr></thead><tbody>{event.changes.map((change, index) => <tr key={index} className="border-b border-border/30 align-top"><th className="p-2 text-left font-medium">{change.label}</th><td className="p-2 tabular-nums">{recordedValue(change.before, change.type)}</td><td className="p-2 tabular-nums">{recordedValue(change.after, change.type)}</td></tr>)}</tbody></table></div> : null}
            {event.facts.length > 0 ? <dl className="space-y-2">{event.facts.map((fact, index) => <div key={index}><dt className="text-xs text-muted-foreground">{fact.label}</dt><dd className="break-words">{fact.value}</dd></div>)}</dl> : null}
          </div></details> : null}{event.notice ? <p className="mt-2 text-xs text-muted-foreground">{event.notice}</p> : null}
        </td></tr>)}</tbody></table></div>}
      <Pagination data={data} loading={loading} onPage={report.loadPage} />
    </> : null}
  </SectionCard>;
}

export function ClosedPeriodsReport({ periodId, active, onView, actions, refreshContext }: HistoryReportProps & { onView: (id: number, closureId: number) => void }) {
  const report = useClosedPeriods(periodId, active), { data, loading, error } = report;
  if (!active) return null;
  const money = (value: string | null, currency: string | null) => value == null ? "Unavailable" : transactionMoney(value, currency || "PHP");
  const refresh = () => { report.refresh(); refreshContext(); };
  return <SectionCard
    id="r-closed"
    title="Closed periods"
    description="Preserved closure revisions for the selected bank account, including revisions of reopened periods."
    actions={<div className="flex flex-wrap gap-2">{actions({ report: "closedPeriods", filters: { periodMonth: report.periodMonth }, throughClosureId: data?.throughClosureId }, data?.throughClosureId === undefined || Boolean(report.validation), refresh)}<Button type="button" variant="outline" size="sm" disabled={loading || Boolean(report.validation)} onClick={refresh}>Refresh closed periods</Button></div>}
    bodyClassName="space-y-4"
  >
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border/50 bg-muted/10 p-3">
      <FilterField label="Period ended month" htmlFor="closed-period-month"><Input id="closed-period-month" type="month" min="0001-01" max="9999-12" value={report.periodMonth} aria-invalid={Boolean(report.validation)} aria-describedby={report.validation ? "closed-month-error" : undefined} onChange={e => report.changeMonth(e.target.value, e.target.validity.badInput)} onInput={e => { if (!e.currentTarget.value) report.changeMonth("", e.currentTarget.validity.badInput); }} /></FilterField>
      <ClearFiltersButton disabled={!report.periodMonth && !report.validation} onClick={() => report.changeMonth("")}>Clear month</ClearFiltersButton>
    </div>
    {report.validation ? <p id="closed-month-error" role="alert" className="text-sm text-destructive">{report.validation}</p> : null}
    {error ? <ErrorAlert title="Could not load closed periods" message={error} onRetry={report.retry} /> : null}
    {loading ? <HistorySkeleton label="Loading closed periods" columns={7} rows={3} /> : null}
    {data ? <>
      {data.items.length === 0 ? <EmptyState title={report.periodMonth ? "No closed periods match this month" : "No closed periods for this bank account"} description={report.periodMonth ? "Clear the month filter to see every closure revision." : "Close the working period in Posting to preserve its first revision."} /> : <div className="grid gap-4 xl:grid-cols-2">{data.items.map(row => <article key={row.closureId} className="min-w-0 space-y-3 rounded-xl border border-border/50 bg-background p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0"><p className="font-semibold">{row.periodEnd ? displayDate(row.periodEnd) : "Undated period"}</p><p className="text-xs text-muted-foreground">Revision {row.revision} · Closure #{row.closureId}</p></div>
          <StatusBadge status={row.available ? "CLOSED" : "UNAVAILABLE"} label={row.available ? "Preserved" : "Unavailable"} tone={row.available ? "success" : "neutral"} />
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm"><div><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Adjusted bank</p><p className="mt-1 font-medium tabular-nums">{money(row.adjustedBankBalance, row.currency)}</p></div><div><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Adjusted book</p><p className="mt-1 font-medium tabular-nums">{money(row.adjustedBookBalance, row.currency)}</p></div></div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span>Closed {exportTime(row.closedAt)}</span><span>{row.closedBy.name || `User #${row.closedBy.id}`} · {row.entryCount ?? "Unavailable"} entries</span></div>
        <div className="text-xs">{row.journals.length ? <ul className="space-y-1">{row.journals.map(journal => <li key={journal.glId}>{journal.workbenchNumber || "Workbench number unavailable"}<span className="block text-muted-foreground">GL: {journal.glNumber || `#${journal.glId}`}</span></li>)}</ul> : <span className="text-muted-foreground">{row.available ? "No confirmed journals." : "Journal details unavailable."}</span>}</div>
        {row.notice ? <InlineNotice tone="warning">{row.notice}</InlineNotice> : null}
        <Button type="button" size="sm" variant="outline" disabled={!row.available} aria-label={`View revision ${row.revision}, closure ${row.closureId}`} onClick={() => onView(row.periodId, row.closureId)}>View revision</Button>
      </article>)}</div>}
      <Pagination data={data} loading={loading} onPage={report.loadPage} />
    </> : null}
  </SectionCard>;
}
