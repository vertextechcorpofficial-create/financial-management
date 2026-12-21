"use client";

import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import type { PeriodCloseEclData } from "../../workflow-workspace/production";
import { money } from "../../workflow-workspace/domain/money";
import { DataTable, ModulePage, Summary, type ProductionPageContext } from "../../workflow-workspace/components/ModulePage";
import { TextField } from "../../workflow-workspace/components/controls";

function newCommandId(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
  if (typeof cryptoApi?.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function TablePager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (page: number) => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground"><span>Page {page} of {pages} · {total} invoices</span><div className="flex gap-1"><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button></div></div>;
}

export function PeriodClose({ data, busy, mutate }: ProductionPageContext<PeriodCloseEclData>) {
  const [search, setSearch] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [actionStatus, setActionStatus] = useState("");
  const [postCommandId, setPostCommandId] = useState<string>();
  const [reopenCommandId, setReopenCommandId] = useState<string>();
  const [mappingCommandId, setMappingCommandId] = useState<string>();
  const [agingPage, setAgingPage] = useState(1);
  const [assessmentPage, setAssessmentPage] = useState(1);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const query = useDeferredValue(search.trim().toLowerCase());
  const totalOpen = data.aging.reduce((total, row) => total + row.openAmountCents, 0);
  const overdueOpen = data.aging.filter((row) => row.daysOverdue > 0).reduce((total, row) => total + row.openAmountCents, 0);
  const visible = data.aging.filter((row) => `${row.invoiceNo} ${row.customerName} ${row.customerCode}`.toLowerCase().includes(query));
  const pageSize = 25;
  const agingPages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentAgingPage = Math.min(agingPage, agingPages);
  const agingPageRows = visible.slice((currentAgingPage - 1) * pageSize, currentAgingPage * pageSize);
  const assessmentRows = data.assessment?.eclRows ?? [];
  const assessmentPages = Math.max(1, Math.ceil(assessmentRows.length / pageSize));
  const currentAssessmentPage = Math.min(assessmentPage, assessmentPages);
  const assessmentPageRows = assessmentRows.slice((currentAssessmentPage - 1) * pageSize, currentAssessmentPage * pageSize);
  return (
    <>
      <div className="flex flex-wrap items-end gap-4 rounded-lg border p-4">
        <label className="grid gap-1 text-sm font-medium">Accounting period<input aria-label="Accounting period" type="month" min="1900-01" max={data.businessDate.slice(0, 7)} value={data.period} disabled={busy} className="rounded-md border bg-background px-3 py-2" onChange={(event) => { const period = event.target.value; if (!period) return; setReviewed(false); setReviewOpen(false); setPostCommandId(undefined); setActionStatus(""); void mutate({ action: "capability", period }).catch(() => undefined); }} /></label>
        <p className="text-sm text-muted-foreground">As of {data.asOfDate}. Current-month assessments are provisional; only completed, unlocked months can close.</p>
      </div>
      <Summary items={[["As-of date", data.asOfDate], ["Open receivables", money(totalOpen)], ["Overdue receivables", money(overdueOpen)], ["Aging invoices", data.aging.length]]} />
      <section className="space-y-4 rounded-lg border border-amber-300/70 bg-amber-50/50 p-4 dark:bg-amber-950/20">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="font-semibold">Period close and ECL controls</h2><p className="mt-1 text-sm text-muted-foreground">{data.capabilities.reason}</p></div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !data.capabilities.canAssess} title={data.capabilities.canAssess ? "Calculate at the selected cutoff using effective ECL rates" : data.capabilities.reason} onClick={() => { setActionStatus(""); setReviewed(false); setPostCommandId(undefined); void mutate({ action: "assess", period: data.period }).then(() => { setActionStatus("Read-only assessment completed for the selected cutoff."); setReviewOpen(true); }).catch(() => undefined); }}>Assess penalties and ECL</Button>
             <Button variant="outline" disabled={busy || !data.assessment} onClick={() => { setReviewed(false); setReviewOpen(true); }}>Review assessment</Button>
          </div>
        </div>
         <div className="grid gap-3 text-sm sm:grid-cols-2">
           <div className="rounded-md border bg-background/60 p-3"><p className="font-medium">ECL rates</p><p className="text-muted-foreground">{data.ecl.configured ? `${data.ecl.rateCount} configured rate row(s)` : data.ecl.reason}</p></div>
           <div className="rounded-md border bg-background/60 p-3"><p className="font-medium">Latest close</p><p className="text-muted-foreground">{data.capabilities.latestClose ? `${data.capabilities.latestClose.period || "Unlabelled period"} · ${data.capabilities.latestClose.status}` : "No period close has been recorded."}</p></div>
         </div>
          <div className="rounded-md border bg-background/60 p-3 text-sm"><p className="font-medium">AR CGL internal namespace</p><p className="text-muted-foreground">{data.capabilities.arMappingNamespace === "initialized" ? "All seven audited AR mappings are present in the authoritative cgl_postings snapshot." : data.capabilities.arMappingNamespace === "partial" ? "AR mappings are partially initialized. Posting remains blocked until the namespace is complete." : "No audited AR internal namespace mappings are present."}</p>{data.capabilities.canInitializeArMappings && <Button className="mt-3" variant="outline" disabled={busy} onClick={() => { const commandId = mappingCommandId ?? newCommandId(); setMappingCommandId(commandId); setActionStatus(""); void mutate({ action: "initialize-mappings", period: data.period, commandId }).then(() => { setMappingCommandId(undefined); setActionStatus("AR ledger mappings were initialized as an audited master event and are ready for review."); }).catch(() => undefined); }}>Initialize AR ledger mappings</Button>}</div>
        {!!data.capabilities.blockers.length && <div className="rounded-md border border-amber-300/70 bg-background/60 p-3"><p className="font-medium">Posting requirements</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{data.capabilities.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul></div>}
        {data.capabilities.mappingTable && <p className="text-xs text-muted-foreground">Account mappings resolved from {data.capabilities.mappingTable}; account codes are not hardcoded.</p>}
        {actionStatus && <p role="status" className="text-sm text-emerald-700">{actionStatus}</p>}
        {data.capabilities.latestClose && !data.capabilities.canReopen && <p className="text-sm text-muted-foreground">Reopening requires an approved penalty and allowance reversal policy. Existing penalty claims will not be reversed automatically.</p>}
          {data.capabilities.latestClose && <div className="flex flex-wrap items-end gap-3 border-t pt-3"><TextField label="Reopen reason" value={reopenReason} onChange={setReopenReason} /><Button variant="outline" disabled={busy || !data.capabilities.canReopen || !reopenReason.trim()} title={data.capabilities.canReopen ? "Reverse the latest close in one transaction" : data.capabilities.reason} onClick={() => { const commandId = reopenCommandId ?? newCommandId(); setReopenCommandId(commandId); setActionStatus(""); void mutate({ action: "reopen", reason: reopenReason.trim(), commandId }).then(() => { setReopenCommandId(undefined); setReopenReason(""); setActionStatus("Latest period close was reopened with a reversal event."); }).catch(() => undefined); }}>Reopen latest close</Button></div>}
      </section>
      <DataTable headers={["Close checklist", "Status", "Evidence"]} rows={data.checks.map(check => [check.label, check.status, check.detail])} />
      <Dialog open={reviewOpen && Boolean(data.assessment)} onOpenChange={setReviewOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader><DialogTitle>Assessment review: {data.period}</DialogTitle><DialogDescription>Cutoff {data.asOfDate}. Reviewing this assessment does not post journals or close the month.</DialogDescription></DialogHeader>
          {data.assessment && <>
            <Summary items={[["Required allowance", money(data.assessment.totalEclCents)], ["Existing allowance", data.assessment.existingAllowanceCents === null ? "Not reconciled" : money(data.assessment.existingAllowanceCents)], ["ECL adjustment", data.assessment.adjustmentCents === null ? "Not reconciled" : money(data.assessment.adjustmentCents)], ["Monthly penalties", money(data.assessment.totalPenaltyCents)]]} />
            <DataTable headers={["Days overdue", "Loss rate"]} rows={data.assessment.rates.map(rate => [`${rate.minDays}-${rate.maxDays ?? "above"}`, `${(rate.rateBps / 100).toFixed(2)}%`])} />
            <DataTable headers={["Invoice", "Open balance", "ECL rate", "Required ECL", "Penalty"]} rows={assessmentPageRows.map((row) => { const index = assessmentRows.indexOf(row); return [row.invoiceNo, money(row.openAmountCents), `${(row.eclRateBps ?? 0) / 100}%`, money(row.eclCents), money(data.assessment!.penaltyRows[index]?.penaltyCents ?? 0)]; })} />
            <TablePager page={currentAssessmentPage} pages={assessmentPages} total={assessmentRows.length} onPage={setAssessmentPage} />
            <h3 className="font-semibold">Journal preview (not posted)</h3>
            {data.assessment.journalPreview.length ? <DataTable headers={["Account", "Debit", "Credit", "Purpose"]} rows={data.assessment.journalPreview.map(line => [line.acct, money(Math.round(line.dr * 100)), money(Math.round(line.cr * 100)), line.tag])} /> : <p className="text-sm text-muted-foreground">{data.assessment.adjustmentCents === 0 && data.assessment.totalPenaltyCents === 0 ? "No journal entry is required: penalties and the allowance adjustment are zero." : "A safe journal preview is unavailable until account mappings and existing allowance are reconciled. No entries will be posted."}</p>}
            <DataTable headers={["Close checklist", "Status", "Evidence"]} rows={data.checks.map(check => [check.label, check.status, check.detail])} />
            {!!data.capabilities.blockers.length && <div role="note" className="rounded-md border border-amber-300 p-3 text-sm"><p className="font-semibold">Posting remains blocked</p><ul className="list-disc pl-5">{data.capabilities.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul></div>}
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />I reviewed the selected period, effective rates, allowance adjustment, penalties and journal preview.</label>
            <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => setReviewOpen(false)}>Close review</Button><Button disabled={busy || !reviewed || !data.capabilities.canPost} onClick={() => { const commandId = postCommandId ?? newCommandId(); setPostCommandId(commandId); void mutate({ action: "post", period: data.period, commandId, assessmentToken: data.assessment!.assessmentToken }).then(() => { setPostCommandId(undefined); setReviewOpen(false); setActionStatus(`Period ${data.period} closed and the allowance adjustment posted.`); }).catch(() => undefined); }}>Confirm and post {data.period}</Button></div>
          </>}
        </DialogContent>
      </Dialog>
      <DataTable headers={["Aging bucket", "Open receivables"]} rows={data.buckets.map((bucket) => [bucket.label, money(bucket.openAmountCents)])} />
      <div className="flex flex-wrap items-end gap-3"><TextField label="Search aging" value={search} onChange={setSearch} /><Button variant="outline" onClick={() => setSearch("")}>Clear Filter</Button></div>
      <DataTable headers={["Invoice", "Customer", "Due date", "Days overdue", "Open amount"]} rows={agingPageRows.map((row) => [
        row.invoiceNo,
        <div key={`${row.invoiceNo}-customer`}><strong>{row.customerName}</strong><p className="text-muted-foreground">{row.customerCode || "No customer code"}</p></div>,
        row.dueDate || "Not recorded",
        row.daysOverdue,
        money(row.openAmountCents),
      ])} />
      <TablePager page={currentAgingPage} pages={agingPages} total={visible.length} onPage={setAgingPage} />
      {!visible.length && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No aging records match this search.</p>}
    </>
  );
}

export default function PeriodCloseEclPage() {
  return <ModulePage<PeriodCloseEclData> module="period-close-ecl" title="Period Close & ECL" description="Select an accounting month, review dated receivables and effective loss rates, and assess penalties and the allowance adjustment before closing.">{(context) => <PeriodClose {...context} />}</ModulePage>;
}
