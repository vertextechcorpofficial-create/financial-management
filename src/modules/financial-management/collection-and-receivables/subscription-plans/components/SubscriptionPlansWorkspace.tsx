"use client";

import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import type { SubscriptionPlanRecord, SubscriptionPlansData } from "../../workflow-workspace/production";
import { money } from "../../workflow-workspace/domain/money";
import { choices, ModulePage, statusBadge, Summary, type ProductionPageContext } from "../../workflow-workspace/components/ModulePage";
import { CheckField, DataTable, MoneyField, SelectField, TextField } from "../../workflow-workspace/components/controls";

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
  const [error, setError] = useState("");
  return (
    <form className="space-y-4 rounded-lg border bg-muted/20 p-4" onSubmit={(event) => {
      event.preventDefault();
      setError("");
      void onSave({ action: "save", ...(current ? { id: current.id } : {}), name, description, monthlyPriceCents, cycles }).catch((reason) => setError(reason instanceof Error ? reason.message : "Plan could not be saved."));
    }}>
      <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">{current ? "Edit plan" : "Register plan"}</h2><Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button></div>
      <TextField label="Plan name *" required value={name} onChange={setName} />
      <TextField label="Description / inclusions" value={description} onChange={setDescription} />
      <MoneyField label="Monthly VAT-inclusive price (blank = custom)" nullable value={monthlyPriceCents} onChange={setMonthlyPriceCents} />
      <fieldset className="flex flex-wrap gap-4"><legend className="mb-2 text-sm font-medium">Allowed billing cycles *</legend>{[1, 3, 6, 12].map((cycle) => <CheckField key={cycle} label={cycleNames[cycle]} checked={cycles.includes(cycle)} onChange={(checked) => setCycles(checked ? [...cycles, cycle] : cycles.filter((value) => value !== cycle))} />)}</fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={busy || !name.trim() || cycles.length === 0}>Save Plan</Button>
    </form>
  );
}

function Plans({ data, busy, mutate }: ProductionPageContext<SubscriptionPlansData>) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [pricing, setPricing] = useState("");
  const [editing, setEditing] = useState<SubscriptionPlanRecord | null | undefined>(undefined);
  const query = useDeferredValue(search.trim().toLowerCase());
  const visible = data.plans.filter((plan) => `${plan.name} ${plan.description}`.toLowerCase().includes(query) && (!status || plan.status === status) && (!pricing || (plan.monthlyPriceCents === null ? "Custom" : "Standard") === pricing));
  return (
    <>
      <Summary items={[["Plans", data.plans.length], ["Active", data.plans.filter((plan) => plan.status === "Active").length], ["Custom pricing", data.plans.filter((plan) => plan.monthlyPriceCents === null).length]]} />
      {!data.capabilities.canEdit && <p role="status" className="rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground">{!data.actor.companyId
        ? "Your account has no assigned company. Ask an administrator to assign your ERP user to the correct company before viewing or changing subscription plans."
        : "Your role has read access. Finance Manager or administrator access is required to change subscription plan records."}</p>}
      {data.capabilities.canEdit && editing !== undefined && <PlanForm current={editing || undefined} busy={busy} onCancel={() => setEditing(undefined)} onSave={async (body) => { await mutate(body); setEditing(undefined); }} />}
      <div className="flex flex-wrap items-end gap-3">
        <TextField label="Search plans" value={search} onChange={setSearch} />
        <SelectField label="Status" value={status} options={choices(["Active", "Inactive"])} onChange={setStatus} />
        <SelectField label="Pricing" value={pricing} options={choices(["Standard", "Custom"])} onChange={setPricing} />
        <Button variant="outline" onClick={() => { setSearch(""); setStatus(""); setPricing(""); }}>Clear Filters</Button>
        {data.capabilities.canEdit && <Button onClick={() => setEditing(null)}>Register Plan</Button>}
      </div>
      <DataTable headers={["Plan / inclusions", "VAT-inclusive monthly price", "Billing cycles", "Status", "Actions"]} rows={visible.map((plan) => [
        <div key={plan.id}><strong>{plan.name}</strong><p className="text-muted-foreground">{plan.description}</p></div>,
        plan.monthlyPriceCents === null ? "Custom amount" : money(plan.monthlyPriceCents),
        plan.cycles.map((cycle) => cycleNames[cycle] || cycle).join(", "),
        statusBadge(plan.status),
        <div key="actions" className="flex flex-wrap gap-2">{data.capabilities.canEdit && <><Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(plan)}>Edit</Button><Button size="sm" variant="outline" disabled={busy || (plan.status === "Active" && data.plans.filter((candidate) => candidate.status === "Active").length === 1)} onClick={() => void mutate({ action: "status", id: plan.id, active: plan.status !== "Active" })}>{plan.status === "Active" ? "Deactivate" : "Activate"}</Button></>}</div>,
      ])} />
    </>
  );
}

export default function SubscriptionPlansPage() {
  return <ModulePage<SubscriptionPlansData> module="subscription-plans" title="Subscription Plans" description="Manage live subscription plan pricing and available billing cycles.">{(context) => <Plans {...context} />}</ModulePage>;
}
