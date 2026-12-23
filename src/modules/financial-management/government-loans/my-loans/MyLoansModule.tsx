"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";
import { AlertTriangle, Copy, FileText, HandCoins, MessageSquarePlus, Plus, SearchX, Wallet } from "lucide-react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { date, dateTime, peso } from "@/modules/financial-management/cooperative/members/format";
import { copyText } from "@/modules/financial-management/property-ledger/utils/clipboard";
import { DetailSkeleton, EmptyState, MetricButton, MetricCard, MetricCardsSkeleton, StatusChip, TableRowsSkeleton } from "./components/ui";
import { statusLabel } from "./components/status";
import { PostingDisputesModule, PostingProblemDialog } from "./components/PostingDisputesModule";
import { useRetainedLifecycleRead } from "./components/lifecycle-client";
import { CancelDraftDialog, RequestReview } from "./components/RequestReview";
import { employeeRequestApi } from "./components/request-api";
import type { AgencyChoice, EmployeeChoice, LoanRequest, RequestView } from "./components/types";
import type { listOwnLoanLedger, readOwnLoan } from "./server/loan-reports";

const RequestEditor = dynamic(() => import("./components/RequestEditor").then(module => module.RequestEditor), {
  ssr: false, loading: () => <DetailSkeleton />,
});

const endpoint = "/api/fm/government-loans/my-loans";
type History = Awaited<ReturnType<typeof readOwnLoan>>;
type Ledger = Awaited<ReturnType<typeof listOwnLoanLedger>>;
type LedgerRow = Ledger["rows"][number];
type HistoryDeduction = History["deductions"][number];
type LedgerTab = "active" | "in-progress" | "draft" | "closed" | "all";

const ledgerTabs: { key: LedgerTab; label: string }[] = [
  { key: "active", label: "Active / Enrolled" },
  { key: "in-progress", label: "In progress" },
  { key: "draft", label: "Drafts" },
  { key: "closed", label: "Completed / Closed" },
  { key: "all", label: "All" },
];

const tabKey = (value: string) => ledgerTabs.some(entry => entry.key === value) ? value as LedgerTab : "active";

const monthFormat = new Intl.DateTimeFormat("en-PH", { month: "short", year: "numeric", timeZone: "Asia/Manila" });
const monthLabel = (value: string) => monthFormat.format(new Date(value + "-01T00:00:00Z"));
const displayAmount = (value: string | null) => value === null ? "—" : peso(value);
const paidLabel = (row: LedgerRow) => row.counted === null || row.term === null ? "—" : `${row.counted} / ${row.term}`;
const rowStatus = (row: LedgerRow) => row.loanStatus ?? row.status;
/** A row is only a deduction record once Enrollment has produced a loan position. */
const rowAction = (row: LedgerRow) => row.loanStatus ? "View deductions" : row.status === "DRAFT" ? "Continue" : "Review";

const deductionLabels: Record<HistoryDeduction["status"], string> = {
  D: "Full deduction", P: "Partial deduction", F: "Not deducted", X: "Final pay",
  AWAITING: "Awaiting Payroll", NO_RESULT: "No result reported",
};
const refundLabels: Record<LedgerRow["refunds"][number]["state"], string> = {
  QUEUED: "Queued for Payroll", EXPORTED: "Sent to Payroll", ACKNOWLEDGED: "Acknowledged by Payroll",
  RETRYABLE: "Awaiting Payroll retry", REVERSING: "Reversal pending", PAID: "Paid", CANCELLED: "Cancelled",
};

function agencyTone(name: string) {
  const value = name.toLowerCase();
  if (value.includes("pag-ibig") || value.includes("hdmf")) return "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-300";
  if (value.includes("sss") || value.includes("social security")) return "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300";
  if (value.includes("bank")) return "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-300";
  return "text-muted-foreground";
}

function AgencyBadge({ name }: { name: string }) {
  return <Badge variant="outline" className={agencyTone(name)} title={name}>
    <span className="max-w-36 truncate">{name}</span>
  </Badge>;
}

function remittanceLabel(remittance: { state: string; date: string; reference: string } | null | undefined) {
  if (!remittance) return "Remittance pending";
  if (remittance.state === "APPROVED") return "Remitted " + date(remittance.date) + " · " + remittance.reference;
  if (remittance.state === "RETURNED") return "Remittance returned";
  return "Remittance awaiting approval";
}

