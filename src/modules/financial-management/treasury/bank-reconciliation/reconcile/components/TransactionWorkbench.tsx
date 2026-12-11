"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Download,
  Landmark,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Scale,
  Upload
} from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ReconciliationPeriod } from "../setup-types";
import { IMPORT_LAYOUTS, LINE_STATUS_LABELS, type ImportReport, type LifecycleInfo, type TransactionData, type TransactionFilter, type TransactionLine, type TransactionResult, type TransactionSide } from "../transaction-types";
import { deleteTransaction, downloadTransactionTemplate, getTransactions, importTransactions } from "../providers/bankReconciliationTransactionsApi";
import { refreshSetupLedger } from "../providers/bankReconciliationSetupApi";
import { autoMatchTransactions, matchTransactions, setAdjustmentQueue, unmatchTransactions, undoTransactionMatches } from "../providers/bankReconciliationTransactionsApi";
import { OffsetAccountChoice, LedgerTreatmentChoice, LineTreatment, MatchSelection, type Selection } from "./MatchingControls";
import { highlightedText, transactionMoney } from "../utils/transactionDisplay";
import { bankReconciliationRequestId } from "../utils/request-id";
import type { useReconcileDrafts } from "../hooks/useReconcileDrafts";
import { entryDirty } from "../utils/reconcileDrafts";
import { exportTime } from "../services/reconcileExport";
import { HistorySkeleton } from "./BankReconciliationSkeletons";
import { LedgerJournalDialog } from "./LedgerJournalDialog";
import { MetricCard, MetricGrid } from "../../components/ui/MetricCard";
import { SectionCard } from "../../components/ui/SectionCard";
import { StatusBadge, statusTone } from "../../components/ui/StatusBadge";
import { SearchInput } from "../../components/ui/FilterBar";
import { EmptyState, ErrorAlert, InlineNotice } from "../../components/ui/Feedback";
import { TablePager } from "../../components/ui/TablePager";
import { displayDate } from "../../components/ui/format";
import { toast } from "sonner";

type Drafts = ReturnType<typeof useReconcileDrafts>;
type ReadStatus = "idle" | "loading" | "ready" | "error";
type Run = <T extends { period: ReconciliationPeriod }>(command: (period: ReconciliationPeriod) => Promise<T>) => Promise<T>;

function Highlight({ value, query }: { value: string; query: string }) {
  return <>{highlightedText(value, query).map((part, i) => part.marked ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>)}</>;
}

function ImportResult({ report }: { report: ImportReport }) {
  const [page, setPage] = useState(1);
  return <div className="space-y-2 rounded-xl border bg-muted/20 p-3 text-sm" role="status">
    <p><strong>{report.imported} imported</strong> · {report.invalid} invalid · {report.duplicates} duplicates — {report.fileName}</p>
    {report.issues.length > 0 && <details><summary className="cursor-pointer">View skipped rows ({report.issues.length})</summary><ul className="my-2 max-h-64 space-y-1 overflow-y-auto">{report.issues.slice((page - 1) * 25, page * 25).map(issue => <li key={issue.row}>Row {issue.row}: {issue.kind === "DUPLICATE" ? "Duplicate. " : ""}{issue.message}</li>)}</ul><div className="flex items-center gap-2"><Button type="button" size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Previous issues</Button><span>Page {page} of {Math.ceil(report.issues.length / 25)}</span><Button type="button" size="sm" variant="outline" disabled={page * 25 >= report.issues.length} onClick={() => setPage(p => p + 1)}>Next issues</Button></div></details>}
    {report.imported === 0 && report.issues.length === 0 && <p>The sheet has no transactions under its header row.</p>}
  </div>;
}

type PaneProps = {
  side: TransactionSide; data?: TransactionData["bank"]; period: ReconciliationPeriod | null; query: string; busy: boolean;
  selected: TransactionLine[]; onToggle: (line: TransactionLine) => void;
  readStatus: ReadStatus; lifecycleInfo?: LifecycleInfo;
  drafts: Drafts; onSubmit: (side: TransactionSide) => Promise<void>;
  onPage: (page: number) => void; command: (operation: (p: ReconciliationPeriod) => Promise<TransactionResult>) => Promise<TransactionResult>;
  onRefresh: () => void;
};

function LineStatus({ line, query }: { line: TransactionLine; query: string }) {
  const label = line.lineState === "MATCHED" && line.matchLabel ? `Matched ${line.matchLabel}` : LINE_STATUS_LABELS[line.lineState];
  const detail = line.status.startsWith(label) ? line.status.slice(label.length).replace(/^[ ·]+/, "") : line.status;
  return <div className="flex flex-wrap items-center gap-2">
    <StatusBadge status={line.lineState} label={label} tone={statusTone(line.lineState)} />
    {detail ? <span className="text-xs text-muted-foreground"><Highlight value={detail} query={query} /></span> : null}
  </div>;
}

