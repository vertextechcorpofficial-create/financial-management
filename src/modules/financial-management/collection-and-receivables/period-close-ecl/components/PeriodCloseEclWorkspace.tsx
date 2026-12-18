"use client";

import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import type { PeriodCloseEclData } from "../../workflow-workspace/production";
import { money } from "../../workflow-workspace/domain/money";
import { DataTable, ModulePage, Summary, type ProductionPageContext } from "../../workflow-workspace/components/ModulePage";
import { TextField } from "../../workflow-workspace/components/controls";

function PeriodClose({ data, busy, mutate }: ProductionPageContext<PeriodCloseEclData>) {
  const [search, setSearch] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [actionStatus, setActionStatus] = useState("");
  const [postCommandId, setPostCommandId] = useState<string>();
  const [reopenCommandId, setReopenCommandId] = useState<string>();
  const query = useDeferredValue(search.trim().toLowerCase());
  const totalOpen = data.aging.reduce((total, row) => total + row.openAmountCents, 0);
  const overdueOpen = data.aging.filter((row) => row.daysOverdue > 0).reduce((total, row) => total + row.openAmountCents, 0);
  const visible = data.aging.filter((row) => `${row.invoiceNo} ${row.customerName} ${row.customerCode}`.toLowerCase().includes(query));
  return (
    <>
      <Summary items={[["Business date", data.businessDate], ["Open receivables", money(totalOpen)], ["Overdue receivables", money(overdueOpen)], ["Aging invoices", data.aging.length]]} />
      <section className="space-y-4 rounded-lg border border-amber-300/70 bg-amber-50/50 p-4 dark:bg-amber-950/20">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="font-semibold">Period close and ECL controls</h2><p className="mt-1 text-sm text-muted-foreground">{data.capabilities.reason}</p></div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !data.capabilities.canAssess} title={data.capabilities.canAssess ? "Calculate using live aging and configured ECL rates" : data.capabilities.reason} onClick={() => { setActionStatus(""); void mutate({ action: "assess" }).then(() => setActionStatus("Assessment completed from the live aging snapshot.")).catch(() => undefined); }}>Assess penalties and ECL</Button>
             <Button variant="outline" disabled={busy || !data.capabilities.canPost} title={data.capabilities.canPost ? "Post the balanced period-close transaction" : data.capabilities.reason} onClick={() => { const commandId = postCommandId ?? globalThis.crypto?.randomUUID?.(); setPostCommandId(commandId); setActionStatus(""); void mutate({ action: "post", ...(commandId ? { commandId } : {}) }).then(() => { setPostCommandId(undefined); setActionStatus("Period close and ECL were posted."); }).catch(() => undefined); }}>Review and post</Button>
          </div>
        </div>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-md border bg-background/60 p-3"><p className="font-medium">ECL rates</p><p className="text-muted-foreground">{data.ecl.configured ? `${data.ecl.rateCount} configured rate row(s)` : data.ecl.reason}</p></div>
          <div className="rounded-md border bg-background/60 p-3"><p className="font-medium">Latest close</p><p className="text-muted-foreground">{data.capabilities.latestClose ? `${data.capabilities.latestClose.period || "Unlabelled period"} · ${data.capabilities.latestClose.status}` : "No period close has been recorded."}</p></div>
        </div>
        {!!data.capabilities.blockers.length && <div className="rounded-md border border-amber-300/70 bg-background/60 p-3"><p className="font-medium">Posting requirements</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{data.capabilities.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul></div>}
        {data.capabilities.mappingTable && <p className="text-xs text-muted-foreground">Account mappings resolved from {data.capabilities.mappingTable}; account codes are not hardcoded.</p>}
        {actionStatus && <p role="status" className="text-sm text-emerald-700">{actionStatus}</p>}
         {data.capabilities.latestClose && <div className="flex flex-wrap items-end gap-3 border-t pt-3"><TextField label="Reopen reason" value={reopenReason} onChange={setReopenReason} /><Button variant="outline" disabled={busy || !data.capabilities.canReopen || !reopenReason.trim()} title={data.capabilities.canReopen ? "Reverse the latest close in one transaction" : data.capabilities.reason} onClick={() => { const commandId = reopenCommandId ?? globalThis.crypto?.randomUUID?.(); setReopenCommandId(commandId); setActionStatus(""); void mutate({ action: "reopen", reason: reopenReason.trim(), ...(commandId ? { commandId } : {}) }).then(() => { setReopenCommandId(undefined); setReopenReason(""); setActionStatus("Latest period close was reopened with a reversal event."); }).catch(() => undefined); }}>Reopen latest close</Button></div>}
      </section>
      <DataTable headers={["Aging bucket", "Open receivables"]} rows={data.buckets.map((bucket) => [bucket.label, money(bucket.openAmountCents)])} />
      <div className="flex flex-wrap items-end gap-3"><TextField label="Search aging" value={search} onChange={setSearch} /><Button variant="outline" onClick={() => setSearch("")}>Clear Filter</Button></div>
      <DataTable headers={["Invoice", "Customer", "Due date", "Days overdue", "Open amount"]} rows={visible.map((row) => [
        row.invoiceNo,
        <div key={`${row.invoiceNo}-customer`}><strong>{row.customerName}</strong><p className="text-muted-foreground">{row.customerCode || "No customer code"}</p></div>,
        row.dueDate || "Not recorded",
        row.daysOverdue,
        money(row.openAmountCents),
      ])} />
      {!visible.length && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No aging records match this search.</p>}
    </>
  );
}

export default function PeriodCloseEclPage() {
  return <ModulePage<PeriodCloseEclData> module="period-close-ecl" title="Period Close & ECL" description="Review live receivables aging, assess configured ECL rates, and post only when the server confirms the transactional ledger contract.">{(context) => <PeriodClose {...context} />}</ModulePage>;
}