function SummaryCard({ label, value, detail, active, onClick, icon, tone }: {
  label: string; value: string; detail?: string; active?: boolean; onClick?: () => void;
  icon: ComponentType<{ className?: string }>; tone: "emerald" | "sky" | "amber" | "rose";
}) {
  const card = <MetricCard icon={icon} label={label} value={value} detail={detail} tone={tone} alert={tone === "rose" && value !== "0"} />;
  return onClick ? <MetricButton active={active} onClick={onClick} label={label} ringClass="ring-sky-500/40">{card}</MetricButton> : card;
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
    {message}<Button type="button" variant="outline" size="sm" onClick={retry}>Retry</Button>
  </div>;
}

function LoanNotices({ loan }: { loan: LedgerRow }) {
  const { notice, refunds, agency, reference } = loan;
  const actionableRefunds = refunds.filter(refund => refund.state !== "PAID" && refund.state !== "CANCELLED");
  return <>
    {notice && <li className="rounded-lg border border-amber-300/70 bg-amber-50/40 p-3 dark:border-amber-900 dark:bg-amber-950/20">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="text-amber-700 dark:text-amber-300">Shortfall</Badge>
        <p className="font-medium">{reference} · {agency} · {monthLabel(notice.month)} · {deductionLabels[notice.status]}</p>
      </div>
      <p>Expected {peso(notice.expected)} · Withheld {peso(notice.actual)} · Shortfall {peso(notice.shortfall)}</p>
      <p className="text-muted-foreground">{notice.catchUp
        ? notice.catchUpScheduled ? `The agency's catch-up policy applies this shortfall to the ${monthLabel(notice.catchUpMonth)} Payroll schedule.`
          : "The agency allows Payroll catch-up, but the next month has no scheduled catch-up. Check with Payroll for the settlement instructions."
        : `The agency policy requires you to settle the ${peso(notice.shortfall)} shortfall directly with ${agency}.`}</p>
    </li>}
    {actionableRefunds.map(refund => <li key={refund.id} className="rounded-lg border border-sky-300/70 bg-sky-50/40 p-3 dark:border-sky-900 dark:bg-sky-950/20">
      <div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className="text-sky-700 dark:text-sky-300">Refund</Badge>
        <p className="font-medium">{reference} · {agency} · {monthLabel(refund.month)}</p></div>
      <p>{peso(refund.amount)} · {refundLabels[refund.state]}{refund.reference && ` · Agency reference ${refund.reference}`}</p>
      {refund.payout && <p className="text-muted-foreground">Paid {date(refund.payout.date)} · Payroll reference {refund.payout.reference}</p>}
    </li>)}
  </>;
}