function LineMeta({ line, period, side, query }: { line: TransactionLine; period: ReconciliationPeriod | null; side: TransactionSide; query: string }) {
  const bank = side === "BANK";
  const lifecycle = line.origin === "LIFECYCLE";
  const originLabel = line.carriedFromPeriodId
    ? "Carried forward"
    : lifecycle
      ? line.sourceKey?.startsWith("CHECK:") ? "Synced from check lifecycle" : line.sourceKey?.startsWith("DEPOSIT:") ? "Synced from deposit lifecycle" : "Synced from lifecycle"
      : line.sourceKey ? "This period's GL" : line.treatment === "BOOK_ERROR" ? "Book correction" : line.origin === "IMPORT" ? "Excel import" : "Manual entry";
  return <div className="mt-1 space-y-1 text-xs text-muted-foreground">
    {line.offsetAccount ? <p className="truncate">
      {bank && line.matchId == null && line.treatment === "RECORD_IN_BOOKS" && line.needsAccount && "Saved offset (needs replacement) · "}
      <Highlight value={line.offsetAccount} query={query} />
    </p> : null}
    {!bank ? <div className="flex flex-wrap items-center gap-2">
      <span>{originLabel}</span>
      {line.sourceJournal?.journalNumber ? <span>{line.sourceJournal.journalNumber}</span> : null}
      {period && line.sourceKey && !lifecycle ? <LedgerJournalDialog key={period.lifecycle?.closureId || "open"} period={period} line={line} /> : null}
    </div> : null}
    {line.sourceVoidReview ? <p className="text-amber-700 dark:text-amber-400">Review void across period dates.</p> : null}
  </div>;
}

function LineActions({ line, side, expanded, onToggleExpanded, canDelete, locked, apply, setDeleteLine }: {
  line: TransactionLine;
  side: TransactionSide;
  expanded: boolean;
  onToggleExpanded: () => void;
  canDelete: boolean;
  locked: boolean;
  apply: (operation: (p: ReconciliationPeriod) => Promise<TransactionResult>) => Promise<void>;
  setDeleteLine: (line: TransactionLine | null) => void;
}) {
  const editable = line.canEditTreatment || line.canEditOffset;
  const name = line.reference || String(line.id);
  const hasMenu = line.canUnmatch || line.canUnqueueAdjustment || canDelete;
  return <div className="flex items-center justify-end gap-1">
    {editable ? <Button type="button" size="sm" variant="outline" disabled={locked} onClick={onToggleExpanded}>{expanded ? "Close" : line.canEditTreatment ? "Classify" : "Edit"}</Button> : null}
    {hasMenu ? <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`More actions for ${side.toLowerCase()} line ${name}`} disabled={locked}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {line.canUnmatch ? <DropdownMenuItem onSelect={() => { void apply(p => unmatchTransactions(p, line.matchId!)); }}>Unmatch {line.matchLabel}</DropdownMenuItem> : null}
        {line.canUnqueueAdjustment ? <DropdownMenuItem onSelect={() => { void apply(p => setAdjustmentQueue(p, side, line.id, false)); }}>Unqueue adjustment</DropdownMenuItem> : null}
        {canDelete ? <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteLine(line)}>Delete line</DropdownMenuItem> : null}
      </DropdownMenuContent>
    </DropdownMenu> : null}
  </div>;
}

