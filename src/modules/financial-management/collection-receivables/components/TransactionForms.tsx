"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type {
  ARState,
  CollectionDraft,
  CollectionInput,
  Cycle,
  FollowUpInput,
  Invoice,
  InvoiceInput,
  MemoInput,
  Plan,
  PlanInput,
  SubscriptionInput,
} from "../types";
import {
  CHANNELS,
  collectionProblems,
  customerCredit,
  fifo,
  MEMO_CATEGORIES,
  MODES,
  openAmount,
  OUTCOMES,
  posted,
  SHORTAGE_REASONS,
} from "../domain/engine";
import { addDays, money, sum } from "../domain/money";
import { invoiceDefaults } from "../services/demo";
import {
  CheckField,
  FormGrid,
  MoneyField,
  SearchSelect,
  SelectField,
  TextField,
} from "./controls";

export const customerOptions = (state: ARState) =>
  state.customers.map((c) => ({ value: c.id, label: `${c.name} (${c.id})` }));
const choices = (values: readonly string[]) =>
  values.map((value) => ({ value, label: value }));
export function PlanForm({
  current,
  busy,
  onSave,
}: {
  current?: Plan;
  busy: boolean;
  onSave: (input: PlanInput) => Promise<void>;
}) {
  const [input, setInput] = useState<PlanInput>(
    current || { name: "", description: "", monthlyPrice: null, cycles: [] },
  );
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(input);
      }}
    >
      <TextField
        label="Plan name *"
        value={input.name}
        onChange={(name) => setInput({ ...input, name })}
      />
      <TextField
        label="Description"
        value={input.description}
        onChange={(description) => setInput({ ...input, description })}
      />
      <MoneyField
        label="Monthly VAT-inclusive price (blank = custom)"
        value={input.monthlyPrice}
        nullable
        onChange={(monthlyPrice) => setInput({ ...input, monthlyPrice })}
      />
      <div className="flex flex-wrap gap-4">
        {([1, 3, 6, 12] as Cycle[]).map((cycle) => (
          <CheckField
            key={cycle}
            label={`${cycle} month(s)`}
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
      </div>
      <Button disabled={busy}>Save Plan</Button>
    </form>
  );
}
export function SubscriptionForm({
  state,
  busy,
  onSave,
}: {
  state: ARState;
  busy: boolean;
  onSave: (input: SubscriptionInput) => Promise<void>;
}) {
  const [input, setInput] = useState<SubscriptionInput>({
    customerId: "",
    planId: "",
    cycle: 1,
    start: state.businessDate,
    rate: 0,
    pricingNote: "",
  });
  const plan = state.plans.find((p) => p.id === input.planId);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(input);
      }}
    >
      <FormGrid>
        <SearchSelect
          label="Customer"
          value={input.customerId}
          options={customerOptions(state).filter((o) =>
            state.customers
              .find((c) => c.id === o.value)!
              .billingTypes.includes("SUBSCRIPTION"),
          )}
          onChange={(customerId) => setInput({ ...input, customerId })}
        />
        <SearchSelect
          label="Plan"
          value={input.planId}
          options={state.plans
            .filter((p) => p.status === "Active")
            .map((p) => ({ value: p.id, label: p.name }))}
          onChange={(planId) => {
            const next = state.plans.find((p) => p.id === planId);
            const cycle = next?.cycles[0] || 1;
            setInput({
              ...input,
              planId,
              cycle,
              rate: (next?.monthlyPrice || 0) * cycle,
            });
          }}
        />
        <SelectField
          label="Cycle"
          value={String(input.cycle)}
          options={(plan?.cycles || []).map((value) => ({
            value: String(value),
            label: `${value} month(s)`,
          }))}
          onChange={(v) =>
            setInput({
              ...input,
              cycle: Number(v) as Cycle,
              rate: (plan?.monthlyPrice || 0) * Number(v),
            })
          }
        />
        <TextField
          label="Start date"
          type="date"
          value={input.start}
          onChange={(start) => setInput({ ...input, start })}
        />
        <MoneyField
          key={`${input.planId}-${input.cycle}`}
          label="VAT-inclusive cycle amount"
          value={input.rate}
          onChange={(v) => setInput({ ...input, rate: v ?? 0 })}
        />
        <TextField
          label="Negotiated pricing note"
          value={input.pricingNote}
          onChange={(pricingNote) => setInput({ ...input, pricingNote })}
        />
      </FormGrid>
      <p className="text-xs text-slate-500">
        Creates a Draft and an independent activation approval. Posted invoices
        use daily deferred recognition.
      </p>
      <Button disabled={busy}>Create Subscription Draft</Button>
    </form>
  );
}
export function InvoiceForm({
  state,
  kind,
  current,
  busy,
  onSave,
}: {
  state: ARState;
  kind: "SALES" | "SERVICE";
  current?: Invoice;
  busy: boolean;
  onSave: (input: InvoiceInput) => Promise<void>;
}) {
  const [input, setInput] = useState<InvoiceInput>(
    current || invoiceDefaults("", kind, state.businessDate),
  );
  const changeLine = (
    index: number,
    patch: Partial<InvoiceInput["lines"][number]>,
  ) =>
    setInput({
      ...input,
      lines: input.lines.map((line, n) =>
        n === index ? { ...line, ...patch } : line,
      ),
    });
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(input);
      }}
    >
      <FormGrid>
        <SearchSelect
          label="Customer"
          value={input.customerId}
          options={customerOptions(state).filter((o) =>
            state.customers
              .find((c) => c.id === o.value)!
              .billingTypes.includes("ONE_TIME"),
          )}
          onChange={(customerId) => {
            const customer = state.customers.find((c) => c.id === customerId);
            setInput({
              ...input,
              customerId,
              due: addDays(input.date, customer?.terms ?? 0),
            });
          }}
        />
        <TextField
          label="Invoice date"
          type="date"
          value={input.date}
          onChange={(date) => setInput({ ...input, date })}
        />
        <TextField
          label="Due date"
          type="date"
          value={input.due}
          onChange={(due) => setInput({ ...input, due })}
        />
        <TextField
          label="Reference / PO"
          value={input.reference}
          onChange={(reference) => setInput({ ...input, reference })}
        />
      </FormGrid>
      {input.lines.map((line, index) => (
        <div
          className="space-y-3 rounded-xl border bg-slate-50 p-4"
          key={index}
        >
          <div className="flex justify-between">
            <h3 className="font-semibold">Line {index + 1}</h3>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setInput({
                  ...input,
                  lines: input.lines.filter((_, n) => n !== index),
                })
              }
            >
              Remove
            </Button>
          </div>
          <FormGrid>
            <SearchSelect
              label="Item master (optional)"
              value={line.itemId || ""}
              options={state.items
                .filter((item) => item.active)
                .map((item) => ({
                  value: item.id,
                  label: `${item.name} - ${item.kind}`,
                }))}
              onChange={(itemId) => {
                const item = state.items.find((i) => i.id === itemId);
                changeLine(
                  index,
                  item
                    ? {
                        itemId,
                        description: item.name,
                        kind: item.kind,
                        price: item.price,
                        unit: item.unit,
                      }
                    : { itemId: undefined },
                );
              }}
            />
            <SelectField
              label="Line type"
              value={line.kind}
              options={choices(["GOODS", "SERVICE"])}
              onChange={(v) =>
                changeLine(index, {
                  kind: v as "GOODS" | "SERVICE",
                  itemId: undefined,
                })
              }
            />
            <TextField
              label="Description *"
              value={line.description}
              onChange={(description) => changeLine(index, { description })}
            />
            <TextField
              label="Unit"
              value={line.unit}
              onChange={(unit) => changeLine(index, { unit })}
            />
            <TextField
              label="Quantity"
              type="number"
              value={String(line.quantity)}
              onChange={(v) => changeLine(index, { quantity: Number(v) })}
            />
            <MoneyField
              key={`${index}-${line.itemId}`}
              label="VAT-inclusive unit price"
              value={line.price}
              onChange={(v) => changeLine(index, { price: v ?? 0 })}
            />
            <SelectField
              label="Line discount (blank uses customer default)"
              value={line.discount?.type || ""}
              options={choices(["NONE", "PERCENT", "FIXED"])}
              onChange={(v) =>
                changeLine(index, {
                  discount: v
                    ? { type: v as "NONE" | "PERCENT" | "FIXED", value: 0 }
                    : undefined,
                })
              }
            />
            {line.discount?.type === "PERCENT" && (
              <TextField
                label="Discount %"
                type="number"
                value={String(line.discount.value)}
                onChange={(v) =>
                  changeLine(index, {
                    discount: { type: "PERCENT", value: Number(v) },
                  })
                }
              />
            )}
            {line.discount?.type === "FIXED" && (
              <MoneyField
                label="Fixed discount on this line"
                value={line.discount.value}
                onChange={(v) =>
                  changeLine(index, {
                    discount: { type: "FIXED", value: v ?? 0 },
                  })
                }
              />
            )}
          </FormGrid>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          setInput({
            ...input,
            lines: [
              ...input.lines,
              {
                description: "",
                kind: kind === "SALES" ? "GOODS" : "SERVICE",
                unit: "unit",
                quantity: 1,
                price: 0,
              },
            ],
          })
        }
      >
        Add Line
      </Button>
      {kind === "SERVICE" && (
        <FormGrid>
          <SearchSelect
            label="Service category"
            value={input.serviceType}
            options={choices([
              "Consulting & advisory",
              "Implementation & setup",
              "Training",
              "Maintenance & support",
              "Repair",
              "Installation",
              "Custom development",
              "Other services",
            ])}
            onChange={(serviceType) => setInput({ ...input, serviceType })}
          />
          <SearchSelect
            label="Revenue timing"
            value={input.timing}
            options={[
              { value: "RENDERED", label: "Already rendered" },
              { value: "OVER_TIME", label: "Rendered over time" },
            ]}
            onChange={(v) =>
              setInput({ ...input, timing: v as InvoiceInput["timing"] })
            }
          />
          {input.timing === "OVER_TIME" && (
            <>
              <TextField
                label="Service from"
                type="date"
                value={input.from}
                onChange={(from) => setInput({ ...input, from })}
              />
              <TextField
                label="Service to"
                type="date"
                value={input.to}
                onChange={(to) => setInput({ ...input, to })}
              />
            </>
          )}
          <TextField
            label="Rendered by"
            value={input.renderedBy}
            onChange={(renderedBy) => setInput({ ...input, renderedBy })}
          />
          <TextField
            label="Delivery receipt no."
            value={input.deliveryReceipt}
            onChange={(deliveryReceipt) =>
              setInput({ ...input, deliveryReceipt })
            }
          />
        </FormGrid>
      )}
      <TextField
        label="Notes"
        value={input.notes}
        onChange={(notes) => setInput({ ...input, notes })}
      />
      <p className="text-xs text-slate-500">
        All prices and discounts are VAT-inclusive. Goods recognize immediately;
        over-time services defer. Save does not post.
      </p>
      <Button disabled={busy}>Save Draft for Approval</Button>
    </form>
  );
}
export function CollectionForm({
  state,
  current,
  busy,
  onSave,
}: {
  state: ARState;
  current?: CollectionDraft;
  busy: boolean;
  onSave: (input: CollectionInput) => Promise<void>;
}) {
  const [input, setInput] = useState<CollectionInput>(
    current || {
      customerId: "",
      date: state.businessDate,
      collector: "",
      receiptNo: "",
      mode: "Cash",
      cash: 0,
      cwt: 0,
      credit: 0,
      reference: "",
      bank: "",
      checkDate: "",
      certificate: "",
      atc: "",
      items: [],
    },
  );
  const [disposition, setDisposition] = useState<
    "CREDIT" | "REFUND" | "INCOME"
  >(current?.excess?.disposition || "CREDIT");
  const customer = state.customers.find((c) => c.id === input.customerId);
  const eligible = state.invoices.filter(
    (i) =>
      i.customerId === input.customerId &&
      posted(i) &&
      openAmount(i) > 0 &&
      !state.drafts.some(
        (d) =>
          d.id !== current?.id &&
          d.status === "Draft" &&
          d.items.some((a) => a.invoiceId === i.id),
      ),
  );
  const selected = sum(
    input.items.map((i) => (Number.isSafeInteger(i.amount) ? i.amount : 0)),
  );
  const received = input.cash + input.cwt + input.credit;
  const difference =
    received +
    (input.shortage?.amount || 0) -
    selected -
    (input.excess?.amount || 0);
  const problems = collectionProblems(state, { ...input, id: current?.id });
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(input);
      }}
    >
      <FormGrid>
        <SearchSelect
          label="Customer"
          value={input.customerId}
          options={customerOptions(state)}
          onChange={(customerId) => {
            const next = state.customers.find((c) => c.id === customerId);
            setInput({
              ...input,
              customerId,
              atc: next?.atc || "",
              items: [],
              credit: 0,
              shortage: undefined,
              excess: undefined,
            });
            setDisposition(
              next?.overpayment && next.overpayment !== "ASK"
                ? next.overpayment
                : "CREDIT",
            );
          }}
        />
        <TextField
          label="Collection date"
          type="date"
          value={input.date}
          onChange={(date) => setInput({ ...input, date })}
        />
        <TextField
          label="Collector *"
          value={input.collector}
          onChange={(collector) => setInput({ ...input, collector })}
        />
        <TextField
          label="Receipt number *"
          value={input.receiptNo}
          onChange={(receiptNo) => setInput({ ...input, receiptNo })}
        />
        <SelectField
          label="Payment mode"
          value={input.mode}
          options={choices(MODES)}
          onChange={(v) =>
            setInput({ ...input, mode: v as CollectionInput["mode"] })
          }
        />
        <MoneyField
          label="Cash / check / electronic amount"
          value={input.cash}
          onChange={(v) => setInput({ ...input, cash: v ?? 0 })}
        />
        <MoneyField
          label="CWT amount"
          value={input.cwt}
          onChange={(v) => setInput({ ...input, cwt: v ?? 0 })}
        />
        <MoneyField
          label={`Apply customer credit (available ${customer ? money(customerCredit(state, customer.id)) : money(0)})`}
          value={input.credit}
          onChange={(v) => setInput({ ...input, credit: v ?? 0 })}
        />
        <TextField
          label="Payment / check reference"
          value={input.reference}
          onChange={(reference) => setInput({ ...input, reference })}
        />
        <TextField
          label="Drawee bank"
          value={input.bank}
          onChange={(bank) => setInput({ ...input, bank })}
        />
        <TextField
          label="Check date"
          type="date"
          value={input.checkDate}
          onChange={(checkDate) => setInput({ ...input, checkDate })}
        />
        <TextField
          label="BIR 2307 certificate reference"
          value={input.certificate}
          onChange={(certificate) => setInput({ ...input, certificate })}
        />
        <SearchSelect
          label="ATC"
          value={input.atc}
          options={choices(["WC158", "WC160", "WC100"])}
          onChange={(atc) => setInput({ ...input, atc })}
        />
      </FormGrid>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-semibold">Invoice / Debit Memo Allocations</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            const copy = {
              ...state,
              drafts: state.drafts.filter((d) => d.id !== current?.id),
            };
            const result = fifo(copy, input.customerId, received);
            const policy =
              customer?.smallOverpayment &&
              result.unapplied <= customer.smallOverpayment
                ? "INCOME"
                : disposition;
            setInput({
              ...input,
              items: result.items,
              shortage: undefined,
              excess: result.unapplied
                ? { amount: result.unapplied, disposition: policy }
                : undefined,
            });
          }}
        >
          FIFO Auto-Allocate
        </Button>
      </div>
      {eligible.map((invoice) => {
        const allocation = input.items.find((a) => a.invoiceId === invoice.id);
        return (
          <div
            key={invoice.id}
            className="grid items-center gap-3 rounded-lg border p-3 sm:grid-cols-2"
          >
            <CheckField
              label={`${invoice.no} | Due ${invoice.due} | Open ${money(openAmount(invoice))}`}
              checked={!!allocation}
              onChange={(checked) =>
                setInput({
                  ...input,
                  items: checked
                    ? [
                        ...input.items,
                        { invoiceId: invoice.id, amount: openAmount(invoice) },
                      ]
                    : input.items.filter((a) => a.invoiceId !== invoice.id),
                })
              }
            />
            {allocation && (
              <MoneyField
                key={invoice.id}
                label={`Apply to ${invoice.no}`}
                value={allocation.amount}
                onChange={(v) =>
                  setInput({
                    ...input,
                    items: input.items.map((a) =>
                      a.invoiceId === invoice.id ? { ...a, amount: v ?? 0 } : a,
                    ),
                  })
                }
              />
            )}
          </div>
        );
      })}
      <FormGrid>
        <CheckField
          label="Record short payment"
          checked={!!input.shortage}
          onChange={(on) =>
            setInput({
              ...input,
              excess: undefined,
              shortage: on
                ? {
                    amount: Math.max(0, selected - received),
                    reason: "",
                    remarks: "",
                    treatment: "OPEN",
                  }
                : undefined,
            })
          }
        />
        <CheckField
          label="Record overpayment / unapplied amount"
          checked={!!input.excess}
          onChange={(on) =>
            setInput({
              ...input,
              shortage: undefined,
              excess: on
                ? { amount: Math.max(0, received - selected), disposition }
                : undefined,
            })
          }
        />
      </FormGrid>
      {input.shortage && (
        <FormGrid>
          <MoneyField
            label="Shortage amount"
            value={input.shortage.amount}
            onChange={(v) =>
              setInput({
                ...input,
                shortage: { ...input.shortage!, amount: v ?? 0 },
              })
            }
          />
          <SearchSelect
            label="Shortage reason"
            value={input.shortage.reason}
            options={choices(SHORTAGE_REASONS)}
            onChange={(reason) =>
              setInput({ ...input, shortage: { ...input.shortage!, reason } })
            }
          />
          <SelectField
            label="Shortage treatment"
            value={input.shortage.treatment}
            options={[
              { value: "OPEN", label: "Leave open on invoice" },
              { value: "ABSORB", label: "Absorb to expense" },
            ]}
            onChange={(v) =>
              setInput({
                ...input,
                shortage: {
                  ...input.shortage!,
                  treatment: v as "OPEN" | "ABSORB",
                },
              })
            }
          />
          <TextField
            label="Shortage remarks"
            value={input.shortage.remarks}
            onChange={(remarks) =>
              setInput({ ...input, shortage: { ...input.shortage!, remarks } })
            }
          />
        </FormGrid>
      )}
      {input.excess && (
        <FormGrid>
          <MoneyField
            label="Unapplied amount"
            value={input.excess.amount}
            onChange={(v) =>
              setInput({
                ...input,
                excess: { ...input.excess!, amount: v ?? 0 },
              })
            }
          />
          <SelectField
            label="Overpayment disposition"
            value={input.excess.disposition}
            options={choices(["CREDIT", "REFUND", "INCOME"])}
            onChange={(v) =>
              setInput({
                ...input,
                excess: {
                  ...input.excess!,
                  disposition: v as typeof disposition,
                },
              })
            }
          />
        </FormGrid>
      )}
      <div className="rounded-xl bg-slate-100 p-4 text-sm">
        <p>
          Received + credits: {money(received || 0)} | Selected:{" "}
          {money(selected)} | Difference: {money(difference || 0)}
        </p>
        <ul className="mt-2 space-y-1 text-amber-800">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      </div>
      <p className="text-xs text-slate-500">
        Drafts may be saved with a difference. Posting revalidates every
        balance, reservation and payment control.
      </p>
      <Button disabled={busy}>Save Collection Draft</Button>
    </form>
  );
}
export function MemoForm({
  state,
  busy,
  onSave,
}: {
  state: ARState;
  busy: boolean;
  onSave: (input: MemoInput) => Promise<void>;
}) {
  const [input, setInput] = useState<MemoInput>({
    customerId: "",
    invoiceId: "",
    kind: "CM",
    category: "Billing correction",
    amount: 0,
    reason: "",
    due: state.businessDate,
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(input);
      }}
    >
      <FormGrid>
        <SearchSelect
          label="Customer"
          value={input.customerId}
          options={customerOptions(state)}
          onChange={(customerId) =>
            setInput({ ...input, customerId, invoiceId: "" })
          }
        />
        <SelectField
          label="Memo type"
          value={input.kind}
          options={choices(["CM", "DM"])}
          onChange={(v) => setInput({ ...input, kind: v as "CM" | "DM" })}
        />
        <SearchSelect
          label="Related invoice (optional)"
          value={input.invoiceId}
          options={state.invoices
            .filter((i) => posted(i) && i.customerId === input.customerId)
            .map((i) => ({
              value: i.id,
              label: `${i.no} | ${money(openAmount(i))}`,
            }))}
          onChange={(invoiceId) => setInput({ ...input, invoiceId })}
        />
        <SearchSelect
          label="Category"
          value={input.category}
          options={choices(MEMO_CATEGORIES)}
          onChange={(v) =>
            setInput({ ...input, category: v as MemoInput["category"] })
          }
        />
        <MoneyField
          label="Adjustment (VAT-inclusive where applicable)"
          value={input.amount}
          onChange={(v) => setInput({ ...input, amount: v ?? 0 })}
        />
        <TextField
          label="Due date (DM)"
          type="date"
          value={input.due}
          onChange={(due) => setInput({ ...input, due })}
        />
      </FormGrid>
      <TextField
        label="Reason *"
        value={input.reason}
        onChange={(reason) => setInput({ ...input, reason })}
      />
      <Button disabled={busy}>Submit for Approval</Button>
    </form>
  );
}
export function FollowUpForm({
  state,
  busy,
  onSave,
}: {
  state: ARState;
  busy: boolean;
  onSave: (input: FollowUpInput) => Promise<void>;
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
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(input);
      }}
    >
      <FormGrid>
        <SearchSelect
          label="Customer"
          value={input.customerId}
          options={customerOptions(state)}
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
          onChange={(outcome) => setInput({ ...input, outcome })}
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
              label="Promised amount"
              value={input.promisedAmount}
              onChange={(v) => setInput({ ...input, promisedAmount: v ?? 0 })}
            />
            <TextField
              label="Promise date"
              type="date"
              value={input.promisedDate}
              onChange={(promisedDate) => setInput({ ...input, promisedDate })}
            />
          </>
        )}
      </FormGrid>
      <div className="space-y-2">
        {state.invoices
          .filter(
            (i) =>
              i.customerId === input.customerId &&
              posted(i) &&
              openAmount(i) > 0,
          )
          .map((i) => (
            <CheckField
              key={i.id}
              label={`${i.no} - ${money(openAmount(i))}`}
              checked={input.invoiceIds.includes(i.id)}
              onChange={(on) =>
                setInput({
                  ...input,
                  invoiceIds: on
                    ? [...input.invoiceIds, i.id]
                    : input.invoiceIds.filter((id) => id !== i.id),
                })
              }
            />
          ))}
      </div>
      <TextField
        label="Discussion / notes *"
        value={input.notes}
        onChange={(notes) => setInput({ ...input, notes })}
      />
      <Button disabled={busy}>Log Follow-Up</Button>
    </form>
  );
}