function LoanHistory({ loan }: { loan: { id: number; reference: string; program: string; agency: string } }) {
  const [refresh, retry] = useState(0);
  const loaded = useRetainedLifecycleRead<History>(endpoint + "/" + loan.id, refresh);
  const data = loaded.data;
  return <>
    <DialogHeader>
      <DialogTitle>{loan.reference} · {loan.program}</DialogTitle>
      <DialogDescription>{loan.agency} · Monthly deductions and remittance evidence</DialogDescription>
    </DialogHeader>
    {!data && !loaded.error && <DetailSkeleton />}
    {loaded.error && <LoadError message={loaded.error} retry={() => retry(value => value + 1)} />}
    {data && <div className={cn("min-h-0 space-y-4 overflow-y-auto pr-1", loaded.pending && "opacity-60")}>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div className="rounded-md border p-2"><p className="text-muted-foreground">Monthly amortization</p><p className="font-semibold">{peso(data.loan.amortization)}</p></div>
        <div className="rounded-md border p-2"><p className="text-muted-foreground">Paid</p><p className="font-semibold">{data.loan.counted} / {data.loan.term}</p></div>
        <div className="rounded-md border p-2"><p className="text-muted-foreground">Next deduction</p><p className="font-semibold">{displayAmount(data.loan.next)}</p></div>
        <div className="rounded-md border p-2"><p className="text-muted-foreground">Estimated balance</p><p className="font-semibold">{displayAmount(data.loan.estimate)}</p></div>
      </div>
      <h3 className="font-semibold">Monthly deductions</h3>
      <div className="hidden overflow-x-auto rounded-md border md:block"><Table>
        <TableHeader><TableRow>
          {["Payroll month", "Result", "Expected", "Withheld", "Remittance", "Final pay remainder"].map(label => <TableHead key={label}
            className={label === "Expected" || label === "Withheld" || label === "Final pay remainder" ? "text-right" : undefined}>{label}</TableHead>)}
        </TableRow></TableHeader>
        <TableBody>{data.deductions.map(row => <TableRow key={row.month}>
          <TableCell>{monthLabel(row.month)}</TableCell>
          <TableCell><StatusChip status={row.status} label={deductionLabels[row.status]} /></TableCell>
          <TableCell className="text-right">{peso(row.expected)}</TableCell>
          <TableCell className="text-right">{displayAmount(row.actual)}</TableCell>
          <TableCell>{row.remittance ? <>
            {row.remittance.state === "APPROVED" ? "Approved" : "Awaiting approval"} · {date(row.remittance.date)}
            <div className="text-xs text-muted-foreground">{row.remittance.reference} · {peso(row.remittance.included)}</div>
          </> : "—"}</TableCell>
          <TableCell className="text-right">{displayAmount(row.unpaid)}</TableCell>
        </TableRow>)}
          {!data.deductions.length && <TableRow><TableCell colSpan={6}>No monthly deductions on record.</TableCell></TableRow>}
        </TableBody>
      </Table></div>
      <div className="space-y-2 md:hidden">{data.deductions.map(row => <article key={row.month} className="space-y-2 rounded-lg border p-3 text-sm">
        <div className="flex items-center justify-between gap-2"><p className="font-medium">{monthLabel(row.month)}</p><StatusChip status={row.status} label={deductionLabels[row.status]} /></div>
        <dl className="grid grid-cols-2 gap-2">
          <div><dt className="text-xs text-muted-foreground">Expected</dt><dd>{peso(row.expected)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Withheld</dt><dd>{displayAmount(row.actual)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Final pay</dt><dd>{displayAmount(row.unpaid)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Remittance</dt><dd>{remittanceLabel(row.remittance)}</dd></div>
        </dl>
      </article>)}
        {!data.deductions.length && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No monthly deductions on record.</p>}
      </div>
      {(data.events.length > 0 || data.refunds.length > 0) && <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Loan changes and refunds ({data.events.length + data.refunds.length})</summary>
        {data.events.length > 0 && <ul className="mt-2 divide-y">{data.events.map(event => <li key={event.revision} className="break-words py-2">
          <div className="font-medium">Revision {event.revision} · {event.actor}</div>
          <div className="text-muted-foreground">{dateTime(event.at)} PHT · {event.remarks}</div>
        </li>)}</ul>}
        {data.refunds.length > 0 && <ul className="mt-2 divide-y">{data.refunds.map(refund => <li key={refund.id} className="break-words py-2">
          {peso(refund.amount)} refund · {refundLabels[refund.state]} · {monthLabel(refund.month)}
        </li>)}</ul>}
      </details>}
    </div>}
  </>;
}

/**
 * An application and the loan it becomes are one record, so a row opens the editor while it is
 * still a draft and a read-only review once it is filed. Agencies load only for the editor.
 */
function RequestDialog({ id, editor, applicant, onClose }: {
  id: number | null; editor: boolean;
  applicant: Pick<EmployeeChoice, "id" | "name">; onClose: (view?: RequestView, notice?: string) => void;
}) {
  const [attempt, retry] = useState(0);
  const [loaded, setLoaded] = useState<{ agencies: AgencyChoice[]; record?: LoanRequest; error?: string; ready?: boolean }>({ agencies: [] });
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const agencies: AgencyChoice[] = [];
      if (editor) {
        for (let page = 1; ; page++) {
          const response = await employeeRequestApi.agencyOptions(page, controller.signal);
          agencies.push(...response.items);
          if (!response.hasMore) break;
        }
      }
      const record = id === null ? undefined : await employeeRequestApi.getRequest(id, controller.signal);
      if (!controller.signal.aborted) setLoaded({ agencies, record, ready: true });
    }
    void load().catch(error => {
      if (!controller.signal.aborted) setLoaded({
        agencies: [], error: error instanceof Error ? error.message : "The loan request could not be loaded.",
      });
    });
    return () => controller.abort();
  }, [attempt, editor, id]);

  const record = loaded.record;
  return <Dialog open onOpenChange={open => {
    if (open) return;
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    onClose();
  }}>
    <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
      <DialogHeader className="shrink-0 border-b p-4">
        <DialogTitle>{record?.reference ?? "Apply for a loan"}</DialogTitle>
        <DialogDescription>{record
          ? [record.agencyName, record.program].filter(Boolean).join(" · ")
          : `${applicant.name} · Loan application`}</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {loaded.error && <LoadError message={loaded.error} retry={() => retry(value => value + 1)} />}
        {!loaded.error && !loaded.ready && <DetailSkeleton />}
        {editor && loaded.ready && (id === null || record) && <RequestEditor key={record?.revision ?? "new"}
          initial={record ?? null} agencies={loaded.agencies} applicant={applicant} embedded onDirtyChange={setDirty}
          onBack={(view, notice) => onClose(view, notice)} onReload={() => retry(value => value + 1)} />}
        {!editor && record && <RequestReview record={record} api={employeeRequestApi}
          onBack={() => onClose()} onCancelled={() => onClose("decided", `${record.reference} cancelled.`)}
          onReload={() => retry(value => value + 1)} />}
      </div>
    </DialogContent>
  </Dialog>;
}

