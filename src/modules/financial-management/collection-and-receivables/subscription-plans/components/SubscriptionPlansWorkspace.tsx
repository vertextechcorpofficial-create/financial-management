"use client";

import { useDeferredValue, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { SubscriptionPlanRecord, SubscriptionPlansData } from "../../workflow-workspace/production";
import { money } from "../../workflow-workspace/domain/money";
import { choices, ModulePage, type ProductionPageContext } from "../../workflow-workspace/components/ModulePage";
import { CheckField, MoneyField, SelectField } from "../../workflow-workspace/components/controls";

const cycleNames: Record<number, string> = { 1: "Monthly", 3: "Quarterly", 6: "SemiAnnual", 12: "Annual" };

function PlanForm({
  current,
  busy,
  onSave,
  onCancel,
}: {
  current?: SubscriptionPlanRecord;
  busy: boolean;
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(current?.name || "");
  const [description, setDescription] = useState(current?.description || "");
  const [monthlyPriceCents, setMonthlyPriceCents] = useState<number | null>(current?.monthlyPriceCents ?? null);
  const [cycles, setCycles] = useState<number[]>(current?.cycles.length ? current.cycles : [1]);
  const [pricing, setPricing] = useState(current?.monthlyPriceCents === null ? "custom" : current ? "standard" : "");
  return (
    <DialogContent className="max-h-[90vh] overflow-y-auto p-0 sm:max-w-2xl">
      <DialogHeader className="border-b px-6 py-5 pr-14 text-left">
        <DialogTitle className="text-xl">{current ? `Edit plan — ${current.name}` : "Register subscription plan"}</DialogTitle>
        <DialogDescription className="sr-only">Configure plan pricing, allowed billing cycles, and inclusions.</DialogDescription>
      </DialogHeader>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!pricing) {
          toast.error("Select a pricing option before registering the plan.");
          return;
        }
        if (pricing === "standard" && (monthlyPriceCents === null || !Number.isFinite(monthlyPriceCents))) {
          toast.error("Enter a standard monthly price before registering the plan.");
          return;
        }
        void onSave({ action: "save", ...(current ? { id: current.id } : {}), name, description, monthlyPriceCents: pricing === "custom" ? null : monthlyPriceCents, cycles }).catch((reason) => toast.error(reason instanceof Error ? reason.message : "Plan could not be saved."));
      }}>
        <div className="grid gap-5 px-6 py-6 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-medium text-slate-600">Plan name <span className="text-destructive">*</span></span>
            <Input required value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm">
            <span className="font-medium text-slate-600">Pricing <span className="text-destructive">*</span></span>
            <select value={pricing} onChange={(event) => { setPricing(event.target.value); if (event.target.value === "custom") setMonthlyPriceCents(null); }} className="h-10 rounded-md border bg-background px-3">
              <option value="">— Select —</option>
              <option value="standard">Standard monthly price</option>
              <option value="custom">Custom — amount set on each subscription</option>
            </select>
          </label>
          <div className="min-w-0">
            <MoneyField label="Standard price per month (VAT-incl.)" required={pricing === "standard"} nullable={pricing !== "standard"} hideError onError={(message) => toast.error(message)} value={monthlyPriceCents} onChange={setMonthlyPriceCents} />
            <p className="mt-2 text-sm leading-5 text-muted-foreground">For VAT-registered customers; non-VAT and exempt customers are billed the same price net of VAT.</p>
          </div>
          <fieldset className="min-w-0">
            <legend className="mb-2 text-sm font-medium text-slate-600">Allowed billing cycles <span className="text-destructive">*</span></legend>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 pt-1">{[1, 3, 6, 12].map((cycle) => <CheckField key={cycle} label={cycleNames[cycle]} checked={cycles.includes(cycle)} onChange={(checked) => setCycles(checked ? [...cycles, cycle] : cycles.filter((value) => value !== cycle))} />)}</div>
          </fieldset>
          <label className="grid gap-1.5 text-sm sm:col-span-2">
            <span className="font-medium text-slate-600">Description / inclusions</span>
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={4} placeholder="Modules, user limits, support level..." className="w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]" />
          </label>
        </div>
        <div className="flex justify-end gap-2 border-t bg-muted/20 px-6 py-4">
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
          <Button disabled={busy || !name.trim() || !pricing || cycles.length === 0}>{current ? "Save changes" : "Register plan"}</Button>
        </div>
      </form>
    </DialogContent>
  );
}

