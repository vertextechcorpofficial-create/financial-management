"use client";

import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Cycle, Plan, PlanInput } from "../../workflow-workspace/types";
import { money } from "../../workflow-workspace/domain/money";
import {
  choices,
  ModulePage,
  statusBadge,
  Summary,
  type PageContext,
} from "../../workflow-workspace/components/ModulePage";
import {
  CheckField,
  DataTable,
  MoneyField,
  SelectField,
  TextField,
} from "../../workflow-workspace/components/controls";

export const cycleNames: Record<Cycle, string> = {
  1: "Monthly",
  3: "Quarterly",
  6: "SemiAnnual",
  12: "Annual",
};
function PlanForm({
  current,
  save,
}: {
  current?: Plan;
  save: (input: PlanInput) => Promise<void>;
}) {
  const [input, setInput] = useState<PlanInput>(
    current || { name: "", description: "", monthlyPrice: null, cycles: [] },
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void save(input)
          .catch((e) => setError(e.message))
          .finally(() => setBusy(false));
      }}
    >
      <TextField
        label="Plan name *"
        required
        value={input.name}
        onChange={(name) => setInput({ ...input, name })}
      />
      <TextField
        label="Description / inclusions"
        value={input.description}
        onChange={(description) => setInput({ ...input, description })}
      />
      <MoneyField
        label="Monthly VAT-inclusive price (blank = custom)"
        nullable
        value={input.monthlyPrice}
        onChange={(monthlyPrice) => setInput({ ...input, monthlyPrice })}
      />
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 text-sm font-medium">
          Allowed billing cycles *
        </legend>
        {([1, 3, 6, 12] as Cycle[]).map((cycle) => (
          <CheckField
            key={cycle}
            label={cycleNames[cycle]}
            checked={input.cycles.includes(cycle)}
            onChange={(checked) =>
              setInput({
                ...input,
                cycles: checked
                  ? [...input.cycles, cycle]
                  : input.cycles.filter((c) => c !== cycle),
              })
            }
          />
        ))}
      </fieldset>
      <p className="text-xs text-muted-foreground">
        New plans are active. Changes do not reprice or modify existing
        subscriptions.
      </p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <Button disabled={busy}>Save Plan</Button>
    </form>
  );
}
function Plans({
  state,
  actor,
  busy,
  modal,
  save,
  action,
  history,
}: PageContext) {
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim().toLowerCase());
  const [status, setStatus] = useState("");
  const [pricing, setPricing] = useState("");
  const canEdit = actor.role === "FM";
  const edit = (current?: Plan) =>
    modal(
      current ? "Edit Plan" : "Register Plan",
      <PlanForm
        current={current}
        save={(input) => save((e) => e.savePlan(input, current?.id))}
      />,
    );
  return (
    <>
      <Summary
        items={[
          ["Plans", state.plans.length],
          ["Active", state.plans.filter((p) => p.status === "Active").length],
          [
            "Custom pricing",
            state.plans.filter((p) => p.monthlyPrice === null).length,
          ],
        ]}
      />
      <div className="flex flex-wrap items-end gap-3">
        <TextField label="Search plans" value={search} onChange={setSearch} />
        <SelectField
          label="Status"
          value={status}
          options={choices(["Active", "Inactive"])}
          onChange={setStatus}
        />
        <SelectField
          label="Pricing"
          value={pricing}
          options={choices(["Standard", "Custom"])}
          onChange={setPricing}
        />
        <Button
          variant="outline"
          onClick={() => {
            setSearch("");
            setStatus("");
            setPricing("");
          }}
        >
          Clear Filters
        </Button>
        {canEdit && <Button onClick={() => edit()}>Register Plan</Button>}
      </div>
      <DataTable
        headers={[
          "Plan / inclusions",
          "VAT-inclusive monthly price",
          "Billing cycles",
          "Status",
          "Actions",
        ]}
        rows={state.plans
          .filter(
            (p) =>
              `${p.name} ${p.description}`.toLowerCase().includes(query) &&
              (!status || p.status === status) &&
              (!pricing ||
                (p.monthlyPrice === null ? "Custom" : "Standard") === pricing),
          )
          .map((p) => [
            <div key={p.id}>
              <strong>{p.name}</strong>
              <p className="text-muted-foreground">{p.description}</p>
            </div>,
            p.monthlyPrice === null ? "Custom amount" : money(p.monthlyPrice),
            p.cycles.map((c) => cycleNames[c]).join(", "),
            statusBadge(p.status),
            <div key="actions" className="flex flex-wrap gap-2">
              {canEdit && (
                <>
                  <Button size="sm" variant="outline" onClick={() => edit(p)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      busy ||
                      (p.status === "Active" &&
                        state.plans.filter((p) => p.status === "Active")
                          .length === 1)
                    }
                    onClick={() =>
                      action(
                        "Change Plan Status",
                        [
                          {
                            key: "confirmation",
                            label: "Type CONFIRM to proceed",
                          },
                        ],
                        (e, v) => {
                          if (v.confirmation !== "CONFIRM")
                            throw new Error("Type CONFIRM to proceed.");
                          e.setPlanStatus(p.id, p.status !== "Active");
                        },
                      )
                    }
                  >
                    {p.status === "Active" ? "Deactivate" : "Activate"}
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => history([p.id])}
              >
                History
              </Button>
            </div>,
          ])}
      />
    </>
  );
}
export default function SubscriptionPlansPage() {
  return (
    <ModulePage
      title="Subscription Plans"
      description="Manage standard and negotiated plan pricing and available billing cycles."
    >
      {(context) => <Plans {...context} />}
    </ModulePage>
  );
}
