"use client";
import { useDeferredValue, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFundRead } from "./hooks/useFunds";
import { UpdatedAgo } from "../components/UpdatedAgo";
import { PettyCashPageHeader } from "../components/PettyCashPageHeader";
import { ErrorBox } from "./components/OnboardingCommon";
import { ResponsiveListSkeleton } from "../components/PettyCashSkeletons";
import { ReplenishmentApprovalReview, APPROVAL_API } from "./components/ReplenishmentApprovalReview";
import { CashCountApprovalQueue, CountReview } from "./components/CashCountApprovalQueue";
import { ReplenishmentStatus } from "./components/ReplenishmentStatus";
import { voucherMoney } from "./utils/voucherMoney";
import type { Page } from "./onboarding-types";
import type { ApprovalDecision, ReplenishmentApprovalRow, ReplenishmentReview } from "./replenishment-types";
import { cashCountStatus } from "./master-types";
import { dateOnly, dateTime } from "../utils/dateTime";

const table = "w-full text-left text-sm [&_th]:whitespace-nowrap [&_th]:p-3 [&_th]:font-medium [&_td]:p-3";
const PENDING_HEADERS = ["Request", "Fund", "Prepared by", "Approval group", "Submitted", "Vouchers", "Over/(short)", "To reimburse", "Docs", "Status", ""];
const HISTORY_HEADERS = ["No.", "Date", "Fund", "Decided by", "Decided", "Status", "Documents", "Entry", "Reimbursed"];

