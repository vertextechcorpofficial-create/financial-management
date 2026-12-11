"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronsUpDown, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getBankBranches, getBankReconciliationContext, getBankReconciliationReference } from "./providers/bankReconciliationReferencesApi";
import { usePeriodSetup } from "./hooks/usePeriodSetup";
import { ReferenceChoice } from "./components/ReferenceChoice";
import { CreateReferenceDialog } from "./components/CreateReferenceDialog";
import { TransactionWorkbench } from "./components/TransactionWorkbench";
import { ReconcileExports } from "./components/ReconcileExports";
import type { BankBranchReference, CompanyReference } from "../reference-types";
import { PeriodHistoryChoice } from "./components/PeriodHistoryChoice";
import { PeriodLifecycle } from "./components/PeriodLifecycle";
import { useReconcileDrafts } from "./hooks/useReconcileDrafts";
import { ReconcileDraftDialogs } from "./components/ReconcileDraftDialogs";
import { formatAmountInput, transactionMoney } from "./utils/transactionDisplay";
import { SetupSkeleton } from "./components/BankReconciliationSkeletons";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { InlineNotice } from "../components/ui/Feedback";

function BankBranchChoice({ selected, companyId, disabled, onSelect }: { selected: BankBranchReference | null; companyId?: number; disabled?: boolean; onSelect: (group: BankBranchReference) => void }) {
  const cache = useRef(new Map<number, { items: BankBranchReference[]; expiresAt: number }>());
  const [open, setOpen] = useState(false), [search, setSearch] = useState(""), [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ companyId: number; items: BankBranchReference[]; error?: string }>();
  useEffect(() => {
    if (!companyId) return;
    const cached = cache.current.get(companyId);
    if (cached && cached.expiresAt > Date.now()) {
      setResult({ companyId, items: cached.items });
      return;
    }
    const controller = new AbortController();
    setResult(undefined);
    getBankBranches(companyId, controller.signal).then(({ items }) => {
      if (controller.signal.aborted) return;
      cache.current.set(companyId, { items, expiresAt: Date.now() + 300_000 });
      setResult({ companyId, items });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ companyId, items: [], error: error.message });
    });
    return () => controller.abort();
  }, [companyId, attempt]);
  const current = companyId != null && result?.companyId === companyId ? result : undefined;
  const loading = !current, error = current?.error;
  const terms = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = (current?.items ?? []).filter(({ bankName, branch }) => {
    const label = `${bankName} ${branch}`.toLowerCase();
    return terms.every(term => label.includes(term));
  });
  const groups = matches.slice((page - 1) * 25, page * 25);
  function onOpenChange(value: boolean) {
    setOpen(value);
    if (!value) return;
    setSearch("");
    setPage(1);
    if (current && !error) setAttempt(previous => previous + 1);
  }
  return <Popover open={open} onOpenChange={onOpenChange} modal>
    <PopoverTrigger asChild><Button type="button" variant="outline" id="reconcile-bank-branch" role="combobox" aria-label="Bank and branch" aria-expanded={open} title={selected ? [selected.bankName.trim(), selected.branch.trim()].filter(Boolean).join(" · ") : undefined} disabled={disabled || !companyId} className="w-full min-w-0 justify-between font-normal"><span className={`min-w-0 flex-1 truncate text-left ${!selected ? "text-muted-foreground" : ""}`}>{selected ? `${selected.bankName.trim()} · ${selected.branch.trim()}` : "Select bank and branch"}</span><ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" /></Button></PopoverTrigger>
    <PopoverContent align="start" className="w-[max(22rem,var(--radix-popover-trigger-width))] max-w-[calc(100vw-2rem)] p-0">
      <Command shouldFilter={false}><CommandInput aria-label="Search bank and branch" placeholder="Search bank or branch..." value={search} onValueChange={value => { setSearch(value); setPage(1); }} />
        <CommandList className="max-h-64 overflow-y-auto overscroll-contain"><CommandEmpty>{loading ? "Loading bank branches..." : error || "No matching bank or branch."}</CommandEmpty>
          {!loading && !error && <CommandGroup>{groups.map(group => <CommandItem key={JSON.stringify(group)} value={JSON.stringify(group)} className="items-start whitespace-normal py-2" onSelect={() => { onSelect(group); onOpenChange(false); }}><Check className={`mr-2 mt-0.5 size-4 shrink-0 ${selected?.bankName === group.bankName && selected?.branch === group.branch ? "opacity-100" : "opacity-0"}`} /><span className="min-w-0 whitespace-normal break-words">{group.bankName.trim()} · {group.branch.trim()}</span></CommandItem>)}</CommandGroup>}
        </CommandList>
        <div className="flex items-center justify-between gap-2 border-t p-2"><div className="flex shrink-0 items-center gap-2 whitespace-nowrap"><Button type="button" size="sm" variant="outline" disabled={loading || page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-xs">Page {page}</span><Button type="button" size="sm" variant="outline" disabled={loading || page * 25 >= matches.length} onClick={() => setPage(page + 1)}>Next</Button></div></div>
        {error && <Button type="button" size="sm" variant="outline" className="m-2" onClick={() => { setResult(undefined); setAttempt(previous => previous + 1); }}>Retry bank branches</Button>}
      </Command>
    </PopoverContent>
  </Popover>;
}

