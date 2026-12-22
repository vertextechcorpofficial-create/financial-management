"use client";

import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Phone,
  Search,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import type { CollectionFollowUpsData, FollowUpCustomerRecord } from "../../workflow-workspace/production";
import { money } from "../../workflow-workspace/domain/money";
import { DataTable, ModulePage, type ProductionPageContext } from "../../workflow-workspace/components/ModulePage";

const channels = ["Phone call", "Email", "Site visit", "SMS", "Other"];
const outcomes = [
  ["promise_to_pay", "Promise to pay"],
  ["payment_received", "Payment received"],
  ["disputed", "Disputed"],
  ["no_response", "No response"],
  ["left_message", "Left a message"],
  ["unable_to_reach", "Unable to reach"],
] as const;
const outcomeLabels: Record<string, string> = Object.fromEntries(outcomes);

function formatDate(value: string | null | undefined): string {
  if (!value) return "Not recorded";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(date);
}

function IconBox({ children, tone = "teal" }: { children: ReactNode; tone?: "teal" | "red" | "amber" | "green" }) {
  const tones = {
    teal: "bg-teal-50 text-teal-600 dark:bg-teal-950/40",
    red: "bg-red-50 text-red-500 dark:bg-red-950/40",
    amber: "bg-amber-50 text-amber-600 dark:bg-amber-950/40",
    green: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40",
  };
  return <span className={`grid size-8 place-items-center rounded-lg ${tones[tone]}`}>{children}</span>;
}

function StatusPill({ status }: { status: string }) {
  const styles = status === "kept" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : status === "broken" ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-700";
  return <Badge variant="outline" className={styles}>{status === "pending" ? "Pending" : status[0].toUpperCase() + status.slice(1)}</Badge>;
}

