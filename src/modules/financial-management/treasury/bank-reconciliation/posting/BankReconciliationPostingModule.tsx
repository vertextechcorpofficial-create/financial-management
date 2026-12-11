"use client";

import { Fragment, useEffect, useState } from "react";
import { Banknote, BookOpen, Clock, FileDown, FileSpreadsheet, Landmark, RefreshCw, Scale, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BankReconciliationContext } from "../reference-types";
import { getBankReconciliationContext } from "./providers/bankReconciliationReferencesApi";
import { usePostingPeriod } from "./hooks/usePostingPeriod";
import { PostingJournalActions } from "./components/PostingJournalActions";
import { BatchPostingContext } from "./components/BatchPostingContext";
import type { PostingEntry } from "./posting-types";
import { BankAccountLabel } from "./components/BankAccountLabel";
import { ActivePeriodList } from "./ActivePeriodList";
import { transactionMoney } from "./utils/transactionDisplay";
import { PeriodHistoryChoice } from "./components/PeriodHistoryChoice";
import { PeriodLifecycle } from "./components/PeriodLifecycle";
import { JOURNAL_TOTALS_NOTE, postingStatus } from "./services/postingExport";
import { exportTime } from "./services/reconcileExport";
import { HistorySkeleton, PostingSkeleton, ProofSkeleton } from "./components/BankReconciliationSkeletons";
import { JOURNAL_STATUSES, matchesJournal, type JournalStatusFilter } from "./utils/journalFilters";
import { PageHeader } from "../components/ui/PageHeader";
import { SectionCard } from "../components/ui/SectionCard";
import { MetricCard } from "../components/ui/MetricCard";
import { StatusBadge, statusTone } from "../components/ui/StatusBadge";
import { FilterBar, FilterField, SearchInput, ClearFiltersButton } from "../components/ui/FilterBar";
import { EmptyState, ErrorAlert, InlineNotice } from "../components/ui/Feedback";
import { displayDate } from "../components/ui/format";

function entryTotals(entry: PostingEntry) {
  return entry.lines.reduce((total, line) => ({
    debit: total.debit + Number(line.debit || 0),
    credit: total.credit + Number(line.credit || 0)
  }), { debit: 0, credit: 0 });
}

