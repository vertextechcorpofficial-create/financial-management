"use client";

import { useDeferredValue, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ARState, FollowUpInput } from "../../workflow-workspace/types";
import {
  CHANNELS,
  OUTCOMES,
  needsFollowUp,
  openAmount,
  posted,
  promiseStatus,
} from "../../workflow-workspace/domain/engine";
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
  FormGrid,
  MoneyField,
  SearchSelect,
  SelectField,
  TextField,
} from "../../workflow-workspace/components/controls";

const customers = (state: ARState) =>
  state.customers.map((c) => ({ value: c.id, label: c.name }));
function FollowUpForm({
  state,
  save,
}: {
  state: ARState;
  save: (input: FollowUpInput) => Promise<void>;
}) {
  const [input, setInput] = useState<FollowUpInput>({
    customerId: "",
    invoiceIds: [],
    date: state.businessDate,
    channel: "",
    contact: "",
    outcome: "",
    notes: "",
    promisedAmount: 0,
    promisedDate: "",
    nextDate: "",
  });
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
      <FormGrid>
        <SearchSelect
          label="Customer"
          value={input.customerId}
          options={customers(state)}
          onChange={(customerId) =>
            setInput({ ...input, customerId, invoiceIds: [] })
          }
        />
        <TextField
          label="Contact date"
          type="date"
          value={input.date}
          onChange={(date) => setInput({ ...input, date })}
        />
        <SearchSelect
          label="Channel"
          value={input.channel}
          options={choices(CHANNELS)}
          onChange={(channel) => setInput({ ...input, channel })}
        />
        <SearchSelect
          label="Outcome"
          value={input.outcome}
          options={choices(OUTCOMES)}
          onChange={(outcome) =>
            setInput({ ...input, outcome, promisedAmount: 0, promisedDate: "" })
          }
        />
        <TextField
          label="Contact person"
          value={input.contact}
          onChange={(contact) => setInput({ ...input, contact })}
        />
        <TextField
          label="Next follow-up"
          type="date"
          value={input.nextDate}
          onChange={(nextDate) => setInput({ ...input, nextDate })}
        />
        {input.outcome === "Promise to pay" && (
          <>
            <MoneyField
              label="Promised amount *"
              value={input.promisedAmount}
              onChange={(amount) =>
                setInput({ ...input, promisedAmount: amount ?? 0 })
              }
            />
            <TextField
              label="Promise date *"
              type="date"
              required
              value={input.promisedDate}
              onChange={(promisedDate) => setInput({ ...input, promisedDate })}
            />
          </>
        )}
      </FormGrid>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">
          Overdue invoices (optional)
        </legend>
        {state.invoices
          .filter(
            (i) =>
              i.customerId === input.customerId &&
              posted(i) &&
              openAmount(i) > 0 &&
              i.due < input.date,
          )
          .map((i) => (
            <CheckField
              key={i.id}
              label={`${i.no} / due ${i.due} / ${money(openAmount(i))}`}
              checked={input.invoiceIds.includes(i.id)}
              onChange={(checked) =>
                setInput({
                  ...input,
                  invoiceIds: checked
                    ? [...input.invoiceIds, i.id]
                    : input.invoiceIds.filter((id) => id !== i.id),
                })
              }
            />
          ))}
      </fieldset>
      <TextField
        label="Discussion / notes *"
        required
        value={input.notes}
        onChange={(notes) => setInput({ ...input, notes })}
      />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <Button disabled={busy}>Save Follow-Up</Button>
    </form>
  );
}
function FollowUps({ state, actor, modal, save, history }: PageContext) {
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.toLowerCase().trim());
  const [status, setStatus] = useState("");
  const [customer, setCustomer] = useState("");
  const [channel, setChannel] = useState("");
  const [outcome, setOutcome] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const name = (id: string) =>
    state.customers.find((c) => c.id === id)?.name || id;
  const counts = state.followUps.map((f) => promiseStatus(state, f));
  const kept = counts.filter((s) => s === "Kept").length;
  const broken = counts.filter((s) => s === "Broken").length;
  const needs = needsFollowUp(state);
  return (
    <>
      <Summary
        items={[
          ["Needs contact", needs.length],
          ["Open promises", counts.filter((s) => s === "Pending").length],
          ["Broken promises", broken],
          [
            "Kept % (resolved promises)",
            kept + broken
              ? `${Math.round((kept / (kept + broken)) * 100)}%`
              : "N/A",
          ],
        ]}
      />
      <div className="rounded-lg border p-4">
        <h2 className="font-semibold">Needs Contact</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Active overdue customers with no contact in 7 days, pending promise,
          or future next follow-up. No messages are sent automatically.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {needs.length ? (
            needs.map((c) => (
              <Button
                key={c.id}
                variant="outline"
                size="sm"
                onClick={() => setCustomer(c.id)}
              >
                {c.name}
              </Button>
            ))
          ) : (
            <span className="text-sm">No accounts need contact.</span>
          )}
        </div>
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <TextField
          label="Search follow-ups"
          value={search}
          onChange={setSearch}
        />
        <SearchSelect
          label="Customer filter"
          value={customer}
          options={customers(state)}
          onChange={setCustomer}
        />
        <SelectField
          label="Promise status"
          value={status}
          options={choices(["Pending", "Kept", "Broken", "Logged"])}
          onChange={setStatus}
        />
        <SelectField
          label="Channel filter"
          value={channel}
          options={choices(CHANNELS)}
          onChange={setChannel}
        />
        <SelectField
          label="Outcome filter"
          value={outcome}
          options={choices(OUTCOMES)}
          onChange={setOutcome}
        />
        <TextField
          label="Contact from"
          type="date"
          value={from}
          onChange={setFrom}
        />
        <TextField
          label="Contact through"
          type="date"
          value={to}
          onChange={setTo}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setSearch("");
              setStatus("");
              setCustomer("");
              setChannel("");
              setOutcome("");
              setFrom("");
              setTo("");
            }}
          >
            Clear Filters
          </Button>
          {["AR", "FM"].includes(actor.role) && (
            <Button
              onClick={() =>
                modal(
                  "Log Collection Follow-Up",
                  <FollowUpForm
                    state={state}
                    save={(input) => save((e) => e.logFollowUp(input))}
                  />,
                )
              }
            >
              Log Follow-Up
            </Button>
          )}
        </div>
      </div>
      <DataTable
        headers={[
          "Reference / Customer",
          "Contact",
          "Outcome / Notes",
          "Invoices",
          "Promise / Next contact",
          "Status",
          "History",
        ]}
        rows={state.followUps
          .slice()
          .reverse()
          .filter(
            (f) =>
              (!customer || f.customerId === customer) &&
              (!status || (promiseStatus(state, f) || "Logged") === status) &&
              (!channel || f.channel === channel) &&
              (!outcome || f.outcome === outcome) &&
              (!from || f.date >= from) &&
              (!to || f.date <= to) &&
              `${f.id} ${name(f.customerId)} ${f.notes} ${f.contact}`
                .toLowerCase()
                .includes(query),
          )
          .map((f) => [
            <div key={f.id}>
              <strong>{f.id}</strong>
              <p>{name(f.customerId)}</p>
            </div>,
            `${f.date} / ${f.channel} / ${f.contact}`,
            `${f.outcome}: ${f.notes}`,
            f.invoiceIds
              .map((id) => state.invoices.find((i) => i.id === id)?.no || id)
              .join(", ") || "Customer-level",
            `${f.promisedDate ? `${money(f.promisedAmount)} by ${f.promisedDate}` : "No promise"} / Next ${f.nextDate || "Not set"}`,
            statusBadge(promiseStatus(state, f) || "Logged"),
            <div key="history" className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => history([f.id])}
              >
                Audit
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  history(
                    [
                      f.customerId,
                      ...state.followUps
                        .filter((other) => other.customerId === f.customerId)
                        .map((other) => other.id),
                    ],
                    `Customer history: ${name(f.customerId)}`,
                  )
                }
              >
                Customer History
              </Button>
            </div>,
          ])}
      />
    </>
  );
}
export default function CollectionFollowUpsPage() {
  return (
    <ModulePage
      title="Collection Follow Ups"
      description="Record collection contact and track promises against posted, nonvoid receipts."
    >
      {(context) => <FollowUps {...context} />}
    </ModulePage>
  );
}