function FollowUpModal({
  open,
  onOpenChange,
  customers,
  initialCustomer,
  busy,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customers: FollowUpCustomerRecord[];
  initialCustomer: FollowUpCustomerRecord | null;
  busy: boolean;
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [customerCode, setCustomerCode] = useState(initialCustomer?.code || customers[0]?.code || "");
  const [followUpDate, setFollowUpDate] = useState(new Date().toISOString().slice(0, 10));
  const [channel, setChannel] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [outcome, setOutcome] = useState("");
  const [nextFollowUp, setNextFollowUp] = useState("");
  const [promiseAmount, setPromiseAmount] = useState("");
  const [noteText, setNoteText] = useState("");
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<number[]>([]);
  const customer = customers.find((candidate) => candidate.code === customerCode) || null;

  const toggleInvoice = (invoiceId: number) => {
    setSelectedInvoiceIds((current) => current.includes(invoiceId) ? current.filter((id) => id !== invoiceId) : [...current, invoiceId]);
  };
  const allInvoicesSelected = !!customer?.invoices.length && selectedInvoiceIds.length === customer.invoices.length;

  async function submit() {
    if (!customerCode || !followUpDate || !channel || !outcome || !noteText.trim() || !selectedInvoiceIds.length) {
      toast.error("Complete the required fields and select at least one invoice.");
      return;
    }
    const toastId = toast.loading("Saving follow-up...");
    await onSubmit({
      customerCode,
      followUpDate,
      commitmentDate: nextFollowUp || followUpDate,
      channel,
      contactPerson,
      outcome,
      nextFollowUp,
      promiseAmountCents: promiseAmount ? Math.round(Number(promiseAmount) * 100) : null,
      selectedInvoiceIds,
      noteText: noteText.trim(),
    }).then(() => {
      toast.success("Follow-up saved successfully.", { id: toastId });
    }).catch((reason) => {
      toast.error(reason instanceof Error ? reason.message : "The follow-up could not be saved.", { id: toastId });
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-7 py-5 text-left">
          <DialogTitle className="text-xl">Log collection follow-up</DialogTitle>
          <DialogDescription>Record the customer contact, outcome, and any payment promise.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5 px-7 py-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium sm:col-span-2"><span>Customer <span className="text-red-500">*</span></span>
              <div className="relative"><select className="h-11 w-full appearance-none rounded-lg border bg-background px-3 pr-10 font-normal" value={customerCode} onChange={(event) => { setCustomerCode(event.target.value); setSelectedInvoiceIds([]); }}><option value="">Select customer</option>{customers.map((candidate) => <option key={candidate.code} value={candidate.code}>{candidate.name}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-3.5 size-4 text-muted-foreground" /></div>
            </label>
            <label className="grid gap-1.5 text-sm font-medium"><span>Date of follow-up <span className="text-red-500">*</span></span><Input type="date" value={followUpDate} onChange={(event) => setFollowUpDate(event.target.value)} /></label>
            <label className="grid gap-1.5 text-sm font-medium"><span>Channel <span className="text-red-500">*</span></span><div className="relative"><select className="h-10 w-full appearance-none rounded-md border bg-background px-3 pr-10 font-normal" value={channel} onChange={(event) => setChannel(event.target.value)}><option value="">Select</option>{channels.map((value) => <option key={value}>{value}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-3 size-4 text-muted-foreground" /></div></label>
            <label className="grid gap-1.5 text-sm font-medium">Contact person<Input value={contactPerson} onChange={(event) => setContactPerson(event.target.value)} placeholder="Who you spoke with (optional)" /></label>
            <label className="grid gap-1.5 text-sm font-medium"><span>Outcome <span className="text-red-500">*</span></span><div className="relative"><select className="h-10 w-full appearance-none rounded-md border bg-background px-3 pr-10 font-normal" value={outcome} onChange={(event) => setOutcome(event.target.value)}><option value="">Select</option>{outcomes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-3 size-4 text-muted-foreground" /></div></label>
            <label className="grid gap-1.5 text-sm font-medium">Next follow-up<Input type="date" value={nextFollowUp} onChange={(event) => setNextFollowUp(event.target.value)} /><span className="text-xs font-normal text-muted-foreground">Optional reminder date</span></label>
            <label className="grid gap-1.5 text-sm font-medium">Promise amount<Input type="number" min="0" step="0.01" value={promiseAmount} onChange={(event) => setPromiseAmount(event.target.value)} placeholder="Optional" /><span className="text-xs font-normal text-muted-foreground">Required when outcome is Promise to pay</span></label>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between"><p className="text-sm font-medium">Invoices discussed <span className="text-red-500">*</span></p><Button type="button" variant="ghost" size="sm" className="h-7 text-xs text-teal-700" onClick={() => setSelectedInvoiceIds(allInvoicesSelected ? [] : customer?.invoices.map((invoice) => invoice.invoiceId) || [])}>{allInvoicesSelected ? "Clear all" : "Select all"}</Button></div>
            <div className="divide-y rounded-lg border">{customer?.invoices.map((invoice) => <label key={invoice.invoiceId} className="flex cursor-pointer items-center gap-3 px-3 py-3 text-sm hover:bg-muted/40"><input className="size-4 accent-teal-600" type="checkbox" checked={selectedInvoiceIds.includes(invoice.invoiceId)} onChange={() => toggleInvoice(invoice.invoiceId)} /><span className="font-mono text-xs">{invoice.invoiceNo}</span><strong>{money(invoice.openAmountCents)}</strong><span className="font-medium text-red-600">{invoice.daysOverdue} days overdue</span></label>) || <p className="p-3 text-sm text-muted-foreground">Select a customer to see overdue invoices.</p>}</div>
          </div>
          <label className="grid gap-1.5 text-sm font-medium"><span>What was discussed <span className="text-red-500">*</span></span><Textarea className="min-h-28" value={noteText} onChange={(event) => setNoteText(event.target.value)} placeholder="e.g. Spoke with AP; October bill is scheduled for the next check run." /></label>
        </div>
        <DialogFooter className="border-t px-7 py-4"><Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={busy} onClick={() => void submit()}>{busy ? "Saving..." : "Save follow-up"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FollowUps({ data, busy, mutate }: ProductionPageContext<CollectionFollowUpsData>) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [channelFilter, setChannelFilter] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [modalCustomer, setModalCustomer] = useState<FollowUpCustomerRecord | null>(null);
  const query = useDeferredValue(search.trim().toLowerCase());
  const followUpCustomers = data.customers.filter((customer) => `${customer.code} ${customer.name} ${customer.email} ${customer.phone}`.toLowerCase().includes(query));
  const pending = data.followUps.filter((followUp) => followUp.status === "pending");
  const kept = data.followUps.filter((followUp) => followUp.status === "kept");
  const broken = data.followUps.filter((followUp) => followUp.status === "broken");
  const needsFollowUp = followUpCustomers.filter((customer) => !pending.some((followUp) => followUp.customerCode === customer.code));
  const filteredFollowUps = useMemo(() => data.followUps.filter((followUp) => (statusFilter === "all" || followUp.status === statusFilter) && (channelFilter === "all" || followUp.channel === channelFilter)), [data.followUps, statusFilter, channelFilter]);

  function openModal(customer: FollowUpCustomerRecord | null) {
    setModalCustomer(customer);
    setModalOpen(true);
  }

  async function saveFollowUp(body: Record<string, unknown>) {
    await mutate(body);
    setModalOpen(false);
  }

  async function updateStatus(id: string, status: string) {
    const toastId = toast.loading(`Marking follow-up ${status}...`);
    try {
      await mutate({ commitmentId: id, status }, "PATCH");
      toast.success(`Follow-up marked ${status}.`, { id: toastId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The follow-up status could not be updated.", { id: toastId });
    }
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[["Customers to follow up", data.customers.length, <IconBox key="i" tone="teal"><Phone className="size-4" /></IconBox>, `${needsFollowUp.length} needing contact`], ["Open promises", money(pending.reduce((total, row) => total + row.committedAmountCents, 0)), <IconBox key="i" tone="teal"><Clock3 className="size-4" /></IconBox>, `${pending.length} promise(s) pending`], ["Broken promises", money(broken.reduce((total, row) => total + row.committedAmountCents, 0)), <IconBox key="i" tone="red"><AlertTriangle className="size-4" /></IconBox>, `${broken.length} missed promise(s)`], ["Promises kept", `${data.followUps.length ? Math.round((kept.length / data.followUps.length) * 100) : 0}%`, <IconBox key="i" tone="green"><CheckCircle2 className="size-4" /></IconBox>, `${kept.length} kept · ${broken.length} broken`]].map(([label, value, icon, detail]) => <Card key={String(label)}><CardContent className="px-4 py-3"><div className="flex items-center gap-2">{icon}<p className="text-sm font-medium text-muted-foreground">{label}</p></div><p className="mt-2 text-2xl font-bold tracking-tight">{value}</p><p className="mt-0.5 text-xs text-muted-foreground">{detail}</p></CardContent></Card>)}
      </div>
      <section className="rounded-xl border bg-card p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Needs follow-up</h2><p className="text-sm text-muted-foreground">Overdue customers with no pending promise</p></div><Button disabled={!data.capabilities.canLog || busy || !followUpCustomers.length} onClick={() => openModal(null)}><Phone className="mr-2 size-4" />Log follow-up</Button></div>
        <DataTable headers={["Customer", "Overdue", "Oldest", "Last follow-up", "Action"]} rows={needsFollowUp.slice(0, 8).map((customer) => [<div key={customer.id}><strong>{customer.name}</strong><p className="text-xs text-muted-foreground">{customer.overdueInvoiceCount} overdue invoice(s)</p></div>, money(customer.overdueAmountCents), formatDate(customer.oldestDueDate), <span key="last" className="text-muted-foreground">No pending follow-up</span>, <Button key="action" size="sm" disabled={!data.capabilities.canLog || busy} onClick={() => openModal(customer)}>Log follow-up</Button>])} />
      </section>
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-2"><select className="h-10 rounded-md border bg-background px-3 text-sm" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="pending">Pending</option><option value="kept">Kept</option><option value="broken">Broken</option></select><select className="h-10 rounded-md border bg-background px-3 text-sm" value={channelFilter} onChange={(event) => setChannelFilter(event.target.value)}><option value="all">All channels</option>{channels.map((channel) => <option key={channel}>{channel}</option>)}</select><div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-3 size-4 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search customer, contact, invoice" /></div></div>
        <div className="overflow-x-auto rounded-xl border bg-card"><DataTable headers={["Date", "Customer / Contact", "Channel", "Outcome & notes", "Promise to pay", "Next follow-up", "Status", "Action"]} rows={filteredFollowUps.filter((followUp) => !query || `${followUp.customerCode} ${followUp.invoiceNo} ${followUp.contactPerson}`.toLowerCase().includes(query)).map((followUp) => { const customer = data.customers.find((candidate) => candidate.code === followUp.customerCode); return [<div key="date">{formatDate(followUp.createdAt)}<p className="font-mono text-xs text-muted-foreground">FU-{followUp.id}</p></div>, <div key="customer"><strong>{customer?.name || followUp.customerCode}</strong><p className="text-xs text-muted-foreground">{followUp.contactPerson || customer?.email || "No contact recorded"}</p></div>, <span key="channel" className="text-muted-foreground">{followUp.channel || "Contact log"}</span>, <div key="notes"><strong>{outcomeLabels[followUp.outcome] || followUp.outcome || (followUp.commitmentType === "disputed" ? "Disputed" : "Promise to pay")}</strong><p className="max-w-xs text-xs text-muted-foreground">{followUp.noteText || `${followUp.noteCount} note(s) recorded`}</p></div>, money(followUp.committedAmountCents), formatDate(followUp.commitmentDate), <StatusPill key="status" status={followUp.status} />, followUp.status === "pending" ? <div key="actions" className="flex gap-1"><Button size="sm" variant="outline" disabled={busy} onClick={() => void updateStatus(followUp.id, "kept")}>Kept</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => void updateStatus(followUp.id, "broken")}>Broken</Button></div> : <span key="resolved" className="text-xs text-muted-foreground">Resolved</span>]; })} /></div>
      </section>
      <FollowUpModal key={`${modalOpen ? "open" : "closed"}-${modalCustomer?.code || "all"}`} open={modalOpen} onOpenChange={setModalOpen} customers={followUpCustomers} initialCustomer={modalCustomer} busy={busy} onSubmit={saveFollowUp} />
    </>
  );
}

export default function CollectionFollowUpsPage() {
  return <ModulePage<CollectionFollowUpsData> module="collection-follow-ups" title="Collection Follow Ups" description="Review overdue accounts and record collection contacts and payment commitments.">{(context) => <FollowUps {...context} />}</ModulePage>;
}
