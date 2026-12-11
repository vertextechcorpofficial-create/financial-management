"use client";

import { useEffect, useState } from "react";
import { BarChart3, FileDown, FileSpreadsheet, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { getBankReconciliationContext } from "./providers/bankReconciliationReferencesApi";
import { useFinancialReports } from "./hooks/useFinancialReports";
import { useReportsExports } from "./hooks/useReportsExports";
import { PeriodHistoryChoice } from "./components/PeriodHistoryChoice";
import { AuditTrailReport, ClosedPeriodsReport } from "./components/HistoryReports";
import { AgingReport, JournalReport, StatementReport } from "./components/FinancialReports";
import { CopyReportButton } from "./components/CopyReportButton";
import { BankAccountLabel } from "./components/BankAccountLabel";
import { ReportsSkeleton } from "./components/BankReconciliationSkeletons";
import type { ReportContext, ReportFilters, ReportScope } from "./report-types";
import { exportTime } from "./services/reconcileExport";
import { REPORT_TITLES, isReportKey } from "./services/reportSelection";
import { PageHeader } from "../components/ui/PageHeader";
import { SectionCard } from "../components/ui/SectionCard";
import { StatusBadge } from "../components/ui/StatusBadge";
import { EmptyState, ErrorAlert, InlineNotice } from "../components/ui/Feedback";
import { displayDate } from "../components/ui/format";

function ReportPeriod({ period, entity }: ReportContext) {
  const closed = period.status === "CLOSED";
  return <SectionCard
    title="Report period"
    description="The account, period, and closure revision these reports describe."
    badge={<StatusBadge status={period.status} label={closed ? "Closed" : "Open"} tone={closed ? "neutral" : "info"} />}
    bodyClassName="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4"
  >
    <div className="min-w-0"><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Entity</p><p className="mt-1 break-words font-medium">{entity?.name || "Entity not set"}</p></div>
    <div className="min-w-0"><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Bank account</p><div className="mt-1"><BankAccountLabel bank={period.bank} /></div></div>
    <div><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Period ended</p><p className="mt-1 font-medium">{period.periodEnd ? displayDate(period.periodEnd) : "Not set"}</p></div>
    <div><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Currency</p><p className="mt-1 font-medium">{period.currency}</p></div>
    {closed ? <div className="sm:col-span-2 xl:col-span-4"><InlineNotice tone="info" title={`Closed snapshot · revision ${period.lifecycle?.revision ?? "unavailable"}`}>Financial data is preserved as of closure{period.lifecycle?.closedBy ? ` by ${period.lifecycle.closedBy.name}` : ""}{period.lifecycle?.closedAt ? ` · ${exportTime(period.lifecycle.closedAt)}` : ""}.</InlineNotice></div> : null}
    {[...period.ledgerBlockers, period.setupWarning].filter(Boolean).map(issue => <div key={issue} className="sm:col-span-2 xl:col-span-4"><InlineNotice tone="warning">{issue}</InlineNotice></div>)}
    {period.statementCheck?.state === "WARNING" ? <div className="sm:col-span-2 xl:col-span-4"><InlineNotice tone="warning">{period.statementCheck.message}</InlineNotice></div> : null}
  </SectionCard>;
}

export default function BankReconciliationReportsModule() {
  const [authorized, setAuthorized] = useState(false), [accessError, setAccessError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    getBankReconciliationContext(controller.signal).then(value => {
      if (!value.workspaces.some(w => w.key === "reports")) throw new Error("Reports module access is required.");
      setAuthorized(true);
    }).catch(e => { if (!controller.signal.aborted) setAccessError(e.message); });
    return () => controller.abort();
  }, []);

  const reports = useFinancialReports(authorized), { report, data, loading, context } = reports;
  const period = data?.period, historyPeriod = context?.period;
  const exports = useReportsExports(report, period), exporting = Boolean(exports.busy);
  const periodKey = historyPeriod ? [historyPeriod.id, historyPeriod.lifecycle?.closureId].join(":") : "";
  const [savedFilters, setFilters] = useState<{ periodKey: string; aging: ReportFilters; journal: ReportFilters }>({ periodKey: "", aging: {}, journal: {} });
  const filters = savedFilters.periodKey === periodKey ? savedFilters : { periodKey, aging: {}, journal: {} };
  if (filters !== savedFilters) setFilters(filters);

  function fileFeedback(target: ReportScope["report"] | "all") {
    if (exports.target !== target || exports.action === "copy") return null;
    return <>
      {exports.error && <p role="alert" className="max-w-sm break-words text-sm text-destructive">{exports.error}</p>}
      {exports.message && <p role="status" className="max-w-sm break-words text-sm text-muted-foreground">{exports.message}</p>}
    </>;
  }

  function actions(scope: ReportScope, unavailable = false, refresh: () => void = reports.refresh) {
    const name = REPORT_TITLES[scope.report], active = exports.target === scope.report;
    const disabled = !period || loading || exporting || unavailable;
    return <div role="group" aria-label={name + " exports"} className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-start gap-2">
        <CopyReportButton id={"copy-report-" + scope.report} name={name} busy={active && exports.busy === "copy"} disabled={disabled}
          feedback={active && exports.action === "copy" ? exports : undefined}
          onClick={() => void exports.run("copy", scope)} onRetry={() => void exports.run("copy", scope)} onRefresh={refresh} />
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => void exports.run("xlsx", scope)}><FileSpreadsheet className="mr-1 h-4 w-4" />{active && exports.busy === "xlsx" ? "Generating Excel…" : "Export to Excel"}</Button>
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => void exports.run("pdf", scope)}><FileDown className="mr-1 h-4 w-4" />{active && exports.busy === "pdf" ? "Generating PDF…" : "Download PDF"}</Button>
      </div>
      {fileFeedback(scope.report)}
      {active && exports.action !== "copy" && exports.recovery === "refresh" ? <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={refresh}>Refresh report</Button> : null}
    </div>;
  }

  if (accessError) return <ErrorAlert title="Reports unavailable" message={accessError} />;
  if (!authorized) return <ReportsSkeleton label="Loading Reports" />;

  return <section aria-label="Bank reconciliation Reports" className="mx-auto w-full min-w-0 max-w-[1600px] space-y-6" aria-busy={loading}>
    <PageHeader
      icon={BarChart3}
      title="Reports"
      description="View reconciliation statements, outstanding items, adjusting entries, audit history, and closed periods."
      actions={<>
        {report !== "audit" && report !== "closedPeriods" ? <Button type="button" variant="outline" size="icon" aria-label="Refresh data" title="Refresh data" disabled={!period || loading || exporting} onClick={reports.refresh}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button> : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="outline" disabled={!period || loading || exporting}>Export all reports</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void exports.run("xlsx")}>Export all to Excel</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exports.run("pdf")}>Download all as PDF</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>}
    />
    <div className="flex flex-wrap items-start justify-between gap-3">
      <PeriodHistoryChoice period={period} disabled={exporting} onSelect={reports.selectPeriod} />
      {fileFeedback("all")}
    </div>
    <Dialog open={Boolean(exports.manual)} onOpenChange={open => { if (!open) exports.dismiss(); }}>
      <DialogContent className="max-w-3xl" onCloseAutoFocus={event => {
        const button = document.getElementById("copy-report-" + exports.target);
        if (button) { event.preventDefault(); button.focus({ preventScroll: true }); }
      }}>
        <DialogHeader><DialogTitle>Copy report text</DialogTitle><DialogDescription>Your browser blocked automatic copying. Select the text below and use Ctrl+C or your device’s copy command.</DialogDescription></DialogHeader>
        <Textarea aria-label="Report text to copy" readOnly value={exports.manual} className="h-80 font-mono text-xs" onFocus={event => event.currentTarget.select()} />
        <Button type="button" variant="outline" onClick={() => exports.dismiss()}>Close</Button>
      </DialogContent>
    </Dialog>
    <Tabs value={report} activationMode="manual" className="min-w-0 gap-4" onValueChange={value => { if (isReportKey(value)) reports.selectReport(value); }}>
      <div className="max-w-full overflow-x-auto py-1">
        <TabsList aria-label="Bank reconciliation reports" className="w-max">
          {Object.entries(REPORT_TITLES).map(([key, title]) => <TabsTrigger key={key} value={key} className="shrink-0">{title}</TabsTrigger>)}
        </TabsList>
      </div>
      <TabsContent value={report} className="min-w-0 space-y-4">
        {reports.error ? <ErrorAlert title="Could not load reports" message={reports.error} onRetry={reports.refresh} retryLabel="Retry reports" /> : null}
        {loading ? <ReportsSkeleton label={"Loading " + REPORT_TITLES[report].toLowerCase()} /> : null}
        {!loading && !data && !reports.error ? <SectionCard><EmptyState title="Choose a saved reconciliation period" description="Select a period above to view its reconciliation reports." /></SectionCard> : null}
        {data ? <ReportPeriod period={data.period} entity={data.entity} /> : null}
        {data?.report === "statement" ? <StatementReport data={data} actions={actions({ report: "statement" })} /> : null}
        {data?.report === "aging" ? <AgingReport data={data} actions={actions({ report: "aging", filters: filters.aging })} filters={filters.aging} changeFilters={aging => setFilters({ ...filters, aging })} /> : null}
        {data?.report === "journal" ? <JournalReport data={data} actions={actions({ report: "journal", filters: filters.journal })} filters={filters.journal} changeFilters={journal => setFilters({ ...filters, journal })} /> : null}
        {historyPeriod ? <AuditTrailReport key={"audit:" + historyPeriod.id} periodId={historyPeriod.id} active={data?.report === "audit"} actions={actions} refreshContext={reports.refresh} /> : null}
        {historyPeriod ? <ClosedPeriodsReport key={"closed:" + historyPeriod.bankId} periodId={historyPeriod.id} active={data?.report === "closedPeriods"} actions={actions} refreshContext={reports.refresh} onView={(id, closureId) => { void reports.selectPeriod(id, closureId, "statement"); }} /> : null}
      </TabsContent>
    </Tabs>
  </section>;
}