function Pager({ label, page, data, onPage }: { label: string; page: number; data: Pick<Page<unknown>, "total" | "pageSize">; onPage: (page: number) => void }) {
  if (data.total <= data.pageSize && page === 1) return null;
  return <div aria-label={`${label} pagination`} className="flex flex-wrap items-center justify-end gap-3 p-4 text-sm"><span>{data.total} record(s) - Page {page}</span><Button variant="outline" size="sm" disabled={page === 1} onClick={() => onPage(page - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={page * data.pageSize >= data.total} onClick={() => onPage(page + 1)}>Next</Button></div>;
}
export default function PettyCashReplenishmentApprovalModule() {
  const [pendingPage, setPendingPage] = useState(1), [historyPage, setHistoryPage] = useState(1), [selected, setSelected] = useState<number | null>(null), [search, setSearch] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [selectedCount, setSelectedCount] = useState<number | null>(null), [decisionRevision, setDecisionRevision] = useState(0);
  const deferred = useDeferredValue(search), pendingQuery = new URLSearchParams({ queue: "pending", page: String(pendingPage), pageSize: "25" }), historyQuery = new URLSearchParams({ page: String(historyPage), pageSize: "25" });
  if (deferred.trim()) { pendingQuery.set("search", deferred.trim()); historyQuery.set("search", deferred.trim()); }
  if (from) { pendingQuery.set("dateFrom", from); historyQuery.set("dateFrom", from); }
  if (to) { pendingQuery.set("dateTo", to); historyQuery.set("dateTo", to); }
  const pending = useFundRead<Page<ReplenishmentApprovalRow>>(`replenishment-approval/requests?${pendingQuery}`, 250), history = useFundRead<Page<ApprovalDecision>>(`replenishment-approval/history?${historyQuery}`, 250);
  const { refresh: refreshPending } = pending;
  const { refresh: refreshHistory } = history;
  useEffect(() => {
    function refreshOnFocus() {
      if (document.visibilityState !== "visible") return;
      refreshPending();
      refreshHistory();
    }
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    return () => {
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, [refreshPending, refreshHistory]);
  const filters = Boolean(search.trim() || from || to);
  function update(change: () => void) { change(); setPendingPage(1); setHistoryPage(1); }
  function refreshDecisions() {
    setHistoryPage(1);
    pending.refresh();
    history.refresh();
  }
  function changed(result: ReplenishmentReview) {
    const r = result.row.request; toast.success(r.state === "POSTED" ? `${r.docNo} posted - ${result.row.journal?.number}. ${r.payout?.state === "AWAITING" ? "Awaiting payout confirmation." : r.payout?.state === "CONFIRMED" ? "Payout confirmed." : "The cash count and variance were finalized."}` : `${r.docNo} rejected. Included vouchers are available for correction and resubmission.`);
    setSelected(null); if (pendingPage > 1 && pending.data?.items.length === 1) setPendingPage(pendingPage - 1); setDecisionRevision(current => current + 1); refreshDecisions();
  }
  return <section className="space-y-5"><PettyCashPageHeader title="Replenishment Approval" description="Review each request against its vouchers and supporting documents. Any authorized Replenishment approver can decide. Approval posts the entry. Confirm the payout separately to replenish the fund. Rejection releases the vouchers for resubmission." />
    <div className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(9rem,1fr)_minmax(9rem,1fr)_auto]"><div className="space-y-2"><label htmlFor="replenishment-approval-search" className="text-sm font-medium">Search</label><Input id="replenishment-approval-search" value={search} placeholder="Count or request no., fund or user" onChange={event => update(() => setSearch(event.target.value))} /></div><div className="space-y-2"><label htmlFor="replenishment-approval-from" className="text-sm font-medium">From</label><Input id="replenishment-approval-from" type="date" value={from} max={to || undefined} onChange={event => update(() => setFrom(event.target.value))} /></div><div className="space-y-2"><label htmlFor="replenishment-approval-to" className="text-sm font-medium">To</label><Input id="replenishment-approval-to" type="date" value={to} min={from || undefined} onChange={event => update(() => setTo(event.target.value))} /></div><div className="flex items-end"><Button variant="outline" disabled={!filters} onClick={() => update(() => { setSearch(""); setFrom(""); setTo(""); })}>Clear filters</Button></div></div>
    <CashCountApprovalQueue onDecided={refreshDecisions} decisionRevision={decisionRevision} />
    <section className="overflow-hidden rounded-xl border bg-card"><div className="flex flex-wrap items-center justify-between gap-2 p-5"><div><h2 className="text-lg font-semibold">Awaiting approval{pending.data ? ` (${pending.data.total})` : ""}</h2><p className="mt-1 text-sm text-muted-foreground">Oldest submitted requests appear first. The date filter uses submission dates.</p></div><UpdatedAgo at={pending.updatedAt} /></div>
      {pending.loading && <div className="px-5 pb-5"><ResponsiveListSkeleton label="Loading pending replenishment requests" rows={5} columns={PENDING_HEADERS.length} /></div>}{pending.refreshing && <p role="status" className="px-5 pb-5 text-sm text-muted-foreground">Updating requests...</p>}<div className="px-5"><ErrorBox error={pending.error || null} retry={pending.refresh} title="Unable to load pending requests" /></div>
      {pending.data && <>{pending.data.items.length ? <><div className="hidden overflow-x-auto md:block"><table className={table} aria-label="Awaiting replenishment approval"><thead className="border-y bg-muted/40"><tr>{PENDING_HEADERS.map((label, i) => <th key={i} className={i >= 5 && i <= 8 ? "text-right" : ""}>{label}</th>)}</tr></thead><tbody>{pending.data.items.map(row => { const r = row.request, p = r.snapshot!; return <tr key={r.id} tabIndex={0} className="cursor-pointer border-b align-top last:border-0 hover:bg-muted/30 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setSelected(r.id)} onKeyDown={event => { if (event.target === event.currentTarget && event.key === "Enter") setSelected(r.id); }}><td className="whitespace-nowrap font-semibold">{r.docNo}</td><td>{p.fund.docNo} - {p.fund.name}</td><td>{r.preparedBy}</td><td>Replenishment Approval</td><td className="whitespace-nowrap">{dateOnly(r.submittedAt)}</td><td className="text-right">{p.vouchers.length}</td><td className="whitespace-nowrap text-right">{p.variance === "0.00" ? "Balanced" : voucherMoney(p.variance)}</td><td className="whitespace-nowrap text-right">{voucherMoney(p.reimbursement)}</td><td className="text-right">{r.attachments.length || "-"}</td><td><ReplenishmentStatus state={r.state} /></td><td><Button variant="outline" size="sm" aria-label={`Review ${r.docNo}`} onClick={event => { event.stopPropagation(); setSelected(r.id); }}>Review</Button></td></tr>; })}</tbody></table></div>
        <div className="space-y-3 p-5 md:hidden">{pending.data.items.map(row => { const r = row.request, p = r.snapshot!; return <article key={r.id} className="space-y-3 rounded-lg border p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{r.docNo}</p><p className="text-sm text-muted-foreground">{p.fund.docNo} - {p.fund.name}</p></div><ReplenishmentStatus state={r.state} /></div><dl className="grid grid-cols-2 gap-2 text-sm"><div><dt className="text-muted-foreground">Prepared by</dt><dd>{r.preparedBy}</dd></div><div><dt className="text-muted-foreground">Approval group</dt><dd>Replenishment Approval</dd></div><div><dt className="text-muted-foreground">Submitted</dt><dd>{dateOnly(r.submittedAt)}</dd></div><div><dt className="text-muted-foreground">Vouchers</dt><dd>{p.vouchers.length}</dd></div><div><dt className="text-muted-foreground">Over/(short)</dt><dd>{p.variance === "0.00" ? "Balanced" : voucherMoney(p.variance)}</dd></div><div><dt className="text-muted-foreground">To reimburse</dt><dd>{voucherMoney(p.reimbursement)}</dd></div></dl><div className="flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">{r.attachments.length} document(s)</p><Button size="sm" onClick={() => setSelected(r.id)}>Review</Button></div></article>; })}</div>
        <Pager label="Awaiting approval" page={pendingPage} data={pending.data} onPage={setPendingPage} /></> : <p className="px-5 pb-5 text-sm text-muted-foreground">{filters ? "No pending requests match these filters." : "No replenishment requests are waiting. Requests submitted in Replenishment appear here."}</p>}</>}
    </section>
    <section className="overflow-hidden rounded-xl border bg-card"><div className="p-5"><h2 className="text-lg font-semibold">History</h2><p className="mt-1 text-sm text-muted-foreground">Cash count and replenishment decisions, newest first. The date filter uses decision dates.</p></div>{history.loading && <div className="px-5 pb-5"><ResponsiveListSkeleton label="Loading replenishment approval history" rows={5} columns={HISTORY_HEADERS.length} /></div>}{history.refreshing && <p role="status" className="px-5 pb-5 text-sm text-muted-foreground">Updating decisions...</p>}<div className="px-5"><ErrorBox error={history.error || null} retry={history.refresh} title="Unable to load approval history" /></div>
      {history.data && <>{history.data.items.length ? <><div className="hidden overflow-x-auto md:block"><table className={table} aria-label="Replenishment approval history"><thead className="border-y bg-muted/40"><tr>{HISTORY_HEADERS.map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{history.data.items.map(decision => {
          if (decision.kind === "count") {
            const { count } = decision;
            return <tr key={`count-${count.id}`} className="border-b align-top last:border-0"><td><Button variant="link" className="h-auto p-0" onClick={() => setSelectedCount(count.id)}>{count.docNo}</Button></td><td>{dateOnly(count.recordedAt)}</td><td>{count.snapshot.fund.docNo}</td><td>{count.review?.decidedBy || count.review?.approver || "-"}</td><td>{dateTime(count.review?.decidedAt)}</td><td>{cashCountStatus(count)}{count.review?.reason && <p className="mt-1 text-xs text-muted-foreground">{count.review.reason}</p>}</td><td>-</td><td>{count.resolution || "-"}</td><td className="text-right">-</td></tr>;
          }
          const { row } = decision; const r = row.request; return <tr key={`request-${r.id}`} className="border-b align-top last:border-0"><td><Button variant="link" className="h-auto p-0" onClick={() => setSelected(r.id)}>{r.docNo}</Button></td><td className="whitespace-nowrap">{dateOnly(r.submittedAt)}</td><td>{r.snapshot?.fund.docNo}</td><td>{row.decidedBy || r.approver}</td><td className="whitespace-nowrap">{dateTime(row.decidedAt)}</td><td><ReplenishmentStatus state={r.state} />{r.decisionReason && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{r.decisionReason}</p>}</td><td><div className="flex flex-wrap gap-1">{r.attachments.length ? r.attachments.map(f => f.state === "READY" ? <a key={f.id} className="text-primary underline" href={`${APPROVAL_API}/requests/${r.id}/attachments/${f.id}?view=preview`} target="_blank" rel="noreferrer">{f.filename}</a> : <span key={f.id}>{f.filename} (incomplete)</span>) : "-"}</div></td><td className="whitespace-nowrap">{row.journal?.number ?? row.varianceJournal?.number ?? "-"}</td><td className="whitespace-nowrap text-right">{r.payout?.state === "AWAITING" ? "Awaiting payout" : r.state === "POSTED" ? voucherMoney(r.payout?.amount ?? r.snapshot?.reimbursement ?? "0.00") : "-"}</td></tr>; })}</tbody></table></div>
        <div className="space-y-3 p-5 md:hidden">{history.data.items.map(decision => {
          if (decision.kind === "count") {
            const { count } = decision;
            return <article key={`count-${count.id}`} className="space-y-2 rounded-lg border p-3"><Button variant="link" className="h-auto p-0" onClick={() => setSelectedCount(count.id)}>{count.docNo}</Button><p className="text-sm">{count.snapshot.fund.docNo} ? {cashCountStatus(count)}</p><p className="text-xs text-muted-foreground">{count.review?.decidedBy || count.review?.approver || "-"} ? {dateTime(count.review?.decidedAt)}</p>{count.review?.reason && <p className="text-sm">{count.review.reason}</p>}{count.resolution && <p className="text-sm">{count.resolution}</p>}</article>;
          }
          const { row } = decision; const r = row.request; return <article key={`request-${r.id}`} className="space-y-3 rounded-lg border p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{r.docNo || `Draft #${r.id}`}</p><p className="text-sm text-muted-foreground">{r.snapshot?.fund.docNo}</p></div><ReplenishmentStatus state={r.state} /></div><dl className="grid grid-cols-2 gap-2 text-sm"><div><dt className="text-muted-foreground">Decided by</dt><dd>{row.decidedBy || r.approver || "-"}</dd></div><div><dt className="text-muted-foreground">Decided</dt><dd>{dateTime(row.decidedAt)}</dd></div><div><dt className="text-muted-foreground">Entry</dt><dd>{row.journal?.number ?? row.varianceJournal?.number ?? "-"}</dd></div><div><dt className="text-muted-foreground">Reimbursed</dt><dd>{r.payout?.state === "AWAITING" ? "Awaiting payout" : r.state === "POSTED" ? voucherMoney(r.payout?.amount ?? r.snapshot?.reimbursement ?? "0.00") : "-"}</dd></div></dl>{r.decisionReason && <p className="text-sm">{r.decisionReason}</p>}<div className="flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">{r.attachments.length} document(s)</p><Button size="sm" variant="outline" onClick={() => setSelected(r.id)}>Review</Button></div></article>; })}</div>
        <Pager label="History" page={historyPage} data={history.data} onPage={setHistoryPage} /></> : <p className="px-5 pb-5 text-sm text-muted-foreground">None yet.</p>}</>}
    </section>
    {selectedCount !== null && <CountReview id={selectedCount} onClose={() => setSelectedCount(null)} onChanged={() => { setSelectedCount(null); setDecisionRevision(current => current + 1); refreshDecisions(); }} />}
    {selected !== null && <ReplenishmentApprovalReview key={selected} id={selected} onClose={() => setSelected(null)} onChanged={changed} />}
  </section>;
}