function Plans({ data, busy, mutate }: ProductionPageContext<SubscriptionPlansData>) {
  const editWarningId = useId();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [pricing, setPricing] = useState("");
  const [editing, setEditing] = useState<SubscriptionPlanRecord | null | undefined>(undefined);
  const query = useDeferredValue(search.trim().toLowerCase());
  const visible = data.plans.filter((plan) => `${plan.id} ${plan.name} ${plan.description}`.toLowerCase().includes(query) && (!status || plan.status === status) && (!pricing || (plan.monthlyPriceCents === null ? "Custom" : "Standard") === pricing));
  const changeStatus = (plan: SubscriptionPlanRecord) => {
    const nextStatus = plan.status === "Active" ? "Inactive" : "Active";
    void mutate({ action: "status", id: plan.id, active: nextStatus === "Active" })
      .then(() => toast.success(`Plan ${nextStatus === "Active" ? "activated" : "deactivated"}.`))
      .catch((reason) => toast.error(reason instanceof Error ? reason.message : "Plan status could not be changed."));
  };

  return (
    <div className="space-y-4">
      {!data.capabilities.canEdit && <p id={editWarningId} role="status" className="rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground">{!data.actor.companyId
        ? "Your account has no assigned company. Ask an administrator to assign your ERP user to the correct company before viewing or changing subscription plans."
        : "Your role has read access. Finance Manager or administrator access is required to change subscription plan records."}</p>}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div className="flex flex-wrap items-end gap-3">
          {(data.actor.role === "ADMIN" || data.actor.role === "FM") && <Button className="h-11 rounded-xl bg-blue-600 px-5 text-base font-semibold shadow-sm hover:bg-blue-700" disabled={!data.capabilities.canEdit} aria-describedby={!data.capabilities.canEdit ? editWarningId : undefined} onClick={() => setEditing(null)}>+ Register plan</Button>}
          <SelectField label="Status" value={status} options={choices(["Active", "Inactive"])} onChange={setStatus} blank="All statuses" />
          <SelectField label="Pricing" value={pricing} options={choices(["Standard", "Custom"])} onChange={setPricing} blank="Any pricing" />
          <label className="grid min-w-[260px] gap-1.5 text-sm">
            <span className="sr-only">Search plans</span>
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search code, name, inclusions" className="h-11 rounded-xl bg-background" />
          </label>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">Prices are VAT-inclusive for VAT-registered customers. A price change applies to new subscriptions only; existing subscriptions keep their amount.</p>
      <div className="overflow-x-auto rounded-2xl border bg-white shadow-sm">
        <table className="min-w-[1120px] w-full text-left text-sm">
          <thead className="border-b bg-slate-50/80 text-xs uppercase tracking-wide text-slate-500"><tr>{["Code", "Plan", "Description / inclusions", "Standard price / month", "Billing cycles", "Subscriptions", "Status", "Actions"].map((header) => <th key={header} className="whitespace-nowrap px-4 py-4 font-semibold">{header}</th>)}</tr></thead>
          <tbody>{visible.map((plan) => <tr className="border-b last:border-0 align-middle hover:bg-slate-50/60" key={plan.id}>
            <td className="px-4 py-4 font-medium text-slate-600">{plan.id}</td>
            <td className="px-4 py-4 font-semibold text-slate-900">{plan.name}</td>
            <td className="max-w-[270px] px-4 py-4 text-slate-500">{plan.description || "No inclusions recorded."}</td>
            <td className="whitespace-nowrap px-4 py-4 text-right font-medium text-slate-700">{plan.monthlyPriceCents === null ? "Custom per subscription" : money(plan.monthlyPriceCents)}</td>
            <td className="whitespace-nowrap px-4 py-4 text-slate-700">{plan.cycles.length === 4 ? "All cycles" : plan.cycles.map((cycle) => cycleNames[cycle] || cycle).join(", ") || "None"}</td>
            <td className="px-4 py-4 text-center text-slate-700">—</td>
            <td className="px-4 py-4"><span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${plan.status === "Active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}><span className={`size-2 rounded-full ${plan.status === "Active" ? "bg-emerald-600" : "bg-slate-400"}`} />{plan.status}</span></td>
            <td className="px-4 py-4"><div className="flex items-center gap-2">{data.capabilities.canEdit && <><Button size="sm" variant="outline" className="rounded-lg" disabled={busy} onClick={() => setEditing(plan)}>Edit</Button><Button size="sm" variant="outline" className="rounded-lg" disabled={busy || (plan.status === "Active" && data.plans.filter((candidate) => candidate.status === "Active").length === 1)} onClick={() => changeStatus(plan)}>{plan.status === "Active" ? "Deactivate" : "Activate"}</Button></>}</div></td>
          </tr>)}{!visible.length && <tr><td colSpan={8} className="p-12 text-center text-muted-foreground">No plans match these filters.</td></tr>}</tbody>
        </table>
      </div>
      <Dialog open={editing !== undefined} onOpenChange={(open) => { if (!open) setEditing(undefined); }}>
        {editing !== undefined && <PlanForm current={editing || undefined} busy={busy} onCancel={() => setEditing(undefined)} onSave={async (body) => { await mutate(body); toast.success(editing ? "Subscription plan updated." : "Subscription plan created."); setEditing(undefined); }} />}
      </Dialog>
    </div>
  );
}

export default function SubscriptionPlansPage() {
  return <ModulePage<SubscriptionPlansData> module="subscription-plans" title="Subscription Plans" description="Manage live subscription plan pricing and available billing cycles.">{(context) => <Plans {...context} />}</ModulePage>;
}