function money(value: string | null | undefined, currency: string) {
  if (value == null) return "Unavailable";
  return transactionMoney(value, currency);
}

export default function BankReconciliationSetupModule() {
  const setup = usePeriodSetup();
  const { setError } = setup;
  const [authorized, setAuthorized] = useState(false), [accessError, setAccessError] = useState("");
  const [actorId, setActorId] = useState<number | null>(null);
  const [company, setCompany] = useState<CompanyReference | null>(null), [group, setGroup] = useState<BankBranchReference | null>(null);
  const [creatingCompany, setCreatingCompany] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [transactionsReady, setTransactionsReady] = useState(false);
  const drafts = useReconcileDrafts(actorId, setup, transactionsReady), editorLocked = drafts.busy || Boolean(setup.bank && !drafts.ready);
  const period = setup.period, bank = setup.bank, draft = setup.draft, closed = period?.status === "CLOSED";
  const selectedBankId = bank?.id, selectedBankName = bank?.bankName, selectedBranch = bank?.branch;
  const nextMonth = period?.lifecycle?.nextAllowedMonth;
  const openingCarried = period?.lifecycle?.previousPeriodId != null;
  const lastDay = nextMonth ? new Date(Date.UTC(Number(nextMonth.slice(0, 4)), Number(nextMonth.slice(5, 7)), 0)).toISOString().slice(0, 10) : undefined;
  useEffect(() => {
    getBankReconciliationContext().then(context => {
      if (!context.workspaces.some(item => item.key === "reconcile")) throw new Error("Reconcile module access is required.");
      setActorId(context.actor.id);
      setAuthorized(true);
    }).catch(e => setAccessError(e.message));
  }, []);
  useEffect(() => {
    if (!draft?.companyId) return;
    if (closed && bank?.company) { setCompany(bank.company); return; }
    getBankReconciliationReference("companies", draft.companyId).then(setCompany).catch(e => setError(e.message));
  }, [draft?.companyId, setError, closed, bank?.company]);
  useEffect(() => {
    if (selectedBankId) setGroup({ bankName: selectedBankName || "", branch: selectedBranch || "" });
  }, [selectedBankId, selectedBankName, selectedBranch]);
  if (accessError) return <p role="alert" className="rounded-lg border border-destructive p-4 text-sm text-destructive">{accessError}</p>;
  if (!authorized) return <SetupSkeleton label="Loading reconciliation setup" />;

  async function selectCompany(selected: CompanyReference) {
    if (bank?.companyId != null && bank.companyId !== selected.id) {
      setBusy(true);
      try { await setup.save(); setup.clear(); setGroup(null); setCompany(selected); }
      catch (e) { setup.setError(e instanceof Error ? e.message : "Save the current setup first."); }
      finally { setBusy(false); }
    } else { setCompany(selected); drafts.changeSetup({ companyId: selected.id }); }
  }
  const recoveryDisabled = busy || lifecycleBusy || setup.loading || setup.saving || editorLocked;
  return <section className="mx-auto w-full max-w-[1600px] space-y-6">
    <PageHeader
      icon={Scale}
      title="Reconcile"
      description="Compare bank statement lines with the Cash in Bank ledger. Add transactions, import templates, or refresh posted ledger lines."
      actions={<>
        <PeriodHistoryChoice triggerLabel="Period" period={period} disabled={busy || lifecycleBusy || setup.loading || drafts.busy}
          onSelect={async (id, closureId) => { drafts.requestAction(() => setup.selectPeriod(id, closureId)); }} />
        <ReconcileExports key={bank?.id || 0} ready={Boolean(draft)} busy={busy || lifecycleBusy || setup.loading || editorLocked} setBusy={setBusy} run={setup.run} />
      </>}
    />
    <ReconcileDraftDialogs drafts={drafts} />
    {period && <PeriodLifecycle key={period.id} period={period} workspace="reconcile" disabled={busy || setup.loading} onBusy={setLifecycleBusy} onDone={setup.selectPeriod} before={setup.save} />}
    <fieldset disabled={lifecycleBusy || editorLocked} aria-label="Period setup" className="space-y-5 rounded-2xl border border-border/50 bg-card p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Period setup</h2>
          <p className="text-xs text-muted-foreground">Choose the bank account and enter the statement balances for this period.</p>
        </div>
        {period ? <StatusBadge status={period.status} label={closed ? "Closed" : "Open"} tone={closed ? "neutral" : "info"} /> : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <ReferenceChoice label="Entity" resource="companies" selected={company} disabled={setup.loading || busy || closed} onSelect={item => { const selected = item as CompanyReference; if (bank?.companyId != null && bank.companyId !== selected.id) drafts.requestAction(() => selectCompany(selected)); else void selectCompany(selected); }} onAdd={() => setCreatingCompany(true)} />
        <div className="min-w-0 space-y-2"><label htmlFor="reconcile-bank-branch" className="text-sm font-medium">Bank and branch</label><BankBranchChoice selected={group} companyId={closed ? undefined : company?.id} disabled={setup.loading || busy || closed} onSelect={setGroup} /></div>
        <ReferenceChoice label="Bank account" resource="bank-accounts" selected={bank} companyId={closed ? undefined : company?.id} bankGroup={!closed && group ? group : undefined} disabled={setup.loading || busy} onSelect={item => drafts.requestAction(() => setup.selectBank(item.id, company?.id ?? null))} />
        <label className="space-y-2 text-sm"><span className="font-medium">Currency</span><Input aria-label="Currency" value={draft?.currency || "PHP"} disabled /></label>
        <label className="space-y-2 text-sm"><span className="flex flex-wrap items-baseline justify-between gap-1"><span className="font-medium">Period ended</span>{period && <span className="text-xs text-muted-foreground">{closed ? "Closed" : "Open"}</span>}</span><Input type="date" aria-label="Period ended" min={nextMonth ? `${nextMonth}-01` : undefined} max={lastDay} value={draft?.periodEnd || ""} disabled={!draft || busy || setup.loading || closed} onChange={e => drafts.changeSetup({ periodEnd: e.target.value })} /></label>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="space-y-2 text-sm"><span className="font-medium">Statement opening balance</span><Input aria-label="Statement opening balance" inputMode="decimal" placeholder="Optional" value={draft?.statementOpening || ""} disabled={!draft || busy || closed || openingCarried} title={openingCarried ? "Carried from previous period ending balance" : undefined} onChange={e => drafts.changeSetup({ statementOpening: e.target.value })} onBlur={e => drafts.changeSetup({ statementOpening: formatAmountInput(e.currentTarget.value) })} />{openingCarried && draft?.statementOpening && <span className="block text-xs text-muted-foreground">Carried from previous period ending balance</span>}</label>
        <label className="space-y-2 text-sm"><span className="font-medium">Statement ending balance</span><Input aria-label="Statement ending balance" inputMode="decimal" value={draft?.statementEnding || ""} disabled={!draft || busy || closed} onChange={e => drafts.changeSetup({ statementEnding: e.target.value })} onBlur={e => drafts.changeSetup({ statementEnding: formatAmountInput(e.currentTarget.value) })} /></label>
        <label className="space-y-2 text-sm"><span className="font-medium">Ledger balance before adjustments</span><Input aria-label="Ledger balance before adjustments" disabled value={money(period?.ledgerBalance, draft?.currency || "PHP")} /></label>
      </div>
      {period && <>
        {period.ledgerBlockers.length > 0 ? <InlineNotice tone="warning" title="Ledger blockers">{period.ledgerBlockers.map(issue => <p key={issue}>{issue}</p>)}</InlineNotice> : null}
        {period.setupWarning ? <InlineNotice tone="warning" title="Setup warning">{period.setupWarning}</InlineNotice> : null}
        {period.statementCheck.state === "WARNING"
          ? <InlineNotice tone="warning" title="Statement check">{period.statementCheck.message}</InlineNotice>
          : <p className="text-sm text-muted-foreground">{period.statementCheck.message}</p>}
      </>}
      {period?.ledgerCheck && <div role="status" aria-label="Ledger completeness check" className={`space-y-1 rounded-xl border p-3 text-sm ${period.ledgerCheck.state === "WARNING" ? "border-amber-200 bg-amber-50/60 text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300" : "border-border/50 bg-muted/20 text-muted-foreground"}`}>
        <p>{period.ledgerCheck.message}</p>
        {period.ledgerCheck.state !== "NOT_AVAILABLE" && <p className="tabular-nums">
          Opening GL {money(period.ledgerCheck.openingBalance, period.currency)} + period GL activity {money(period.ledgerCheck.movement, period.currency)} = {money(period.ledgerCheck.calculated, period.currency)}
          {period.ledgerCheck.state === "WARNING" && <> · Difference (GL − Books) {money(period.ledgerCheck.difference, period.currency)} · {period.ledgerCheck.loadedLines} of {period.ledgerCheck.expectedLines} GL lines loaded</>}
        </p>}
      </div>}
      {setup.error && <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-destructive">{setup.error}</p>
        {setup.recovery === "retry-save" && <Button type="button" size="sm" variant="outline" disabled={recoveryDisabled}
          onClick={() => { void setup.save().catch(() => {}); }}>Retry save</Button>}
        {setup.recovery === "load-latest" && <Button type="button" size="sm" variant="outline" disabled={recoveryDisabled}
          onClick={() => drafts.requestAction(async () => {
            if (setup.getSnapshot().period === period) await setup.reload();
          })}>Load latest</Button>}
      </div>}
      <p role="status" className="text-xs text-muted-foreground">{setup.loading ? "Loading saved setup…" : setup.status || "Select a bank account to begin. Setup changes save automatically."}</p>
    </fieldset>
    <TransactionWorkbench period={period} run={setup.run} busy={busy || lifecycleBusy || setup.loading || editorLocked} setBusy={setBusy} drafts={drafts} onReadReady={setTransactionsReady} />
    <CreateReferenceDialog kind={creatingCompany ? "companies" : null} onClose={() => setCreatingCompany(false)}
      onCreated={(_, item) => drafts.requestAction(() => selectCompany(item as CompanyReference))} />
  </section>;
}
