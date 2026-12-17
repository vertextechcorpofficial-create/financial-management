"use client";

import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import type { PeriodCloseEclData } from "../../workflow-workspace/production";
import { money } from "../../workflow-workspace/domain/money";
import { DataTable, ModulePage, Summary, type ProductionPageContext } from "../../workflow-workspace/components/ModulePage";
import { TextField } from "../../workflow-workspace/components/controls";

function PeriodClose({ data }: ProductionPageContext<PeriodCloseEclData>) {
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim().toLowerCase());
  const totalOpen = data.aging.reduce((total, row) => total + row.openAmountCents, 0);
  const overdueOpen = data.aging.filter((row) => row.daysOverdue > 0).reduce((total, row) => total + row.openAmountCents, 0);
  const visible = data.aging.filter((row) => `${row.invoiceNo} ${row.customerName} ${row.customerCode}`.toLowerCase().includes(query));
  return (
    <>
      <Summary items={[["Business date", data.businessDate], ["Open receivables", money(totalOpen)], ["Overdue receivables", money(overdueOpen)], ["Aging invoices", data.aging.length]]} />
      <section className="space-y-3 rounded-lg border border-amber-300/70 bg-amber-50/50 p-4 dark:bg-amber-950/20">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">Period close and ECL posting unavailable</h2><p className="mt-1 text-sm text-muted-foreground">{data.capabilities.reason}</p></div><Button variant="outline" disabled title={data.capabilities.reason}>Review and Post ECL</Button></div>
        <p className="text-xs text-muted-foreground">{data.ecl.reason}</p>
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
  return <ModulePage<PeriodCloseEclData> module="period-close-ecl" title="Period Close & ECL" description="Review live receivables aging while authoritative ECL and period-close posting contracts are provisioned.">{(context) => <PeriodClose {...context} />}</ModulePage>;
}