export default function BankReconciliationPostingModule() {
  const [context, setContext] = useState<BankReconciliationContext | null>(null), [accessError, setAccessError] = useState("");
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [switchingPeriod, setSwitchingPeriod] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    getBankReconciliationContext(controller.signal).then(value => {
      if (!value.workspaces.some(w => w.key === "posting")) throw new Error("Posting module access is required.");
      setContext(value);
    }).catch(e => { if (!controller.signal.aborted) setAccessError(e.message); });
    return () => controller.abort();
  }, []);
  const posting = usePostingPeriod(context !== null), { data, loading, saving } = posting;
  const journal = data || posting.retainedData;
  const scope = journal ? `${journal.period.bankId}:${journal.period.id}:${journal.period.lifecycle?.closureId || "open"}` : "";
  const [filters, setFilters] = useState({ scope, search: "", status: "ALL" as JournalStatusFilter });
  if (filters.scope !== scope) setFilters({ scope, search: "", status: "ALL" });
  const filterKey = `${filters.search}|${filters.status}`;
  const [expandedState, setExpandedState] = useState<{ scope: string; filterKey: string; keys: Set<string> }>({ scope: "", filterKey: "", keys: new Set() });
  const expanded = expandedState.scope === scope && expandedState.filterKey === filterKey ? expandedState.keys : new Set<string>();
  const filtered = Boolean(filters.search.trim() || filters.status !== "ALL");
  const visible = new Set(journal?.entries.filter(entry => matchesJournal(entry, filters.search, filters.status)).map(entry => entry.key));
  const visibleEntries = journal?.entries.filter(entry => visible.has(entry.key)) || [];
  const period = data?.period, postingBusy = loading || saving || posting.savingDepartment || posting.operating || posting.exporting !== null, busy = postingBusy || lifecycleBusy;
  const controlsBusy = postingBusy || lifecycleBusy || Boolean(posting.pendingRequest);
  const money = (value: string | null | undefined) => value == null ? loading ? "Loading…" : "Unavailable" : transactionMoney(value, period?.currency || posting.bank?.currency || "PHP");
  if (accessError) return <ErrorAlert title="Posting unavailable" message={accessError} />;
  if (!context) return <PostingSkeleton label="Loading Posting" />;
  if (!journal && loading) return <PostingSkeleton label="Loading Posting" />;
  if (!journal) return <section aria-label="Bank reconciliation Posting" className="mx-auto w-full min-w-0 max-w-[1600px] space-y-6">
    <PageHeader icon={Send} title="Posting" actions={<PeriodHistoryChoice disabled={controlsBusy} onSelect={posting.selectPeriod} />} />
    {posting.loadError && <ErrorAlert title="Could not load Posting" message={posting.loadError} onRetry={posting.canRefresh ? posting.retry : undefined} retryLabel="Retry loading Posting" />}
    <SectionCard title="Active reconciliations" description="Select a reconciliation to review and post its adjusting entries.">
      <ActivePeriodList disabled={controlsBusy} onSelect={id => posting.selectPeriod(id, undefined, true)} />
    </SectionCard>
  </section>;
  const cards = [
    { key: "ledgerBefore", label: "Ledger before adjustments", icon: BookOpen, tone: "info" as const },
    { key: "postedCashEffect", label: "Confirmed net cash effect", icon: Banknote, tone: "info" as const },
    { key: "ledgerAfter", label: "Ledger after posting", icon: Landmark, tone: "info" as const },
    { key: "adjustedBookBalance", label: "Adjusted book balance", icon: Scale, tone: "info" as const },
    { key: "stillToPost", label: "Still to post", icon: Clock, tone: Number(data?.summary.stillToPost || 0) === 0 ? "success" as const : "warning" as const }
  ] as const;
  const ready = data?.entries.filter(entry => entry.canPost) || [];
  const batchContext = Boolean(journal && journal.period.status !== "CLOSED" && journal.entries.length);
  const actionsDisabled = !data || loading || saving || posting.operating || posting.exporting !== null || lifecycleBusy || Boolean(posting.pendingRequest);
  const dateActionsDisabled = actionsDisabled || posting.dateBlocked;

  function toggleEntry(key: string) {
    setExpandedState(current => {
      const keys = current.scope === scope && current.filterKey === filterKey ? new Set(current.keys) : new Set<string>();
      if (keys.has(key)) keys.delete(key);
      else keys.add(key);
      return { scope, filterKey, keys };
    });
  }

  function linesTable(entry: PostingEntry) {
    return <div className="overflow-x-auto rounded-xl border border-border/50 bg-background">
      <Table>
        <TableHeader><TableRow><TableHead>Account</TableHead><TableHead>Department</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead></TableRow></TableHeader>
        <TableBody>
          {entry.lines.map((line, index) => <TableRow key={index}>
            <TableCell className="max-w-[420px] break-words">{line.account ? `${line.account.code} · ${line.account.name}` : <span className="text-destructive">{line.role === "CASH" ? "Cash in Bank not configured" : "No account"}</span>}</TableCell>
            <TableCell>{line.departmentId ?? "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{line.debit === "0.00" ? "" : money(line.debit)}</TableCell>
            <TableCell className="text-right tabular-nums">{line.credit === "0.00" ? "" : money(line.credit)}</TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
    </div>;
  }

  function entryMeta(entry: PostingEntry) {
    return <div className="min-w-0 space-y-1">
      <p className="break-words">{entry.explanation}</p>
      <p className="text-xs text-muted-foreground">Source: {entry.sourceLabel}</p>
      {entry.importReference ? <p className="text-xs text-muted-foreground">Import reference: {entry.importReference}</p> : null}
      {entry.postedBy ? <p className="text-xs text-muted-foreground">Posted by {entry.postedBy}{entry.postedAt ? ` · ${exportTime(entry.postedAt)}` : ""}</p> : null}
      {entry.lastError ? <p className="text-xs text-destructive">{entry.lastError}</p> : null}
      {entry.stale ? <p className="text-xs text-destructive">The source changed. Withdraw this attempt before preparing the corrected journal.</p> : null}
      {entry.issues.map(issue => <p key={issue} className="text-xs text-destructive">{issue}</p>)}
    </div>;
  }

  function entryActions(entry: PostingEntry) {
    return <div className="flex flex-wrap items-center justify-end gap-1">
      <Button type="button" size="sm" variant="ghost" onClick={() => toggleEntry(entry.key)}>{expanded.has(entry.key) ? "Hide lines" : "View lines"}</Button>
      <PostingJournalActions entry={entry} disabled={actionsDisabled} dateDisabled={posting.dateBlocked} hidden={!data || !visible.has(entry.key)} run={posting.run} />
    </div>;
  }

  return <section aria-label="Bank reconciliation Posting" className="@container mx-auto w-full min-w-0 max-w-[1600px] space-y-6" aria-busy={busy} onPointerDownCapture={e => {
    // Keep a date-action click intact: its handler saves the date before acting.
    if (e.button === 0 && e.target instanceof Element && e.target.closest("button[data-posting-date-action]") && document.activeElement?.id === "posting-date") e.preventDefault();
  }}>
    <PageHeader
      icon={Send}
      title="Posting"
      description="Review the adjusting entries, post them to the GL, and close the reconciled period. Accounts are chosen in Reconcile and are read-only here."
      actions={<>
        <Dialog open={switchOpen} onOpenChange={open => { if (!switchingPeriod) setSwitchOpen(open); }}>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" disabled={controlsBusy}>Switch Bank / Period</Button>
          </DialogTrigger>
          <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Active reconciliations</DialogTitle>
              <DialogDescription>Select the bank account and reconciliation period to open in Posting.</DialogDescription>
            </DialogHeader>
            {switchOpen && <ActivePeriodList disabled={controlsBusy} onSelect={async id => {
              setSwitchingPeriod(true);
              try {
                await posting.selectPeriod(id, undefined, true);
                setSwitchOpen(false);
              } finally {
                setSwitchingPeriod(false);
              }
            }} />}
          </DialogContent>
        </Dialog>
        <Button type="button" variant="outline" size="icon" aria-label="Refresh data" title="Refresh data" disabled={!posting.canRefresh || busy} onClick={posting.refresh}><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button>
        <Button type="button" variant="outline" disabled={dateActionsDisabled} onClick={() => { void posting.exportFile("xlsx"); }}><FileSpreadsheet className="mr-1 h-4 w-4" />{posting.exporting === "xlsx" ? "Generating Excel…" : "Export to Excel"}</Button>
        <Button type="button" variant="outline" disabled={dateActionsDisabled} onClick={() => { void posting.exportFile("pdf"); }}><FileDown className="mr-1 h-4 w-4" />{posting.exporting === "pdf" ? "Generating PDF…" : "Download PDF"}</Button>
      </>}
    />

    <div className="flex flex-wrap items-center justify-between gap-3">
      <PeriodHistoryChoice period={period} disabled={controlsBusy} onSelect={posting.selectPeriod} />
      <p className="min-w-0 max-w-full text-xs text-muted-foreground [overflow-wrap:anywhere]">Summary balances, journal totals, and exports cover the whole period.</p>
    </div>

    {journal ? <PeriodLifecycle key={journal.period.id} period={journal.period} workspace="posting" eligibility={data?.closureEligibility} disabled={postingBusy || Boolean(posting.pendingRequest)} readUnavailable={!data} onBusy={setLifecycleBusy} onDone={posting.selectPeriod} before={posting.prepareLifecycle} /> : null}

    <SectionCard title="Posting period" description="Account and period currently under review." bodyClassName="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Bank account</p>
        <div className="mt-2 text-sm"><BankAccountLabel bank={journal.period.bank} /></div>
      </div>
      <div className="min-w-0"><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Entity</p><p className="mt-2 break-words text-sm">{data?.entity?.name || (loading ? "Loading…" : posting.loadError ? "Unavailable" : "Entity not set")}</p></div>
      <div><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Period ended</p><p className="mt-2 text-sm">{period?.periodEnd ? displayDate(period.periodEnd) : loading ? "Loading…" : posting.loadError ? "Unavailable" : "Not set"}</p></div>
      <div><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Beginning balance</p><p className="mt-2 text-sm tabular-nums">{period?.statementOpening != null ? money(period.statementOpening) : loading ? "Loading…" : posting.loadError ? "Unavailable" : "Not set"}</p></div>
      <div><p className="text-[11px] uppercase tracking-wide text-muted-foreground">Currency / status</p><div className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span>{period?.currency || posting.bank?.currency || (loading ? "Loading…" : "Unavailable")}</span>{period ? <StatusBadge status={period.status} label={period.status === "CLOSED" ? "Closed" : "Open"} tone={period.status === "CLOSED" ? "neutral" : "info"} /> : null}</div></div>
    </SectionCard>

    {!data && loading ? <ProofSkeleton label="Loading Posting summary" count={5} /> : <section aria-label="Posting summary" className="grid min-w-0 gap-4 @xs:grid-cols-2 @2xl:grid-cols-3 @5xl:grid-cols-5">
      {cards.map(card => <MetricCard key={card.key} label={card.label} value={money(data?.summary[card.key])} icon={card.icon} tone={card.tone}
        className="min-w-0 [&_p]:overflow-visible [&_p]:whitespace-normal [&_p]:[overflow-wrap:anywhere]"
        sub={card.key === "stillToPost" && data?.summary.stillToPost != null ? (Number(data.summary.stillToPost) === 0 ? "All adjustments posted" : "Queue and post the remaining adjustments") : undefined} />)}
    </section>}

    {posting.loadError ? <ErrorAlert title="Could not load Posting" message={posting.loadError} onRetry={posting.canRefresh ? posting.retry : undefined} retryLabel="Retry loading Posting" /> : null}
    {posting.error ? <ErrorAlert title="Posting action failed" message={posting.error} /> : null}
    {posting.pendingRequest ? <InlineNotice tone="warning" title="Pending request" className="flex-wrap"><span>Request {posting.pendingRequest.command.requestId}: confirm its outcome before starting another operation.</span><div className="mt-2 flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void posting.recover(false); }}>Check request</Button><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { void posting.recover(true); }}>Retry same request</Button></div></InlineNotice> : null}
    {posting.message ? <InlineNotice tone="info">{posting.message}</InlineNotice> : null}
    {period ? <>{period.ledgerBlockers.length > 0 ? <InlineNotice tone="warning" title="Ledger blockers">{period.ledgerBlockers.map(issue => <p key={issue}>{issue}</p>)}</InlineNotice> : null}{period.setupWarning ? <InlineNotice tone="warning" title="Setup warning">{period.setupWarning}</InlineNotice> : null}</> : null}

    <SectionCard title="Posting details" description="The posting date applies to every entry in this period. Changes save when you leave the field." bodyClassName="grid gap-4">
      <div className="space-y-1.5">
        <Label htmlFor="posting-date" className="text-sm font-medium">Posting date</Label>
        <Input id="posting-date" type="date" aria-label="Posting date" aria-describedby="posting-date-feedback" value={posting.date} min={data?.postingDate.min || undefined} max={data?.postingDate.max || undefined} disabled={!period?.periodEnd || period.status === "CLOSED" || actionsDisabled} aria-invalid={data ? posting.dateInvalid : undefined} onChange={e => posting.changeDate(e.target.value, e.target.validity.badInput)} onInput={e => { if (!e.currentTarget.value) posting.changeDate("", e.currentTarget.validity.badInput); }} onBlur={() => { void posting.saveDate(); }} />
        {data && !saving && posting.dateError ? <p id="posting-date-feedback" role="alert" className="text-xs text-destructive">{posting.dateError}</p> : <p id="posting-date-feedback" aria-live="polite" className="text-xs text-muted-foreground">{saving ? "Saving posting date…" : "Defaults to period end. Changes save when you leave the field."}</p>}
        {posting.canRetryDate ? <Button type="button" size="sm" variant="outline" disabled={actionsDisabled} onClick={() => { void posting.saveDate(); }}>Retry saving date</Button> : null}
      </div>
    </SectionCard>

    <SectionCard
      ariaLabel="Journal entries"
      title="Journal entries"
      description="Every adjusting entry in this period, including withdrawn attempts and reversals."
      badge={<Badge variant="outline" className="tabular-nums text-[11px]">{visibleEntries.length} of {journal?.entries.length ?? 0}</Badge>}
      actions={<Button type="button" disabled={dateActionsDisabled || !ready.length} onClick={() => { void posting.run("post", { sourceKeys: ready.map(entry => entry.key) }); }}>{!data ? loading ? "Loading entries…" : "Posting unavailable" : period?.status === "CLOSED" ? "Period closed" : ready.length ? `Post all ready (${ready.length})` : "Nothing ready to post"}</Button>}
      bodyClassName="space-y-4"
    >
      {batchContext && journal ? <BatchPostingContext period={journal.period} entity={journal.entity} postingDate={posting.date || journal.period.periodEnd || ""} dateBlocked={posting.dateBlocked} entries={journal.entries} /> : null}
      <p className="text-xs text-muted-foreground">Bulk actions include all eligible Ready entries in this period, including entries hidden by filters.</p>
      <FilterBar label="Journal filters" className="rounded-xl border border-border/50 bg-muted/10 px-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto]">
        <FilterField label="Search journal" htmlFor="journal-search"><SearchInput id="journal-search" value={filters.search} disabled={!data} placeholder="JE, GL journal, import reference, source, or explanation" onChange={search => setFilters({ ...filters, search })} /></FilterField>
        <FilterField label="Journal status" htmlFor="journal-status">
          <Select value={filters.status} onValueChange={value => setFilters({ ...filters, status: value as JournalStatusFilter })} disabled={!data}>
            <SelectTrigger id="journal-status" className="w-full"><SelectValue placeholder="All statuses" /></SelectTrigger>
            <SelectContent className="max-h-60"><SelectItem value="ALL">All statuses</SelectItem>{JOURNAL_STATUSES.map(status => <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>)}</SelectContent>
          </Select>
        </FilterField>
        <div className="flex items-end justify-end"><ClearFiltersButton disabled={!data || (!filtered && !filters.search)} onClick={() => setFilters({ scope, search: "", status: "ALL" })}>Clear journal filters</ClearFiltersButton></div>
      </FilterBar>
      {data ? <p role="status" className="text-sm text-muted-foreground">{visibleEntries.length} of {data.entries.length} journal entries{filtered ? ` · Filters: ${filters.search.trim() ? `“${filters.search.trim()}”` : ""}${filters.search.trim() && filters.status !== "ALL" ? ", " : ""}${filters.status !== "ALL" ? JOURNAL_STATUSES.find(status => status.value === filters.status)?.label : ""}` : " · All statuses"}</p> : null}
      {period?.status === "CLOSED" ? <InlineNotice tone="info">This period is closed. Entries and posting date are read-only.</InlineNotice> : null}
      {!journal && loading ? <HistorySkeleton label="Loading adjusting entries" columns={7} rows={4} /> : null}
      {journal.entries.length === 0 && !loading ? <EmptyState title={posting.loadError ? "Posting data unavailable" : "No adjusting entries queued"} description={posting.loadError ? "Retry loading Posting above." : "Queue applicable adjustments in Reconcile to review them here."} /> : null}
      {journal && journal.entries.length > 0 && data ? <>
        <div className="hidden overflow-x-auto lg:block">
          <Table>
            <TableHeader><TableRow><TableHead>Status</TableHead><TableHead>JE #</TableHead><TableHead>Date</TableHead><TableHead>Source / explanation</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>
              {visibleEntries.length === 0 ? <TableRow><TableCell colSpan={7}><EmptyState title="No journal entries match these filters" description="Clear the journal filters to see the whole period." /></TableCell></TableRow> : visibleEntries.map(entry => {
                const totals = entryTotals(entry);
                return <Fragment key={entry.key}>
                  <TableRow>
                    <TableCell><StatusBadge status={entry.status} label={postingStatus(entry)} tone={statusTone(entry.status)} /></TableCell>
                    <TableCell className="whitespace-nowrap"><p className="font-medium">{entry.workbenchNumber || entry.journalNumber || "Draft"}</p>{entry.workbenchNumber && entry.journalNumber ? <p className="text-xs text-muted-foreground">GL: {entry.journalNumber}</p> : null}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm">{entry.date ? displayDate(entry.date) : "Not set"}</TableCell>
                    <TableCell className="max-w-[420px]">{entryMeta(entry)}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{money(totals.debit.toFixed(2))}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{money(totals.credit.toFixed(2))}</TableCell>
                    <TableCell><div className="flex justify-end">{entryActions(entry)}</div></TableCell>
                  </TableRow>
                  {expanded.has(entry.key) ? <TableRow><TableCell colSpan={7} className="bg-muted/20">{linesTable(entry)}</TableCell></TableRow> : null}
                </Fragment>;
              })}
            </TableBody>
          </Table>
        </div>
        <ul className="divide-y divide-border lg:hidden">
          {visibleEntries.length === 0 ? <li><EmptyState title="No journal entries match these filters" description="Clear the journal filters to see the whole period." /></li> : visibleEntries.map(entry => {
            const totals = entryTotals(entry);
            return <li key={entry.key} className="space-y-3 py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><StatusBadge status={entry.status} label={postingStatus(entry)} tone={statusTone(entry.status)} /><p className="mt-1 text-sm font-medium">{entry.workbenchNumber || entry.journalNumber || "Draft"}</p><p className="text-xs text-muted-foreground">{entry.date ? displayDate(entry.date) : "Not set"}</p></div>
                <div className="text-right text-sm tabular-nums"><p>Dr {money(totals.debit.toFixed(2))}</p><p className="text-muted-foreground">Cr {money(totals.credit.toFixed(2))}</p></div>
              </div>
              {entryMeta(entry)}
              <div className="flex flex-wrap items-center justify-between gap-2">{entryActions(entry)}</div>
              {expanded.has(entry.key) ? linesTable(entry) : null}
            </li>;
          })}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3 text-sm">
          <p className="font-semibold">{filtered ? "Whole-period totals (before filters)" : "Totals of all displayed lines"}</p>
          <p className="tabular-nums">Debit {money(journal.totals.debit)} · Credit {money(journal.totals.credit)}</p>
        </div>
        <p className="text-xs text-muted-foreground">{JOURNAL_TOTALS_NOTE}</p>
      </> : null}
    </SectionCard>
  </section>;
}