function Pane({ side, data, period, query, busy, readStatus, lifecycleInfo, onPage, command, selected, onToggle, drafts, onSubmit, onRefresh }: PaneProps) {
  const bank = side === "BANK", title = bank ? "Bank statement" : "Books: Cash in Bank ledger", prefix = bank ? "Bank" : "Ledger";
  const fileInput = useRef<HTMLInputElement>(null), upload = useRef<{ file: File; requestId: string } | null>(null);
  const entry = drafts.entries[side], adding = entry.open, draft = entry.fields;
  const [error, setError] = useState(""), [report, setReport] = useState<ImportReport | null>(null), [retry, setRetry] = useState(false);
  const [deleteLine, setDeleteLine] = useState<TransactionLine | null>(null), [expandedLine, setExpandedLine] = useState<number | null>(null);
  const draftLocked = !period || period.status === "CLOSED" || busy, locked = draftLocked || readStatus !== "ready";
  const canDelete = (line: TransactionLine) => period?.status === "OPEN" && line.lineState === "UNMATCHED" && line.canDelete;
  const ledgerCheck = period?.ledgerCheck;
  const checked = ledgerCheck && ledgerCheck.state !== "NOT_AVAILABLE" ? ledgerCheck : null;

  async function template() {
    setError("");
    try {
      const blob = await downloadTransactionTemplate(side), url = URL.createObjectURL(blob), anchor = document.createElement("a");
      anchor.href = url; anchor.download = IMPORT_LAYOUTS[side].filename; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Template downloaded", { id: "bank-rec-reconcile", description: IMPORT_LAYOUTS[side].filename });
    } catch (e) { const message = e instanceof Error ? e.message : "Unable to download the template."; setError(message); toast.error("Template download failed", { id: "bank-rec-reconcile-error", description: message, duration: 6000 }); }
  }
  async function submit() {
    setError("");
    const added = { ...draft };
    try { await onSubmit(side); toast.success(`${bank ? "Bank" : "Ledger"} line added`, { id: "bank-rec-reconcile", description: `${added.reference || "Line"} · ${transactionMoney(added.amount, period?.currency || "PHP")}` }); }
    catch (e) { const message = e instanceof Error ? e.message : "Unable to add the line."; setError(message); toast.error("Could not add line", { id: "bank-rec-reconcile-error", description: message, duration: 6000 }); }
  }
  async function importFile() {
    const job = upload.current; if (!job) return;
    setError(""); setReport(null); setRetry(false);
    try {
      const result = await command(p => importTransactions(p, side, job.file, job.requestId)); const report = result.report!; setReport(report);
      const description = `${report.imported} imported · ${report.invalid} invalid · ${report.duplicates} duplicate(s)`;
      if (report.imported > 0 && !report.invalid && !report.duplicates) toast.success("Import complete", { id: "bank-rec-reconcile", description });
      else if (report.imported > 0) toast.warning("Import completed with rows to review", { id: "bank-rec-reconcile", description });
      else toast.error("Import failed", { id: "bank-rec-reconcile-error", description, duration: 6000 });
    }
    catch (e) { const message = e instanceof Error ? e.message : "The import result is unavailable. Retry this upload safely."; setError(message); setRetry(true); toast.error("Import failed", { id: "bank-rec-reconcile-error", description: message, duration: 6000 }); }
  }
  async function remove(id: number) {
    setError("");
    try {
      await command(p => deleteTransaction(p, side, id));
      toast.success("Line deleted", { id: "bank-rec-reconcile", description: `${bank ? "Bank" : "Ledger"} line removed.` });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unable to delete the line.";
      setError(`${message} Review the refreshed saved transactions before retrying.`);
      onRefresh();
      toast.error("Could not confirm deletion", { id: "bank-rec-reconcile-error", description: message, duration: 6000 });
    }
  }
  async function refreshLedger() {
    setError("");
    try {
      const result = await command(async p => ({ period: await refreshSetupLedger(p) }));
      const check = result.period.ledgerCheck;
      if (check?.state === "WARNING") toast.warning("Review the ledger feed", { id: "bank-rec-reconcile", description: check.message });
      else toast.success("Ledger refreshed", { id: "bank-rec-reconcile", description: check?.message });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unable to refresh the ledger.";
      setError(message);
      toast.error("Ledger refresh failed", { id: "bank-rec-reconcile-error", description: message, duration: 6000 });
    }
  }
  async function apply(operation: (p: ReconciliationPeriod) => Promise<TransactionResult>) {
    setError("");
    try { await command(operation); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to update the transaction."); }
  }
  const negativeDraft = draft.amount.trim().startsWith("-");
  const ledgerTreatment = draft.treatment ?? null;
  const bookErrorDraft = !bank && ledgerTreatment === "BOOK_ERROR";
  const pageCount = data ? Math.max(1, Math.ceil(data.filtered / data.pageSize)) : 1;
  const infoTotals = !bank && readStatus === "ready" && lifecycleInfo ? [
    ...(Number(lifecycleInfo.undepositedPreparedTotal) > 0 ? [`undeposited prepared deposits ${transactionMoney(lifecycleInfo.undepositedPreparedTotal, period?.currency || "PHP")}`] : []),
    ...(Number(lifecycleInfo.unreleasedChecksTotal) > 0 ? [`unreleased checks ${transactionMoney(lifecycleInfo.unreleasedChecksTotal, period?.currency || "PHP")}`] : [])
  ] : [];
  const agingChips = !bank && readStatus === "ready" ? (lifecycleInfo?.outstandingCheckAging ?? []).filter(bucket => bucket.count > 0) : [];
  const undepositedItems = !bank && readStatus === "ready" ? (lifecycleInfo?.undepositedItems ?? []) : [];
  const unreleasedItems = !bank && readStatus === "ready" ? (lifecycleInfo?.unreleasedItems ?? []) : [];

  const actions = <div className="flex flex-wrap gap-2">
    <Button type="button" size="sm" variant="outline" disabled={draftLocked} onClick={() => drafts.openEntry(side, !adding)}><Plus className="mr-1 h-4 w-4" />{adding ? "Close entry" : "Add line"}</Button>
    <Button type="button" size="sm" variant="outline" onClick={() => { void template(); }}><Download className="mr-1 h-4 w-4" />Template</Button>
    <Button type="button" size="sm" variant="outline" disabled={locked} onClick={() => fileInput.current?.click()}><Upload className="mr-1 h-4 w-4" />Import Excel</Button>
    <input ref={fileInput} aria-label={`${prefix} Excel file`} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" disabled={locked} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) { upload.current = { file, requestId: bankReconciliationRequestId() }; void importFile(); } }} />
  </div>;

  return <SectionCard
    ariaLabel={`${prefix} transactions`}
    accent={bank ? "blue" : "emerald"}
    title={title}
    description={data ? `Showing ${data.filtered} of ${data.total} lines · ${transactionMoney(data.net, period?.currency || "PHP")} net` : undefined}
    actions={actions}
    bodyClassName="p-0"
    className="min-w-0"
  >
    <div className="space-y-3 px-4 py-3">
      {entryDirty(entry) && <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><p>{prefix} entry not added{!adding ? " · Reopen Add line to continue editing" : ""}.</p><Button type="button" size="sm" variant="ghost" disabled={draftLocked} aria-label={`Discard ${prefix.toLowerCase()} entry draft`} onClick={() => drafts.discardEntry(side)}>Discard draft</Button></div>}
      {entry.uncertain && <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/60 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30"><p>The earlier add result is unconfirmed. Review the refreshed saved lines before retrying, or discard this entry draft if it was already added.</p><Button type="button" variant="outline" size="sm" disabled={draftLocked} onClick={() => { setError(""); void drafts.reviewEntry(side).catch(e => setError(e.message)); }}>Review saved {prefix.toLowerCase()} lines</Button>{entry.reviewed && <Button type="button" variant="outline" size="sm" disabled={draftLocked} onClick={() => drafts.allowRetry(side)}>I reviewed the saved lines; allow retry</Button>}</div>}
      {!bank ? <>
        <div className="flex flex-wrap items-center gap-3"><Button type="button" size="sm" variant="outline" disabled={locked || Boolean(period?.ledgerBlockers.length)} onClick={() => { void refreshLedger(); }}><RefreshCw className="mr-1 h-4 w-4" />Refresh ledger</Button>{period?.ledgerAsOf && <span className="text-xs text-muted-foreground">Last refreshed: {exportTime(period.ledgerAsOf)}</span>}</div>
        {readStatus === "ready" && checked && checked.fallbackLines > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">Review {checked.fallbackLines} manual or imported lines without a confirmed GL match. They are excluded from the completeness check.</p>}
        {infoTotals.length > 0 ? <p className="text-xs text-muted-foreground">Info only, not in balances: {infoTotals.join(" · ")}</p> : null}
        {agingChips.length > 0 ? <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"><span>Outstanding checks by age:</span>{agingChips.map(bucket => <span key={bucket.label} className="rounded-full border border-border px-2 py-0.5 tabular-nums">{bucket.label}: {bucket.count}</span>)}</div> : null}
        {undepositedItems.length > 0 ? <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="Undeposited prepared deposits">{undepositedItems.map((item, index) => <li key={`${item.depositNo}-${item.depositDate}-${index}`}>{item.depositNo || "Deposit"} · {displayDate(item.depositDate)} · <span className="tabular-nums">{transactionMoney(item.cashAmount, period?.currency || "PHP")}</span></li>)}</ul> : null}
        {unreleasedItems.length > 0 ? <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="Unreleased checks">{unreleasedItems.map((item, index) => <li key={`${item.checkNo}-${item.checkDate}-${index}`}>{item.checkNo || "Check"}{item.disbursementDocNo ? ` · ${item.disbursementDocNo}` : ""} · {displayDate(item.checkDate)} · <span className="tabular-nums">{transactionMoney(item.amount, period?.currency || "PHP")}</span></li>)}</ul> : null}
      </> : null}
    </div>
    {adding && <form className="mx-4 mb-3 grid gap-3 rounded-xl bg-muted/30 p-3 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {([["date", "Date"], ["reference", "Reference"], ["description", "Description"], ["amount", "Amount (+ in / − out)"]] as const).map(([field, label]) => <label key={field} className="space-y-1.5 text-xs"><span className="text-[11px] uppercase tracking-wide text-muted-foreground">{field === "amount" && bookErrorDraft ? "Cash correction (+ increase / − decrease)" : label}</span><Input aria-label={`${prefix} line ${field}`} type={field === "date" ? "date" : "text"} inputMode={field === "amount" ? "decimal" : undefined} maxLength={field === "reference" ? 255 : field === "description" ? 1000 : undefined} value={draft[field]} disabled={draftLocked || entry.uncertain} onChange={e => {
        const value = e.target.value;
        if (!bank && field === "amount" && value.trim().startsWith("-") !== negativeDraft) {
          drafts.changeEntry(side, { amount: value, treatment: bookErrorDraft ? "BOOK_ERROR" : undefined, offsetAccount: null });
        } else drafts.changeEntry(side, { [field]: value });
      }} /></label>)}
      {!bank && <LedgerTreatmentChoice label="Ledger line treatment" value={ledgerTreatment} negative={negativeDraft} disabled={draftLocked || entry.uncertain} onChange={treatment => drafts.changeEntry(side, { treatment: treatment ?? undefined, offsetAccount: null })} />}
      {bookErrorDraft && period && <OffsetAccountChoice label="Ledger line offset account" selected={draft.offsetAccount ?? null} period={period} disabled={draftLocked || entry.uncertain} normalSide={negativeDraft ? "DEBIT" : "CREDIT"} onChange={offsetAccount => drafts.changeEntry(side, { offsetAccount })} />}
      <Button type="submit" size="sm" disabled={locked || entry.uncertain || bookErrorDraft && !draft.offsetAccount} className="justify-self-start">Add {bank ? "bank" : "ledger"} line</Button>
    </form>}
    {error ? <div className="mx-4 mb-3"><ErrorAlert title="Transaction update failed" message={error} onRetry={retry ? () => { void importFile(); } : undefined} retryLabel="Retry this upload" /></div> : null}
    {report ? <div className="mx-4 mb-3"><ImportResult key={report.id} report={report} /></div> : null}
    {readStatus === "loading" && !data ? <div className="px-4 pb-4"><HistorySkeleton label={`Loading ${prefix.toLowerCase()} transactions`} columns={6} rows={4} /></div> : data?.items.length ? <>
      <div className="hidden overflow-x-auto lg:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"><span className="sr-only">Select</span></TableHead>
              <TableHead className="w-28">Date</TableHead>
              <TableHead>Reference / description</TableHead>
              <TableHead className="w-32 text-right">Amount</TableHead>
              <TableHead className="w-48">Status</TableHead>
              <TableHead className="w-28 text-right"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map(line => {
              const expanded = expandedLine === line.id;
              return <Fragment key={line.id}>
                <TableRow className={selected.some(item => item.id === line.id) ? "bg-primary/5" : undefined}>
                  <TableCell><input type="checkbox" className="size-4" aria-label={`Select ${prefix.toLowerCase()} line ${line.reference || line.id}`} checked={selected.some(item => item.id === line.id)} disabled={locked || !line.canMatch} onChange={() => onToggle(line)} /></TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{displayDate(line.date)}</TableCell>
                  <TableCell className="max-w-[420px]">
                    <p className="truncate font-medium"><Highlight value={line.reference || `Line #${line.id}`} query={query} /></p>
                    <p className="truncate text-xs text-muted-foreground"><Highlight value={line.description} query={query} /></p>
                    <LineMeta line={line} period={period} side={side} query={query} />
                  </TableCell>
                  <TableCell className={`whitespace-nowrap text-right text-sm tabular-nums ${line.amount.startsWith("-") ? "" : "text-emerald-700 dark:text-emerald-400"}`}><Highlight value={transactionMoney(line.amount, period?.currency || "PHP")} query={query} /></TableCell>
                  <TableCell><LineStatus line={line} query={query} /></TableCell>
                  <TableCell className="text-right"><LineActions line={line} side={side} expanded={expanded} onToggleExpanded={() => setExpandedLine(expanded ? null : line.id)} canDelete={canDelete(line)} locked={locked} apply={apply} setDeleteLine={setDeleteLine} /></TableCell>
                </TableRow>
                {expanded ? <TableRow><TableCell colSpan={6} className="bg-muted/20"><LineTreatment line={line} side={side} period={period!} busy={locked} command={command} onError={setError} /></TableCell></TableRow> : null}
              </Fragment>;
            })}
          </TableBody>
        </Table>
      </div>
      <ul className="divide-y divide-border lg:hidden">
        {data.items.map(line => {
          const expanded = expandedLine === line.id;
          return <li key={line.id} className={selected.some(item => item.id === line.id) ? "bg-primary/5 p-4" : "p-4"}>
            <div className="flex items-start gap-3">
              <input type="checkbox" className="mt-1 size-4" aria-label={`Select ${prefix.toLowerCase()} line ${line.reference || line.id}`} checked={selected.some(item => item.id === line.id)} disabled={locked || !line.canMatch} onChange={() => onToggle(line)} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium"><Highlight value={line.reference || `Line #${line.id}`} query={query} /></p>
                    <p className="text-xs text-muted-foreground">{displayDate(line.date)}</p>
                  </div>
                  <p className={`whitespace-nowrap text-sm font-medium tabular-nums ${line.amount.startsWith("-") ? "" : "text-emerald-700 dark:text-emerald-400"}`}>{transactionMoney(line.amount, period?.currency || "PHP")}</p>
                </div>
                <p className="break-words text-sm"><Highlight value={line.description} query={query} /></p>
                <LineMeta line={line} period={period} side={side} query={query} />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <LineStatus line={line} query={query} />
                  <LineActions line={line} side={side} expanded={expanded} onToggleExpanded={() => setExpandedLine(expanded ? null : line.id)} canDelete={canDelete(line)} locked={locked} apply={apply} setDeleteLine={setDeleteLine} />
                </div>
                {expanded ? <div className="pt-2"><LineTreatment line={line} side={side} period={period!} busy={locked} command={command} onError={setError} /></div> : null}
              </div>
            </div>
          </li>;
        })}
      </ul>
      <div className="px-4 pb-3"><TablePager page={data.page} pageCount={pageCount} total={data.filtered} pageSize={data.pageSize} onPageChange={onPage} isLoading={readStatus === "loading"} /></div>
    </> : <EmptyState
      title={!period ? "Select a bank account to begin" : readStatus === "error" ? `${prefix} transactions unavailable` : query ? "No lines match this search" : data?.total ? "No lines in this view" : bank ? "No bank statement lines yet" : checked?.state === "AGREES" ? "No posted GL lines for this period" : "Refresh the ledger to load posted cash lines"}
      description={!period ? undefined : readStatus === "error" ? "Retry transactions above." : data?.total ? "Clear the search or switch the status filter." : bank ? "Add or import the lines from your bank statement." : checked?.state === "AGREES" ? "The ledger feed agrees; carried items will appear here when present." : "Use the Ledger Excel template if the feed is unavailable."}
      action={readStatus === "error" ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRefresh}>Retry transactions</Button> : undefined}
    />}
    <AlertDialog open={Boolean(deleteLine)} onOpenChange={open => { if (!open) setDeleteLine(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete {bank ? "bank" : "Books"} line?</AlertDialogTitle>
          <AlertDialogDescription>{deleteLine && `${deleteLine.reference || `Line #${deleteLine.id}`} · ${transactionMoney(deleteLine.amount, period?.currency || "PHP")}. This permanently removes the staging line.`}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={locked || !deleteLine || !canDelete(deleteLine)} onClick={() => { if (deleteLine) void remove(deleteLine.id); setDeleteLine(null); }}>Delete line</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </SectionCard>;
}

export function TransactionWorkbench({ period, run, busy, setBusy, drafts, onReadReady }: { period: ReconciliationPeriod | null; run: Run; busy: boolean; setBusy: (busy: boolean) => void; drafts: Drafts; onReadReady: (ready: boolean) => void }) {
  const [filter, setFilter] = useState<TransactionFilter>("ALL"), [query, setQuery] = useState("");
  const [bankPage, setBankPage] = useState(1), [ledgerPage, setLedgerPage] = useState(1), [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0), [read, setRead] = useState<{ key: string; data: TransactionData | null; error: string } | null>(null);
  const refreshTransactions = () => setAttempt(value => value + 1);
  const id = period?.id, version = period?.version, closureId = period?.lifecycle?.closureId;
  const readKey = JSON.stringify([id, version, closureId, filter, query, bankPage, ledgerPage, attempt]);
  const result = read?.key === readKey ? read : null, current = result?.data || null;
  const readStatus: ReadStatus = !id ? "idle" : !result ? "loading" : result.error ? "error" : "ready";
  const loading = readStatus === "loading";
  useEffect(() => { onReadReady(readStatus === "ready"); }, [onReadReady, readStatus]);
  const [selection, setSelection] = useState<Selection>({ BANK: [], LEDGER: [] }), [message, setMessage] = useState("");
  useEffect(() => { setSelection({ BANK: [], LEDGER: [] }); }, [period?.id, period?.version, period?.lifecycle?.closureId]);
  useEffect(() => { setMessage(""); setError(""); }, [period?.id, period?.lifecycle?.closureId]);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const timer = setTimeout(() => { getTransactions(id, filter, query, bankPage, ledgerPage, closureId, controller.signal)
      .then(data => { if (!controller.signal.aborted) setRead({ key: readKey, data, error: "" }); })
      .catch(e => { if (!controller.signal.aborted) setRead({ key: readKey, data: null, error: e.message }); }); }, 200);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, version, closureId, filter, query, bankPage, ledgerPage, readKey]);
  async function command(operation: (p: ReconciliationPeriod) => Promise<TransactionResult>) {
    if (!current) throw new Error("Load the current transactions before making changes.");
    setBusy(true);
    try { const result = await run(operation); setBankPage(1); setLedgerPage(1); setSelection({ BANK: [], LEDGER: [] }); return result; }
    finally { setBusy(false); }
  }
  function toggle(side: TransactionSide, line: TransactionLine) {
    if (!current) return;
    setSelection(previous => ({ ...previous, [side]: previous[side].some(item => item.id === line.id) ? previous[side].filter(item => item.id !== line.id) : [...previous[side], line] }));
  }
  async function submit(side: TransactionSide) { if (!current) throw new Error("Load the current transactions before adding a line."); await drafts.submitEntry(side); setBankPage(1); setLedgerPage(1); }
  async function perform(operation: (p: ReconciliationPeriod) => Promise<TransactionResult>) {
    setError(""); setMessage("");
    try {
      const result = await command(operation);
      if (result.autoMatch) {
        const report = result.autoMatch;
        const message = `Matched ${report.groups} groups: ${report.passes.pass1} by reference, ${report.passes.pass2} by date, ${report.passes.bankToLedger + report.passes.ledgerToBank} grouped. ${report.ambiguousLines} ambiguous lines remain for review.${report.deferredLines ? ` Pass 3 reached its search limit; no groups from that pass were applied. Review ${report.deferredLines} deferred lines manually.` : ""}`;
        setMessage(message); toast.success("Auto-match complete", { id: "bank-rec-reconcile", description: `${report.groups} group(s) matched; ${report.ambiguousLines} ambiguous; ${report.deferredLines ?? 0} deferred.` });
      } else if (result.undone !== undefined) {
        const message = `${result.undone} matches undone; ${result.locked || 0} posted matches kept.`;
        setMessage(message); toast.success("Matches undone", { id: "bank-rec-reconcile", description: `${result.undone} match(es) undone; ${result.locked || 0} locked retained.` });
      } else if (result.matches?.length) {
        const labels = result.matches.map(match => match.label).join(", "), message = `Matched ${labels}.`;
        setMessage(message); toast.success(result.matches.length > 1 ? "Matches created" : "Match created", { id: "bank-rec-reconcile", description: `Match labels: ${labels}.` });
      }
    } catch (e) { const message = e instanceof Error ? e.message : "Unable to update matches."; setError(message); toast.error("Reconciliation update failed", { id: "bank-rec-reconcile-error", description: message, duration: 6000 }); }
  }
  const summary = current?.reconciliation;
  const currency = period?.currency || "PHP";
  const money = (value: string | null | undefined) => value == null ? loading ? "Loading…" : "Unavailable" : transactionMoney(value, currency);
  const differenceTone = summary?.status === "RECONCILED" ? "success" : summary?.status === "UNRECONCILED" ? "danger" : "warning";
  const statusToneValue = summary?.status === "RECONCILED" ? "success" : summary?.status === "UNRECONCILED" ? "danger" : summary?.status === "BALANCED_NEEDS_ACCOUNT" ? "warning" : "neutral";
  const statusCounts = current?.statusCounts;
  const filters: { value: TransactionFilter; label: string; count?: number }[] = [
    { value: "ALL", label: "All", count: current?.counts.all },
    { value: "UNMATCHED", label: "Unmatched", count: statusCounts?.UNMATCHED },
    { value: "CLASSIFIED", label: "Reconciling Items", count: statusCounts?.CLASSIFIED },
    { value: "MATCHED", label: "Matched", count: statusCounts?.MATCHED },
    { value: "RECONCILED", label: "Reconciled", count: statusCounts?.RECONCILED }
  ];

  return <section aria-label="Reconciliation transactions" className="space-y-4" aria-busy={loading}>
    <MetricGrid>
      <MetricCard label="Adjusted bank balance" value={money(summary?.adjustedBankBalance)} icon={Landmark} tone="info" sub={summary ? `${summary.unmatchedCount ?? 0} unmatched line(s)` : "Complete setup to calculate"} />
      <MetricCard label="Adjusted book balance" value={money(summary?.adjustedBookBalance)} icon={BookOpen} tone="info" sub={summary ? `${summary.adjustmentCount} adjustment(s)` : "Complete setup to calculate"} />
      <MetricCard label="Difference" value={money(summary?.difference)} icon={Scale} tone={differenceTone} sub={summary ? `${summary.unpostedCount} adjustment(s) still to post` : "Complete setup to calculate"} />
      <MetricCard label="Status" value={summary?.statusLabel || "Complete setup"} icon={CheckCircle2} tone={statusToneValue} sub={summary ? `${summary.matchedLines} of ${summary.totalLines} lines matched` : "Save the setup and load the ledger"} />
    </MetricGrid>

    <SectionCard
      title="Match transactions"
      description="Select corresponding lines on both sides and choose Match. For lines awaiting a counterpart, save a reconciling treatment, then queue it when it is ready for Posting."
      actions={<div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!current || period?.status === "CLOSED" || busy} onClick={() => { void perform(autoMatchTransactions); }}>Auto-match</Button>
        <Button type="button" variant="outline" disabled={!current?.canUndoMatches || period?.status === "CLOSED" || busy} onClick={() => { void perform(undoTransactionMatches); }}>Undo unposted matches</Button>
      </div>}
      bodyClassName="space-y-4"
    >
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5">
          <Label htmlFor="transaction-search" className="text-[11px] uppercase tracking-wide text-muted-foreground">Search</Label>
          <SearchInput id="transaction-search" ariaLabel="Search transactions" placeholder="Date, reference, description, status or amount…" className="w-full sm:max-w-md" maxLength={200} value={query} onChange={value => { setQuery(value); setBankPage(1); setLedgerPage(1); }} />
        </div>
        <div className="max-w-full overflow-x-auto">
          <Tabs value={filter} onValueChange={value => { setFilter(value as TransactionFilter); setBankPage(1); setLedgerPage(1); }}>
            <TabsList className="w-max">
              {filters.map(item => <TabsTrigger key={item.value} value={item.value}>{item.label} ({item.count ?? "—"})</TabsTrigger>)}
            </TabsList>
          </Tabs>
        </div>
      </div>
      {loading ? <p role="status" className="text-sm text-muted-foreground">Loading transactions…</p> : null}
      {readStatus === "error" ? <ErrorAlert title="Could not load transactions" message={result?.error} onRetry={refreshTransactions} /> : null}
      {message ? <InlineNotice tone="success">{message}</InlineNotice> : null}
      {period?.status === "CLOSED" ? <InlineNotice tone="info">This period is closed. Transactions are read-only.</InlineNotice> : null}
      {error ? <ErrorAlert title="Reconciliation update failed" message={error} /> : null}
    </SectionCard>

    <div className="grid gap-4 2xl:grid-cols-2">
      <Pane key={`bank-${period?.id || 0}`} side="BANK" data={current?.bank} period={period} query={query} busy={busy} readStatus={readStatus} onPage={setBankPage} command={command} selected={selection.BANK} onToggle={line => toggle("BANK", line)} drafts={drafts} onSubmit={submit} onRefresh={refreshTransactions} />
      <Pane key={`ledger-${period?.id || 0}`} side="LEDGER" data={current?.ledger} period={period} query={query} busy={busy} readStatus={readStatus} lifecycleInfo={current?.lifecycleInfo} onPage={setLedgerPage} command={command} selected={selection.LEDGER} onToggle={line => toggle("LEDGER", line)} drafts={drafts} onSubmit={submit} onRefresh={refreshTransactions} />
    </div>
    {period && selection.BANK.length + selection.LEDGER.length > 0 ? <MatchSelection key={`${selection.BANK.map(line => line.id).join(",")}|${selection.LEDGER.map(line => line.id).join(",")}`} selected={selection} period={period} busy={busy || !current} hidden={!current} onClear={() => setSelection({ BANK: [], LEDGER: [] })} onMatch={(kind, account) => { void perform(p => matchTransactions(p, selection.BANK.map(line => line.id), selection.LEDGER.map(line => line.id), kind, account)); }} /> : null}
  </section>;
}