export function MyLoansModule({ applicant }: { applicant: Pick<EmployeeChoice, "id" | "name"> }) {
  const [refresh, reload] = useState(0);
  const [tab, setTab] = useState<LedgerTab>("active");
  const [selected, setSelected] = useState<LedgerRow>();
  const [cancelDraft, setCancelDraft] = useState<LedgerRow>();
  const [detail, setDetail] = useState<{ id: number | null; editor: boolean }>();
  const [reportOpen, setReportOpen] = useState(false);
  const [reportFiled, setReportFiled] = useState<string>();
  const [disputesKey, setDisputesKey] = useState(0);
  const [copying, setCopying] = useState(false);
  const skipUrlWrite = useRef(true);
  const loaded = useRetainedLifecycleRead<Ledger>(endpoint, refresh);
  const rows = loaded.data?.rows ?? [];
  const counts = loaded.data?.counts;
  const visible = tab === "all" ? rows : rows.filter(row => row.lifecycle === tab);
  const activeRows = rows.filter(row => row.lifecycle === "active");
  const monthly = activeRows.reduce((sum, row) => sum + Number(row.next ?? 0), 0).toFixed(2);
  const noticeCount = rows.reduce((count, row) => count + (row.notice ? 1 : 0) +
    row.refunds.filter(refund => refund.state !== "PAID" && refund.state !== "CANCELLED").length, 0);

  useEffect(() => {
    // Read the shareable tab before the writer below runs, so a plain visit keeps a clean URL.
    const syncFromLocation = () => setTab(tabKey(new URLSearchParams(window.location.search).get("ml_tab") ?? ""));
    syncFromLocation();
    skipUrlWrite.current = true;
    window.addEventListener("popstate", syncFromLocation);
    return () => window.removeEventListener("popstate", syncFromLocation);
  }, []);

  useEffect(() => {
    if (skipUrlWrite.current) { skipUrlWrite.current = false; return; }
    const params = new URLSearchParams(window.location.search);
    params.set("ml_tab", tab);
    const next = window.location.pathname + "?" + params.toString() + window.location.hash;
    const current = window.location.pathname + window.location.search + window.location.hash;
    if (next !== current) window.history.replaceState(window.history.state, "", next);
  }, [tab]);

  function scrollTo(id: string) {
    window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 40);
  }

  function openRow(row: LedgerRow) {
    if (row.loanStatus) { setSelected(row); return; }
    // Only a draft is still editable; every filed application opens to its read-only review.
    setDetail({ id: row.id, editor: row.status === "DRAFT" });
  }

  function openReport() {
    setReportOpen(true);
  }

  async function copyStatement() {
    if (!rows.length || copying) return;
    setCopying(true);
    const table = [["Reference", "Agency", "Program", "Status", "Monthly amortization", "Paid", "Term", "Estimated balance",
      "Next deduction", "Latest deduction", "Latest remittance"], ...rows.map(row => [
      row.reference, row.agency, row.program, statusLabel(rowStatus(row)), row.amortization ?? row.amount ?? "",
      row.counted === null ? "" : String(row.counted), row.term === null ? "" : String(row.term), row.estimate ?? "", row.next ?? "",
      row.latestDeduction ? `${monthLabel(row.latestDeduction.month)} · ${deductionLabels[row.latestDeduction.status]}` : "",
      row.latestDeduction ? remittanceLabel(row.latestDeduction.remittance) : "",
    ])];
    try {
      await copyText(table.map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\r\n"));
      toast.success("Statement copied to clipboard.");
    } catch {
      toast.error("Could not copy the statement.");
    } finally {
      setCopying(false);
    }
  }

  return <div className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">Hi, {applicant.name.split(" ")[0]}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Your loans and applications, and how each deduction was remitted.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void copyStatement()} disabled={!rows.length || copying}>
          <Copy className="size-4" />{copying ? "Preparing…" : "Copy my statement"}
        </Button>
        <Button type="button" variant="outline" onClick={openReport}><MessageSquarePlus className="size-4" />Report a posting problem</Button>
        <Button type="button" onClick={() => setDetail({ id: null, editor: true })}><Plus className="size-4" />Apply for a loan</Button>
      </div>
    </div>
    {loaded.error && <LoadError message={loaded.error} retry={() => reload(value => value + 1)} />}
    {!loaded.data && !loaded.error && <div className="space-y-3" aria-busy="true">
      <MetricCardsSkeleton count={4} />
      <div className="overflow-x-auto rounded-lg border"><Table><TableBody><TableRowsSkeleton rows={4} columns={8} /></TableBody></Table></div>
    </div>}
    {loaded.data && <>
      <div className={cn("grid grid-cols-2 gap-2 xl:grid-cols-4", loaded.pending && "opacity-60")}>
        <SummaryCard label="Monthly loan deductions" value={peso(monthly)} detail={peso((Number(monthly) / 2).toFixed(2)) + " per cut-off"} icon={Wallet} tone="emerald" />
        <SummaryCard label="Active loans" value={String(counts?.active ?? 0)} detail={activeRows.length ? "Deducted through payroll" : "No active loans"}
          icon={HandCoins} tone="sky" />
        <SummaryCard label="In progress" value={String(counts?.["in-progress"] ?? 0)} detail="Applications awaiting a decision"
          icon={FileText} tone="amber" />
        <SummaryCard label="Needs attention" value={String(noticeCount)} detail={noticeCount ? "Shortfalls and refunds to follow up" : "Nothing needs follow-up"}
          icon={AlertTriangle} tone="rose" onClick={noticeCount ? () => scrollTo("my-notices") : undefined} />
      </div>
      {noticeCount > 0 && <section id="my-notices" className="scroll-mt-4 space-y-2">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">Notices</h3><Badge variant="outline">{noticeCount}</Badge></div>
        <ul className="space-y-2 text-sm">{rows.map(row => <LoanNotices key={row.id} loan={row} />)}</ul>
      </section>}
      <section aria-label="Your loans and applications" className="space-y-3">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Loan and application view">
          {ledgerTabs.map(entry => <Button key={entry.key} type="button" size="sm" aria-pressed={tab === entry.key}
            variant={tab === entry.key ? "default" : "outline"} onClick={() => setTab(entry.key)}>
            {entry.label} <span className="tabular-nums opacity-70">{counts?.[entry.key] ?? 0}</span>
          </Button>)}
        </div>
        {!rows.length && <div className="rounded-lg border"><EmptyState icon={Wallet} title="You have no loans or applications yet"
          description="Applications you file and the loans they become appear here." /></div>}
        {rows.length > 0 && !visible.length && <div className="rounded-lg border"><EmptyState icon={SearchX}
          title={`Nothing in ${ledgerTabs.find(entry => entry.key === tab)?.label ?? "this view"}`}
          description="Choose another tab to see your other loans and applications." /></div>}
        {visible.length > 0 && <div className={cn("hidden overflow-x-auto rounded-lg border md:block", loaded.pending && "opacity-60")}><Table>
          <TableHeader><TableRow>
            {["Loan", "Agency", "Program", "Status", "Monthly amortization", "Paid", "Next deduction", "Balance", ...(["draft", "all"].includes(tab) ? ["Actions"] : [])].map((label, index) =>
              <TableHead key={label} className={index >= 4 ? "text-right" : undefined}>{label}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>{visible.map(row => <TableRow key={row.id} className="cursor-pointer hover:bg-muted/50" onClick={() => openRow(row)}>
            <TableCell>
              <Button type="button" variant="link" className="h-auto p-0 font-mono text-xs font-semibold"
                aria-label={`${rowAction(row)} for ${row.reference}`}
                onClick={event => { event.stopPropagation(); openRow(row); }}>{row.reference}</Button>
            </TableCell>
            <TableCell><AgencyBadge name={row.agency} /></TableCell>
            <TableCell>{row.program}</TableCell>
            <TableCell><StatusChip status={rowStatus(row)} /></TableCell>
            <TableCell className="text-right tabular-nums">{displayAmount(row.amortization ?? row.amount)}</TableCell>
            <TableCell className="text-right tabular-nums">{paidLabel(row)}</TableCell>
            <TableCell className="text-right tabular-nums">{displayAmount(row.next)}</TableCell>
            <TableCell className="text-right tabular-nums">{displayAmount(row.estimate)}</TableCell>
            {["draft", "all"].includes(tab) && <TableCell className="text-right">
              {row.status === "DRAFT" && <>
                <Button type="button" size="sm" variant="outline" onClick={event => { event.stopPropagation(); openRow(row); }}>Continue</Button>
                <Button type="button" size="sm" variant="outline" className="ml-2 text-destructive"
                  onClick={event => { event.stopPropagation(); setCancelDraft(row); }}>Cancel</Button>
              </>}
            </TableCell>}
          </TableRow>)}</TableBody>
        </Table></div>}
        {visible.length > 0 && <div className={cn("space-y-2 md:hidden", loaded.pending && "opacity-60")}>{visible.map(row => {
          const latest = row.latestDeduction;
          return <article key={row.id} className="cursor-pointer space-y-3 rounded-lg border bg-card p-4 transition-colors hover:bg-muted/40"
            onClick={() => openRow(row)}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0"><p className="break-all font-mono text-xs font-semibold">{row.reference}</p>
                <p className="mt-1 text-sm">{row.program}</p></div>
              <StatusChip status={rowStatus(row)} />
            </div>
            <div className="flex flex-wrap items-center gap-2"><AgencyBadge name={row.agency} />
              {row.counted !== null && row.term !== null && <span className="text-xs text-muted-foreground">{row.counted} of {row.term} paid</span>}</div>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-muted-foreground">Monthly amortization</dt><dd className="font-medium">{displayAmount(row.amortization ?? row.amount)}</dd></div>
              <div><dt className="text-muted-foreground">Next deduction</dt><dd>{displayAmount(row.next)}</dd></div>
              <div><dt className="text-muted-foreground">Balance</dt><dd>{displayAmount(row.estimate)}</dd></div>
              <div><dt className="text-muted-foreground">Applied</dt><dd>{row.appliedOn ? date(row.appliedOn) : "—"}</dd></div>
            </dl>
            <p className="text-xs text-muted-foreground">{latest
              ? `Last deduction ${monthLabel(latest.month)} · ${deductionLabels[latest.status]} · ${remittanceLabel(latest.remittance)}`
              : row.appliedOn ? "No deductions yet" : "Not filed yet"}</p>
            <Button type="button" size="sm" variant="outline"
              onClick={event => { event.stopPropagation(); openRow(row); }}>{rowAction(row)}</Button>
            {row.status === "DRAFT" && <Button type="button" size="sm" variant="outline" className="ml-2 text-destructive"
              onClick={event => { event.stopPropagation(); setCancelDraft(row); }}>Cancel</Button>}
          </article>;
        })}</div>}
      </section>
    </>}
    <section id="my-posting-disputes" className="scroll-mt-4">
      <PostingDisputesModule key={`disputes-${disputesKey}`} self initialSelected={reportFiled} />
    </section>
    <PostingProblemDialog open={reportOpen} onOpenChange={setReportOpen} onFiled={reference => {
      setReportFiled(reference);
      setDisputesKey(value => value + 1);
      toast.success(`Dispute ${reference} filed.`);
    }} />
    <Dialog open={!!selected} onOpenChange={open => { if (!open) setSelected(undefined); }}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-3xl">
        {selected && <LoanHistory key={selected.id} loan={selected} />}
      </DialogContent>
    </Dialog>
    {cancelDraft && <CancelDraftDialog draft={cancelDraft} api={employeeRequestApi} onClose={cancelled => {
      setCancelDraft(undefined);
      if (cancelled) {
        toast.success(cancelDraft.reference + " cancelled.");
        reload(value => value + 1);
        setTab("closed");
      }
    }} />}
    {detail && <RequestDialog key={`${detail.id ?? "new"}-${detail.editor}`} id={detail.id} editor={detail.editor}
      applicant={applicant} onClose={(view, notice) => {
        setDetail(undefined);
        reload(value => value + 1);
        if (notice) toast.success(notice);
        if (view === "in-progress") setTab("in-progress");
        else if (view === "drafts") setTab("draft");
        else if (view === "decided") setTab("closed");
      }} />}
  </div>;
}
