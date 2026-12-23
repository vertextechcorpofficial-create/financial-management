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

function formatLongDate(value: string | null | undefined): string {
  if (!value) return "Not recorded";
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(
      new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
    );
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(date);
}

function TablePager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (page: number) => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground"><span>Page {page} of {pages} · {total} invoices</span><div className="flex gap-1"><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button></div></div>;
}

export function PeriodClose({ data, busy, mutate }: ProductionPageContext<PeriodCloseEclData>) {
  const [search, setSearch] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [actionStatus, setActionStatus] = useState("");
  const [postCommandId, setPostCommandId] = useState<string>();
  const [provisionCommandId, setProvisionCommandId] = useState<string>();
  const [reopenCommandId, setReopenCommandId] = useState<string>();
  const [mappingCommandId, setMappingCommandId] = useState<string>();
  const [recognitionCommandId, setRecognitionCommandId] = useState<string>();
  const [scheduleCommandId, setScheduleCommandId] = useState<string>();
  const [schedule, setSchedule] = useState({ sourceEntryId: "", obligationKind: "subscription", obligationId: "", startDate: "", endDate: "", amountCents: "", reason: "" });
  const [writeoffInvoice, setWriteoffInvoice] = useState("");
  const [writeoffReason, setWriteoffReason] = useState("");
  const [writeoffCommand, setWriteoffCommand] = useState<{ key: string; id: string }>();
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
  const writeoffAction = (action: string, requestId: string) => {
    const key = `${action}:${requestId}:${writeoffReason}`;
    const commandId = writeoffCommand?.key === key ? writeoffCommand.id : newCommandId();
    setWriteoffCommand({ key, id: commandId });
    void mutate({ action: `writeoff-${action}`, requestId, reason: writeoffReason, commandId, period: data.period }).then(() => { setWriteoffCommand(undefined); setActionStatus(`Write-off ${action} recorded. No financial write-off was posted.`); }).catch(() => undefined);
  };
  return (
    <>
      <div className="flex flex-wrap items-end gap-4 rounded-lg border p-4">
        <label className="grid gap-1 text-sm font-medium">Accounting period<input aria-label="Accounting period" type="month" min="1900-01" max={data.businessDate.slice(0, 7)} value={data.period} disabled={busy} className="rounded-md border bg-background px-3 py-2" onChange={(event) => { const period = event.target.value; if (!period) return; setReviewed(false); setReviewOpen(false); setPostCommandId(undefined); setProvisionCommandId(undefined); setRecognitionCommandId(undefined); setActionStatus(""); void mutate({ action: "capability", period }).catch(() => undefined); }} /></label>
        <p className="text-sm text-muted-foreground">As of {formatLongDate(data.asOfDate)}. Current-month assessments are provisional; only completed, unlocked months can close.</p>
      </div>
      <Summary items={[["As-of date", formatLongDate(data.asOfDate)], ["Open receivables", money(totalOpen)], ["Overdue receivables", money(overdueOpen)], ["Aging invoices", data.aging.length]]} />
       <section className="space-y-5 rounded-xl border bg-card p-5 shadow-sm">
         <div className="flex flex-col gap-4 border-b pb-4 lg:flex-row lg:items-start lg:justify-between">
           <div className="space-y-1.5">
             <div className="flex flex-wrap items-center gap-2">
               <h2 className="text-base font-semibold">Period close and ECL controls</h2>
               <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${data.capabilities.canAssess ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"}`}>
                 {data.capabilities.canAssess ? "Ready to assess" : "Action required"}
               </span>
             </div>
             <p className="max-w-2xl text-sm text-muted-foreground">{data.capabilities.reason}</p>
           </div>
           <div className="flex shrink-0 flex-wrap gap-2">
             <Button disabled={busy || !data.capabilities.canAssess} title={data.capabilities.canAssess ? "Calculate at the selected cutoff using effective ECL rates" : data.capabilities.reason} onClick={() => { setActionStatus(""); setReviewed(false); setPostCommandId(undefined); setProvisionCommandId(undefined); void mutate({ action: "assess", period: data.period }).then(() => { setActionStatus("Read-only assessment completed for the selected cutoff."); setReviewOpen(true); }).catch(() => undefined); }}>Assess penalties and ECL</Button>
             <Button variant="outline" disabled={busy || !data.assessment} onClick={() => { setReviewed(false); setReviewOpen(true); }}>Review assessment</Button>
           </div>
         </div>
         <div className="grid gap-3 md:grid-cols-2">
           <div className="rounded-lg border bg-muted/20 p-4">
             <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">ECL rates</p>
             <p className="mt-2 text-sm font-medium">{data.ecl.configured ? `${data.ecl.rateCount} configured rate row(s)` : "Not configured"}</p>
             {!data.ecl.configured && <p className="mt-1 text-sm text-muted-foreground">{data.ecl.reason}</p>}
           </div>
           <div className="rounded-lg border bg-muted/20 p-4">
             <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Latest close</p>
             <p className="mt-2 text-sm font-medium">{data.capabilities.latestClose ? `${data.capabilities.latestClose.period || "Unlabelled period"} · ${data.capabilities.latestClose.status}` : "No period close recorded"}</p>
             {!data.capabilities.latestClose && <p className="mt-1 text-sm text-muted-foreground">This will be the first close recorded for the company.</p>}
           </div>
           <div className="rounded-lg border bg-muted/20 p-4 md:col-span-2">
             <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
               <div>
                 <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">AR CGL internal namespace</p>
                 <p className="mt-2 text-sm font-medium">{data.capabilities.arMappingNamespace === "initialized" ? "Initialized and audited" : data.capabilities.arMappingNamespace === "partial" ? "Partially initialized" : "Not initialized"}</p>
                 <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{data.capabilities.arMappingNamespace === "initialized" ? "All required AR mappings are present in the authoritative cgl_postings snapshot." : data.capabilities.arMappingNamespace === "partial" ? "Posting remains blocked until the AR mapping namespace is complete." : "No audited AR internal namespace mappings are present."}</p>
               </div>
               {data.capabilities.canInitializeArMappings && <Button variant="outline" disabled={busy} onClick={() => { const commandId = mappingCommandId ?? newCommandId(); setMappingCommandId(commandId); setActionStatus(""); void mutate({ action: "initialize-mappings", period: data.period, commandId }).then(() => { setMappingCommandId(undefined); setActionStatus("AR ledger mappings were initialized as an audited master event and are ready for review."); }).catch(() => undefined); }}>Initialize mappings</Button>}
             </div>
           </div>
         </div>
          {!!data.capabilities.blockers.length && <div className="rounded-xl border border-amber-300/70 bg-amber-50/60 p-4 dark:bg-amber-950/20 sm:p-5">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300" aria-hidden="true">!</span>
              <div className="min-w-0 flex-1"><p className="font-semibold">Posting requirements</p><p className="mt-1 text-sm leading-5 text-muted-foreground">Resolve these items before the selected period can be posted or closed.</p><ul className="mt-4 grid gap-2.5 text-sm leading-5 text-muted-foreground lg:grid-cols-2">{data.capabilities.blockers.map((blocker) => <li className="flex min-w-0 items-start gap-2 rounded-md border border-amber-200/80 bg-background/60 px-3 py-2.5 dark:border-amber-900/60" key={blocker}><span className="mt-2 size-1.5 shrink-0 rounded-full bg-amber-600" aria-hidden="true" /><span className="min-w-0">{blocker}</span></li>)}</ul></div>
            </div>
          </div>}
         {data.capabilities.mappingTable && <p className="text-xs text-muted-foreground">Account mappings resolved from {data.capabilities.mappingTable}; account codes are not hardcoded.</p>}
         {actionStatus && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">{actionStatus}</p>}
         {data.capabilities.latestClose && <div className="space-y-3 border-t pt-4"><div><p className="font-medium">Reopen latest close</p>{!data.capabilities.canReopen && <p className="mt-1 text-sm text-muted-foreground">FM authorization and the latest closed period are required to reopen. Later closed periods must be reopened first.</p>}</div><div className="flex flex-col gap-3 sm:flex-row sm:items-end"><TextField label="Reopen reason" value={reopenReason} onChange={value => { setReopenReason(value); setReopenCommandId(undefined); }} /><Button className="sm:mb-0.5" variant="outline" disabled={busy || !data.capabilities.canReopen || !reopenReason.trim()} title={data.capabilities.canReopen ? "Unlock the latest close; reverse its legacy combined-close journal if present. Independent recognition and provision journals remain posted." : data.capabilities.reason} onClick={() => { const commandId = reopenCommandId ?? newCommandId(); setReopenCommandId(commandId); setActionStatus(""); void mutate({ action: "reopen", reason: reopenReason.trim(), closeId: data.capabilities.latestClose!.id, commandId }).then(() => { setReopenCommandId(undefined); setReopenReason(""); setActionStatus("Latest period close was reopened with an audit event. Independent provisions and recognition remain posted."); }).catch(() => undefined); }}>Reopen latest close</Button></div></div>}
       </section>
      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="font-semibold">Daily deferred-revenue recognition</h2>
        <p className="text-sm text-muted-foreground">Create immutable schedules only for existing subscription or service obligations funded by a company-scoped deferred-revenue journal. Recognition is separate from assessment and close. Amounts are whole centavos, allocated over inclusive service dates.</p>
         <DataTable headers={["Obligation", "Funding journal", "Service dates", "Prepaid amount"]} rows={data.recognition.schedules.map(row => [`${row.obligationKind}: ${row.obligationId}`, row.sourceEntryId, `${formatLongDate(row.startDate)} to ${formatLongDate(row.endDate)}`, money(row.amountCents)])} />
        {data.recognition.blockers.length > 0 && <ul className="list-disc pl-5 text-sm text-muted-foreground">{data.recognition.blockers.map(item => <li key={item}>{item}</li>)}</ul>}
         <p className="text-sm">Due through {formatLongDate(data.asOfDate)}: {money(data.recognition.dueCents)}</p>
        {data.recognition.canManage && <>
          <details className="rounded-md border p-3"><summary className="cursor-pointer text-sm font-medium">Add funded obligation schedule</summary><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <TextField label="Funding journal ID" value={schedule.sourceEntryId} onChange={value => { setScheduleCommandId(undefined); setSchedule({ ...schedule, sourceEntryId: value }); }} />
            <label className="grid gap-1 text-sm">Obligation type<select className="rounded-md border bg-background p-2" value={schedule.obligationKind} onChange={event => { setScheduleCommandId(undefined); setSchedule({ ...schedule, obligationKind: event.target.value }); }}><option value="subscription">Subscription</option><option value="service">Service invoice</option></select></label>
            <TextField label="Existing obligation ID" value={schedule.obligationId} onChange={value => { setScheduleCommandId(undefined); setSchedule({ ...schedule, obligationId: value }); }} />
            <TextField label="Service start (YYYY-MM-DD)" value={schedule.startDate} onChange={value => { setScheduleCommandId(undefined); setSchedule({ ...schedule, startDate: value }); }} />
            <TextField label="Service end (YYYY-MM-DD)" value={schedule.endDate} onChange={value => { setScheduleCommandId(undefined); setSchedule({ ...schedule, endDate: value }); }} />
            <TextField label="Prepaid amount (centavos)" value={schedule.amountCents} onChange={value => { setScheduleCommandId(undefined); setSchedule({ ...schedule, amountCents: value }); }} />
            <TextField label="Evidence / reason" value={schedule.reason} onChange={value => { setScheduleCommandId(undefined); setSchedule({ ...schedule, reason: value }); }} />
          </div><Button className="mt-3" variant="outline" disabled={busy || !schedule.reason.trim()} onClick={() => { const commandId = scheduleCommandId ?? newCommandId(); setScheduleCommandId(commandId); void mutate({ action: "schedule", period: data.period, commandId, schedule: { ...schedule, amountCents: Number(schedule.amountCents) } }).then(() => { setScheduleCommandId(undefined); setActionStatus("Funded revenue schedule saved with an audit event."); }).catch(() => undefined); }}>Save funded schedule</Button></details>
           <Button variant="outline" disabled={busy || data.recognition.blockers.length > 0 || data.recognition.dueCents === 0} onClick={() => { const commandId = recognitionCommandId ?? newCommandId(); setRecognitionCommandId(commandId); void mutate({ action: "recognize", period: data.period, commandId }).then(() => { setRecognitionCommandId(undefined); setReviewed(false); setActionStatus(`Revenue recognized through ${formatLongDate(data.asOfDate)}. Run a fresh assessment before closing.`); }).catch(() => undefined); }}>Recognize revenue through {formatLongDate(data.asOfDate)}</Button>
        </>}
      </section>
      <DataTable headers={["Close checklist", "Status", "Evidence"]} rows={data.checks.map(check => [check.label, check.status, check.detail])} />
      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="font-semibold">Bad-debt write-off approvals</h2>
        <p className="text-sm text-muted-foreground">AR recommends current invoices over 90 days overdue, FM reviews and a separate GM approves. Approval does not clear the receivable or post a write-off. Invoice-level ledger reconciliation is required before financial execution.</p>
        {!data.writeoffsAvailable && <p role="alert" className="text-sm">Write-off records are unavailable. Approval actions are disabled.</p>}
        <div className="flex flex-wrap items-end gap-3"><TextField label="Evidence / decision reason" value={writeoffReason} onChange={setWriteoffReason} />{["AR", "ADMIN"].includes(data.actor.role) && <><TextField label="Current overdue invoice number" value={writeoffInvoice} onChange={setWriteoffInvoice} /><Button variant="outline" disabled={busy || !data.writeoffsAvailable || !writeoffReason.trim() || !writeoffInvoice.trim()} onClick={() => writeoffAction("recommend", writeoffInvoice.trim())}>Recommend write-off</Button></>}</div>
        <DataTable headers={["Invoice / request", "Principal", "Stage", "Action"]} rows={data.writeoffs.map(row => [row.invoice_no || String(row.invoice_id || row.id), money(row.principal_cents), row.status, <div className="flex flex-wrap gap-2" key={row.id}>{row.status === "RECOMMENDED" && ["FM", "ADMIN"].includes(data.actor.role) && <Button size="sm" variant="outline" disabled={busy || !writeoffReason.trim()} onClick={() => writeoffAction("review", row.id)}>FM review</Button>}{row.status === "FM_REVIEWED" && ["GM", "ADMIN"].includes(data.actor.role) && <Button size="sm" variant="outline" disabled={busy || !writeoffReason.trim()} onClick={() => writeoffAction("approve", row.id)}>GM approve</Button>}{["RECOMMENDED", "FM_REVIEWED"].includes(row.status) && ["FM", "GM", "ADMIN"].includes(data.actor.role) && <Button size="sm" variant="outline" disabled={busy || !writeoffReason.trim()} onClick={() => writeoffAction("reject", row.id)}>Reject</Button>}</div>])} />
      </section>
      <Dialog open={reviewOpen && Boolean(data.assessment)} onOpenChange={setReviewOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
           <DialogHeader><DialogTitle>Assessment review: {data.period}</DialogTitle><DialogDescription>Cutoff {formatLongDate(data.asOfDate)}. Reviewing this assessment does not post journals or close the month.</DialogDescription></DialogHeader>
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
             <p className="text-sm text-muted-foreground">Provisioning posts the reviewed adjustment and penalties without closing. Run a fresh assessment after provisioning; close only locks the period once all six checks pass.</p>
             <Button variant="outline" disabled={busy || !reviewed || !["FM", "ADMIN"].includes(data.actor.role) || data.assessment.adjustmentCents === null || data.assessment.adjustmentCents === 0 && data.assessment.totalPenaltyCents === 0} onClick={() => { const commandId = provisionCommandId ?? newCommandId(); setProvisionCommandId(commandId); void mutate({ action: "provision", period: data.period, commandId, assessmentToken: data.assessment!.assessmentToken }).then(() => { setProvisionCommandId(undefined); setReviewed(false); setReviewOpen(false); setActionStatus("Reviewed provision posted. The period remains open; run and review a fresh assessment before closing."); }).catch(() => undefined); }}>Post reviewed provision (keep period open)</Button>
             <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => setReviewOpen(false)}>Close review</Button><Button disabled={busy || !reviewed || !data.capabilities.canPost || data.assessment.adjustmentCents !== 0 || data.assessment.totalPenaltyCents !== 0} onClick={() => { const commandId = postCommandId ?? newCommandId(); setPostCommandId(commandId); void mutate({ action: "post", period: data.period, commandId, assessmentToken: data.assessment!.assessmentToken }).then(() => { setPostCommandId(undefined); setReviewOpen(false); setActionStatus(`Period ${data.period} closed. Previously posted provisions remain unchanged.`); }).catch(() => undefined); }}>Confirm and close {data.period}</Button></div>
          </>}
        </DialogContent>
      </Dialog>
      <DataTable headers={["Aging bucket", "Open receivables"]} rows={data.buckets.map((bucket) => [bucket.label, money(bucket.openAmountCents)])} />
      <div className="flex flex-wrap items-end gap-3"><TextField label="Search aging" value={search} onChange={setSearch} /><Button variant="outline" onClick={() => setSearch("")}>Clear Filter</Button></div>
      <DataTable headers={["Invoice", "Customer", "Due date", "Days overdue", "Open amount"]} rows={agingPageRows.map((row) => [
        row.invoiceNo,
        <div key={`${row.invoiceNo}-customer`}><strong>{row.customerName}</strong><p className="text-muted-foreground">{row.customerCode || "No customer code"}</p></div>,
         formatLongDate(row.dueDate),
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
