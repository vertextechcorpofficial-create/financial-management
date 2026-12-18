"use client";

import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import type { CollectionFollowUpsData } from "../../workflow-workspace/production";
import { money } from "../../workflow-workspace/domain/money";
import { DataTable, ModulePage, Summary, type ProductionPageContext } from "../../workflow-workspace/components/ModulePage";
import { TextField } from "../../workflow-workspace/components/controls";

function FollowUps({ data }: ProductionPageContext<CollectionFollowUpsData>) {
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim().toLowerCase());
  const customers = data.customers.filter((customer) => `${customer.code} ${customer.name} ${customer.email} ${customer.phone}`.toLowerCase().includes(query));
  const overdueTotal = data.customers.reduce((total, customer) => total + customer.overdueAmountCents, 0);
  return (
    <>
      <Summary items={[["Accounts needing contact", data.customers.length], ["Overdue receivables", money(overdueTotal)], ["Overdue invoices", data.customers.reduce((total, customer) => total + customer.overdueInvoiceCount, 0)], ["Recorded follow-ups", data.followUps.length]]} />
      <section className="space-y-3 rounded-lg border border-amber-300/70 bg-amber-50/50 p-4 dark:bg-amber-950/20">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">Contact logging is unavailable</h2><p className="mt-1 text-sm text-muted-foreground">{data.capabilities.reason}</p></div><Button variant="outline" disabled title={data.capabilities.reason}>Log Follow-Up</Button></div>
        <p className="text-xs text-muted-foreground">The table below is a live read model from customer and posted-invoice records. No contact or promise is written from this screen.</p>
      </section>
      <div className="flex flex-wrap items-end gap-3"><TextField label="Search overdue accounts" value={search} onChange={setSearch} /><Button variant="outline" onClick={() => setSearch("")}>Clear Filter</Button></div>
      <DataTable headers={["Customer", "Contact", "Overdue invoices", "Overdue amount", "Oldest due date", "Action"]} rows={customers.map((customer) => [
        <div key={customer.id}><strong>{customer.name}</strong><p className="text-muted-foreground">{customer.code || "No customer code"}</p></div>,
        <div key="contact"><p>{customer.email || "No email"}</p><p>{customer.phone || "No phone"}</p></div>,
        customer.overdueInvoiceCount,
        money(customer.overdueAmountCents),
        customer.oldestDueDate || "Not recorded",
        <Button key="unavailable" size="sm" variant="outline" disabled title={data.capabilities.reason}>Contact logging unavailable</Button>,
      ])} />
      {!customers.length && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No overdue customer records match this search.</p>}
    </>
  );
}

export default function CollectionFollowUpsPage() {
  return <ModulePage<CollectionFollowUpsData> module="collection-follow-ups" title="Collection Follow Ups" description="Review live overdue accounts and their contact details before follow-up logging is provisioned.">{(context) => <FollowUps {...context} />}</ModulePage>;
}
