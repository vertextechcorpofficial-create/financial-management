"use client";

import { useDeferredValue, useState } from "react";
import type { ReactNode } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Clock3,
  FileText,
  Landmark,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Actor, ARState, Invoice, PrintTemplate } from "./types";
import type { AREngine } from "./domain/engine";
import {
  ACCOUNTS,
  aging,
  availableCredit,
  balance,
  checklist,
  customerCredit,
  deferredRemaining,
  ecl,
  needsFollowUp,
  openAmount,
  posted,
  promiseStatus,
} from "./domain/engine";
import { money, parseMoney, sum } from "./domain/money";
import { DEMO_ACTORS } from "./services/demo";
import {
  agingReport,
  bir2307,
  BUCKETS,
  csv,
  dailyCollections,
  deferredRevenue,
} from "./services/reports";
import { useCollectionReceivables } from "./hooks/useCollectionReceivables";
import { CustomerForm } from "./components/CustomerForm";
import {
  CollectionForm,
  customerOptions,
  FollowUpForm,
  InvoiceForm,
  MemoForm,
  PlanForm,
  SubscriptionForm,
} from "./components/TransactionForms";
import {
  DataTable,
  FormGrid,
  SearchSelect,
  SelectField,
  TextField,
} from "./components/controls";
import { PrintPreview } from "./components/PrintDocument";

const NAV = [
  "Dashboard",
  "Approvals",
  "Customers",
  "Plans",
  "Subscriptions",
  "Recurring Billing",
  "Sales Invoices",
  "Service Invoices",
  "Invoice Numbers",
  "Credit & Debit Memos",
  "Collection Entry",
  "Collection Posting",
  "Collection Register",
  "Short Payments",
  "Collection Follow-Up",
  "Refunds",
  "Period Closing",
  "Reports",
  "Print Templates",
  "Reminders",
  "Audit & Integration",
] as const;
type View = (typeof NAV)[number];
type ActionField = {
  key: string;
  label: string;
  type?: string;
  options?: { value: string; label: string }[];
  value?: string;
};
type Modal = { title: string; body: ReactNode } | null;
const options = (values: string[]) =>
  values.map((value) => ({ value, label: value }));
const statusBadge = (value: string) => (
  <Badge
    variant="outline"
    className={
      /Paid|Active|Approved|Released|Kept|Closed|Settled/.test(value)
        ? "border-teal-200 bg-teal-50 text-teal-800"
        : /Void|Reject|Dishonor|Broken|Suspended/.test(value)
          ? "border-red-200 bg-red-50 text-red-700"
          : "border-amber-200 bg-amber-50 text-amber-800"
    }
  >
    {value}
  </Badge>
);
const pht = (date: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date(date)) + " PHT";

export default function CollectionReceivablesModulePage() {
  return <DemoWorkspace />;
}

function ActionForm({
  fields,
  submit,
  onSubmit,
}: {
  fields: ActionField[];
  submit: string;
  onSubmit: (values: Record<string, string>) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.value || ""])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        void onSubmit(values)
          .catch((error) =>
            setError(error instanceof Error ? error.message : "Action failed."),
          )
          .finally(() => setBusy(false));
      }}
    >
      <FormGrid>
        {fields.map((field) =>
          field.options ? (
            <SearchSelect
              key={field.key}
              label={field.label}
              value={values[field.key]}
              options={field.options}
              onChange={(v) => setValues({ ...values, [field.key]: v })}
            />
          ) : (
            <TextField
              key={field.key}
              label={field.label}
              type={field.type || "text"}
              value={values[field.key]}
              onChange={(v) => setValues({ ...values, [field.key]: v })}
            />
          ),
        )}
      </FormGrid>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <Button disabled={busy}>{submit}</Button>
    </form>
  );
}

function DemoWorkspace() {
  const [actor, setActor] = useState<Actor>(DEMO_ACTORS[2]);
  const { state, error, busy, execute, reload } = useCollectionReceivables(actor);
  const [view, setView] = useState<View>("Dashboard");
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.toLowerCase());
  const [modal, setModal] = useState<Modal>(null);
  const [notice, setNotice] = useState("");
  async function run<T>(work: (engine: AREngine) => T) {
    const result = await execute(work);
    setNotice("Saved in local demo storage. No production posting performed.");
    return result;
  }
  async function save(work: (engine: AREngine) => unknown) {
    try {
      await run(work);
      setModal(null);
    } catch {
      /* The workspace error remains visible with the form intact. */
    }
  }
  function action(
    title: string,
    fields: ActionField[],
    work: (engine: AREngine, values: Record<string, string>) => unknown,
  ) {
    setModal({
      title,
      body: (
        <ActionForm
          fields={fields}
          submit={title}
          onSubmit={async (values) => {
            await run((engine) => work(engine, values));
            setModal(null);
          }}
        />
      ),
    });
  }
  function confirm(title: string, work: (engine: AREngine) => unknown) {
    action(
      title,
      [{ key: "confirmation", label: "Type CONFIRM to proceed" }],
      (engine, values) => {
        if (values.confirmation !== "CONFIRM")
          throw new Error("Type CONFIRM to proceed.");
        return work(engine);
      },
    );
  }
  if (!state)
    return (
      <main className="space-y-4 p-8">
        <h1 className="text-2xl font-semibold">Collections & Receivables</h1>
        {error ? (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        ) : (
          <p>Loading local demo ledger...</p>
        )}
        <Button variant="outline" onClick={() => void reload()}>
          Retry Load
        </Button>
      </main>
    );
  const canBill = ["CSR", "FM"].includes(actor.role);
  const canAR = ["AR", "FM"].includes(actor.role);
  const canCollect = ["CASH", "AR", "FM"].includes(actor.role);
  const customers = customerOptions(state);
  const customerName = (id: string) =>
    state.customers.find((c) => c.id === id)?.name || id;
  const match = (...values: unknown[]) =>
    values.join(" ").toLowerCase().includes(query);
  const small = (label: string, onClick: () => void, disabled = false) => (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={busy || disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  const history = (id: string) =>
    setModal({
      title: `History: ${id}`,
      body: (
        <DataTable
          headers={["Actor / PHT", "Action", "Details"]}
          rows={state.audit
            .filter((a) => a.recordId === id)
            .slice()
            .reverse()
            .map((a) => [
              <div key={a.id}>
                {a.actorName}
                <p className="text-xs text-slate-500">{pht(a.timestamp)}</p>
              </div>,
              a.action,
              <pre
                key="details"
                className="max-w-lg whitespace-pre-wrap break-words text-xs"
              >
                {JSON.stringify({ before: a.before, after: a.after }, null, 2)}
              </pre>,
            ])}
        />
      ),
    });
  const print = (recordId: string, kind: PrintTemplate["kind"]) =>
    setModal({
      title: "Prepare Print Preview",
      body: (
        <ActionForm
          fields={[
            {
              key: "template",
              label: "Print template",
              options: state.templates
                .filter((t) => t.kind === kind)
                .map((t) => ({ value: t.id, label: t.name })),
            },
          ]}
          submit="Prepare Preview"
          onSubmit={async (values) => {
            await run((engine) => engine.logPrint(recordId, values.template));
            const template = state.templates.find(
              (t) => t.id === values.template,
            )!;
            setModal({
              title: template.title,
              body: (
                <PrintPreview
                  state={state}
                  template={template}
                  recordId={recordId}
                />
              ),
            });
          }}
        />
      ),
    });
  const reason = { key: "reason", label: "Reason / remarks *" };
  const invoicesTable = (invoices: Invoice[]) => (
    <DataTable
      headers={[
        "Invoice / Customer",
        "Dates",
        "Base / VAT",
        "Net / Open",
        "Status",
        "Actions",
      ]}
      rows={invoices
        .filter((i) =>
          match(i.no, i.id, i.manualNo, customerName(i.customerId), i.status),
        )
        .map((i) => [
          <div key={i.id}>
            <strong>{i.no || i.id}</strong>
            <p>{customerName(i.customerId)}</p>
            <p className="text-xs text-slate-500">
              {i.manualNo || "Invoice number not recorded"}
              {i.buyerTinMissing && " | Buyer TIN missing"}
            </p>
          </div>,
          <span key="dates">
            {i.date}
            <br />
            Due {i.due}
          </span>,
          <span key="amounts">
            {money(i.base)}
            <br />
            VAT {money(i.vat)}
          </span>,
          <span key="open">
            {money(i.total)}
            <br />
            <strong>{money(openAmount(i))}</strong>
          </span>,
          statusBadge(i.status),
          <div key="actions" className="flex max-w-sm flex-wrap gap-2">
            {i.status === "Draft" &&
              canBill &&
              ["SALES", "SERVICE"].includes(i.kind) &&
              small("Edit", () =>
                setModal({
                  title: "Edit Invoice Draft",
                  body: (
                    <InvoiceForm
                      state={state}
                      current={i}
                      kind={i.kind as "SALES" | "SERVICE"}
                      busy={busy}
                      onSave={(input) =>
                        save((e) => e.saveInvoice(input, i.id))
                      }
                    />
                  ),
                }),
              )}
            {i.status === "Draft" &&
              canBill &&
              small("Void Draft", () =>
                action("Void Draft", [reason], (e, v) =>
                  e.voidInvoice(i.id, v.reason),
                ),
              )}
            {i.status === "Draft" &&
              (canAR || canBill) &&
              ["SALES", "SERVICE"].includes(i.kind) &&
              small("Limit Override", () =>
                action("Request Credit-Limit Override", [reason], (e, v) =>
                  e.requestOverride(i.id, v.reason),
                ),
              )}
            {posted(i) &&
              i.manualNo &&
              small("Print", () => print(i.id, "INVOICE"))}
            {actor.role === "AR" &&
              posted(i) &&
              openAmount(i) > 0 &&
              small("Write-Off", () =>
                action(
                  "Recommend Write-Off",
                  [
                    {
                      key: "reason",
                      label: "Collection attempts / supporting evidence *",
                    },
                  ],
                  (e, v) => e.recommendWriteOff(i.id, v.reason),
                ),
              )}
            {small("History", () => history(i.id))}
          </div>,
        ])}
    />
  );
  let content: ReactNode = null;
  let toolbar: ReactNode = null;
  if (view === "Dashboard") {
    const overdue = aging(state).filter((r) => r.days > 0);
    const customerSet = new Set(overdue.map((r) => r.invoice.customerId));
    content = (
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              label: "Total Receivables",
              value: money(balance(state, "1100")),
              icon: Wallet,
            },
            {
              label: "Overdue Balance",
              value: money(sum(overdue.map((r) => r.amount))),
              icon: Clock3,
            },
            {
              label: "Overdue Customers",
              value: String(customerSet.size),
              icon: Users,
            },
            {
              label: "Pending Approvals",
              value: String(
                state.approvals.filter((a) => a.status === "Pending").length,
              ),
              icon: ShieldCheck,
            },
          ].map((metric) => (
            <Card key={metric.label} className="shadow-none">
              <CardContent className="p-5">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="text-xs font-semibold uppercase tracking-wide">
                    {metric.label}
                  </span>
                  <metric.icon className="size-4" />
                </div>
                <p className="mt-4 text-2xl font-semibold tracking-tight text-slate-900">
                  {metric.value}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Card className="shadow-none">
            <CardContent className="space-y-4 p-5">
              <h2 className="font-semibold">Receivables Aging</h2>
              {ecl(state).buckets.map((amount, index) => (
                <div
                  key={index}
                  className="grid grid-cols-[110px_1fr_110px] items-center gap-3 text-sm"
                >
                  <span>{BUCKETS[index]}</span>
                  <div className="h-3 rounded bg-slate-100">
                    <div
                      className="h-full rounded bg-teal-700"
                      style={{
                        width: `${balance(state, "1100") ? (amount / balance(state, "1100")) * 100 : 0}%`,
                      }}
                    />
                  </div>
                  <span className="text-right tabular-nums">
                    {money(amount)}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card className="border-teal-900 bg-teal-950 text-white shadow-none">
            <CardContent className="space-y-4 p-5">
              <p className="text-xs uppercase tracking-widest text-teal-200">
                Collector&apos;s Worklist
              </p>
              <h2 className="text-2xl font-semibold">
                {needsFollowUp(state).length} accounts need contact
              </h2>
              <p className="text-sm text-teal-100">
                Overdue accounts without a recent discussion or an active
                promise to pay.
              </p>
              <Button
                variant="secondary"
                onClick={() => setView("Collection Follow-Up")}
              >
                Review Follow-Ups <ArrowUpRight className="size-4" />
              </Button>
            </CardContent>
          </Card>
        </div>
        <h2 className="font-semibold">Highest Outstanding Accounts</h2>
        <DataTable
          headers={["Customer", "Outstanding", "Customer Credit", "Action"]}
          rows={state.customers
            .map((c) => ({ c, amount: balance(state, "1100", c.id) }))
            .filter((r) => r.amount > 0)
            .sort((a, b) => b.amount - a.amount)
            .slice(0, 10)
            .map((r) => [
              r.c.name,
              money(r.amount),
              money(customerCredit(state, r.c.id)),
              small("Customer History", () => history(r.c.id)),
            ])}
        />
      </div>
    );
  } else if (view === "Customers") {
    toolbar =
      canBill || actor.role === "AR" ? (
        <Button
          onClick={() =>
            setModal({
              title: "Customer Registration",
              body: (
                <CustomerForm
                  state={state}
                  busy={busy}
                  onSave={(input, subscription) =>
                    save((e) => e.saveCustomer(input, undefined, subscription))
                  }
                />
              ),
            })
          }
        >
          Register Customer
        </Button>
      ) : null;
    content = (
      <DataTable
        headers={[
          "Customer",
          "Billing / Owner",
          "Terms / Limit",
          "Balance / Credit",
          "Status",
          "Actions",
        ]}
        rows={state.customers
          .filter((c) => match(c.name, c.id, c.tin, c.owner))
          .map((c) => [
            <div key={c.id}>
              <strong>{c.name}</strong>
              <p className="text-xs">
                {c.id} | {c.tin || "No TIN"}
              </p>
            </div>,
            <span key="types">
              {c.billingTypes.join(", ")}
              <br />
              {c.owner || "No owner assigned"}
            </span>,
            `${c.terms === null ? "Not selected" : c.terms + " days"} / ${c.creditLimit ? money(c.creditLimit) : "No limit"}`,
            <span key="bal">
              {money(balance(state, "1100", c.id))}
              <br />
              Credit {money(customerCredit(state, c.id))}
            </span>,
            statusBadge(c.hold ? "Credit Hold" : c.status),
            <div key="actions" className="flex flex-wrap gap-2">
              {(canBill || actor.role === "AR") &&
                small("Edit", () =>
                  setModal({
                    title: "Edit Customer",
                    body: (
                      <CustomerForm
                        state={state}
                        current={c}
                        busy={busy}
                        onSave={(input) =>
                          save((e) => e.saveCustomer(input, c.id))
                        }
                      />
                    ),
                  }),
                )}
              {(canBill || actor.role === "AR") &&
                small(c.status === "Active" ? "Deactivate" : "Reactivate", () =>
                  action("Change Customer Status", [reason], (e, v) =>
                    e.setCustomerStatus(c.id, c.status !== "Active", v.reason),
                  ),
                )}
              {c.hold &&
                actor.role === "FM" &&
                small("Release Hold", () =>
                  action("Release Credit Hold", [reason], (e, v) =>
                    e.releaseHold(c.id, v.reason),
                  ),
                )}
              {small("SOA", () => print(c.id, "SOA"))}
              {small("History", () => history(c.id))}
            </div>,
          ])}
      />
    );
  } else if (view === "Plans") {
    toolbar = canBill && (
      <Button
        onClick={() =>
          setModal({
            title: "Register Plan",
            body: (
              <PlanForm
                busy={busy}
                onSave={(input) => save((e) => e.savePlan(input))}
              />
            ),
          })
        }
      >
        Register Plan
      </Button>
    );
    content = (
      <DataTable
        headers={["Plan", "Monthly Price", "Cycles", "Status", "Actions"]}
        rows={state.plans
          .filter((p) => match(p.name, p.description))
          .map((p) => [
            <div key={p.id}>
              <strong>{p.name}</strong>
              <p>{p.description}</p>
            </div>,
            p.monthlyPrice === null ? "Custom amount" : money(p.monthlyPrice),
            p.cycles.map((c) => `${c}m`).join(", "),
            statusBadge(p.status),
            <div key="actions" className="flex flex-wrap gap-2">
              {canBill &&
                small("Edit", () =>
                  setModal({
                    title: "Edit Plan",
                    body: (
                      <PlanForm
                        current={p}
                        busy={busy}
                        onSave={(input) => save((e) => e.savePlan(input, p.id))}
                      />
                    ),
                  }),
                )}
              {actor.role === "FM" &&
                small(p.status === "Active" ? "Deactivate" : "Activate", () =>
                  confirm("Change Plan Status", (e) =>
                    e.setPlanStatus(p.id, p.status !== "Active"),
                  ),
                )}
              {small("History", () => history(p.id))}
            </div>,
          ])}
      />
    );
  } else if (view === "Subscriptions") {
    toolbar = canBill && (
      <Button
        onClick={() =>
          setModal({
            title: "New Subscription",
            body: (
              <SubscriptionForm
                state={state}
                busy={busy}
                onSave={(input) => save((e) => e.createSubscription(input))}
              />
            ),
          })
        }
      >
        New Subscription
      </Button>
    );
    content = (
      <DataTable
        headers={[
          "Subscription / Customer",
          "Plan / Rate",
          "Billed Period",
          "Next Bill",
          "Status",
          "Actions",
        ]}
        rows={state.subscriptions
          .filter((s) => match(s.id, customerName(s.customerId), s.status))
          .map((s) => [
            <div key={s.id}>
              <strong>{s.id}</strong>
              <p>{customerName(s.customerId)}</p>
            </div>,
            <span key="plan">
              {state.plans.find((p) => p.id === s.planId)?.name}
              <br />
              {money(s.rate)} / {s.cycle}m
            </span>,
            `${s.currentFrom || "Not billed"} / ${s.currentTo}`,
            s.termination ? `Ends ${s.termination.date}` : s.nextBill,
            statusBadge(s.status),
            <div key="actions" className="flex flex-wrap gap-2">
              {canAR &&
                ["Active", "Past Due"].includes(s.status) &&
                small("Change Plan", () =>
                  action(
                    "Change Plan with Proration",
                    [
                      {
                        key: "plan",
                        label: "New plan",
                        options: state.plans
                          .filter(
                            (p) =>
                              p.status === "Active" &&
                              p.cycles.includes(s.cycle),
                          )
                          .map((p) => ({ value: p.id, label: p.name })),
                      },
                      {
                        key: "rate",
                        label: "New VAT-inclusive cycle amount",
                        value: (s.rate / 100).toFixed(2),
                      },
                      {
                        key: "date",
                        label: "Effective date",
                        type: "date",
                        value: state.businessDate,
                      },
                      reason,
                    ],
                    (e, v) =>
                      e.changePlan(
                        s.id,
                        v.plan,
                        parseMoney(v.rate),
                        v.date,
                        v.reason,
                      ),
                  ),
                )}
              {canAR &&
                !["Cancelled", "Draft"].includes(s.status) &&
                !s.termination &&
                small("Terminate", () =>
                  action(
                    "Schedule Termination",
                    [
                      {
                        key: "date",
                        label: "Effective date",
                        type: "date",
                        value: s.currentTo || state.businessDate,
                      },
                      {
                        key: "notice",
                        label: "Notice received",
                        type: "date",
                        value: state.businessDate,
                      },
                      {
                        key: "type",
                        label: "Termination type",
                        options: options([
                          "Customer request",
                          "Non-payment",
                          "Business closure",
                          "Contract end",
                        ]),
                      },
                      {
                        key: "treatment",
                        label: "Unused period treatment",
                        options: options(["CREDIT", "REFUND", "FORFEIT"]),
                      },
                      {
                        key: "fee",
                        label: "VAT-inclusive termination fee",
                        value: "0.00",
                      },
                      reason,
                    ],
                    (e, v) =>
                      e.cancelSubscription(s.id, {
                        date: v.date,
                        notice: v.notice,
                        type: v.type,
                        treatment: v.treatment as
                          "CREDIT" | "REFUND" | "FORFEIT",
                        fee: parseMoney(v.fee),
                        reason: v.reason,
                      }),
                  ),
                )}
              {small("History", () => history(s.id))}
            </div>,
          ])}
      />
    );
  } else if (view === "Recurring Billing") {
    toolbar = canAR && (
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() =>
            confirm("Run Recurring Billing", (e) => e.billingRun())
          }
        >
          Run Billing
        </Button>
        {small("Recognize Revenue", () =>
          confirm("Recognize Daily Revenue", (e) => e.recognizeRevenue()),
        )}
        {small("Assess Monthly Penalties", () =>
          confirm("Assess Monthly Penalties", (e) => e.assessPenalties()),
        )}
      </div>
    );
    content = (
      <div className="space-y-4">
        <p className="rounded-xl border bg-white p-4 text-sm text-slate-600">
          Billing is idempotent by subscription cycle. Suspended and cancelled
          subscriptions do not bill. Generated invoices may post before
          handwritten numbers are available; numbers remain mandatory for
          printing and close.
        </p>
        {invoicesTable(
          state.invoices.filter((i) =>
            ["SUBSCRIPTION", "PRORATION"].includes(i.kind),
          ),
        )}
      </div>
    );
  } else if (view === "Sales Invoices" || view === "Service Invoices") {
    const kind = view === "Sales Invoices" ? "SALES" : "SERVICE";
    toolbar = canBill && (
      <Button
        onClick={() =>
          setModal({
            title: `New ${view.slice(0, -1)}`,
            body: (
              <InvoiceForm
                state={state}
                kind={kind}
                busy={busy}
                onSave={(input) => save((e) => e.saveInvoice(input))}
              />
            ),
          })
        }
      >
        New Invoice
      </Button>
    );
    content = invoicesTable(state.invoices.filter((i) => i.kind === kind));
  } else if (view === "Invoice Numbers") {
    content = (
      <DataTable
        headers={[
          "Document",
          "Customer",
          "Booklet / Number",
          "Status",
          "Actions",
        ]}
        rows={state.invoices
          .filter(
            (i) =>
              i.kind !== "DM" &&
              match(i.no, i.id, i.manualNo, customerName(i.customerId)),
          )
          .map((i) => [
            i.no || i.id,
            customerName(i.customerId),
            `${i.booklet || "-"} / ${i.manualNo || "Missing"}`,
            statusBadge(i.status),
            <div key="actions" className="flex gap-2">
              {!i.manualNo &&
                i.status !== "Void" &&
                (canAR || canBill) &&
                small("Record Number", () =>
                  action(
                    "Record Booklet Number",
                    [
                      {
                        key: "booklet",
                        label: "Booklet",
                        options: options(["SI", "SV"]),
                        value: i.kind === "SERVICE" ? "SV" : "SI",
                      },
                      {
                        key: "number",
                        label: "Printed / handwritten invoice number",
                      },
                      {
                        key: "date",
                        label: "Written invoice date",
                        type: "date",
                        value: state.businessDate,
                      },
                    ],
                    (e, v) =>
                      e.setInvoiceNumber(
                        i.id,
                        v.booklet as "SI" | "SV",
                        v.number,
                        v.date,
                      ),
                  ),
                )}
              {small("History", () => history(i.id))}
            </div>,
          ])}
      />
    );
  } else if (view === "Credit & Debit Memos") {
    toolbar = (canBill || canAR) && (
      <Button
        onClick={() =>
          setModal({
            title: "Credit / Debit Memo Request",
            body: (
              <MemoForm
                state={state}
                busy={busy}
                onSave={(input) => save((e) => e.createMemo(input))}
              />
            ),
          })
        }
      >
        New Memo
      </Button>
    );
    content = (
      <div className="space-y-6">
        <DataTable
          headers={[
            "Memo",
            "Customer / Invoice",
            "Category / Reason",
            "Amount",
            "Status",
            "Actions",
          ]}
          rows={state.memos
            .filter((m) =>
              match(m.no, m.id, customerName(m.customerId), m.reason),
            )
            .map((m) => [
              m.no || m.id,
              `${customerName(m.customerId)} / ${state.invoices.find((i) => i.id === m.invoiceId)?.no || "Unlinked"}`,
              `${m.category}: ${m.reason}`,
              money(m.amount),
              statusBadge(m.status),
              <div key="actions" className="flex gap-2">
                {m.status === "Approved" &&
                  small("Print", () => print(m.id, m.kind))}
                {small("History", () => history(m.id))}
              </div>,
            ])}
        />
        <h2 className="font-semibold">Collectible Debit Memos</h2>
        {invoicesTable(state.invoices.filter((i) => i.kind === "DM"))}
      </div>
    );
  } else if (view === "Collection Entry" || view === "Collection Posting") {
    toolbar = canCollect && (
      <Button
        onClick={() =>
          setModal({
            title: "Collection Entry",
            body: (
              <CollectionForm
                state={state}
                busy={busy}
                onSave={(input) => save((e) => e.saveCollection(input))}
              />
            ),
          })
        }
      >
        New Collection Draft
      </Button>
    );
    content = (
      <DataTable
        headers={[
          "Draft / Customer",
          "Date / Mode",
          "Cash / CWT / Credit",
          "Status",
          "Actions",
        ]}
        rows={state.drafts
          .filter(
            (d) =>
              (view === "Collection Entry" || d.status === "Draft") &&
              match(d.id, customerName(d.customerId), d.receiptNo),
          )
          .map((d) => [
            <div key={d.id}>
              <strong>{d.id}</strong>
              <p>{customerName(d.customerId)}</p>
            </div>,
            `${d.date} / ${d.mode}`,
            `${money(d.cash)} / ${money(d.cwt)} / ${money(d.credit)}`,
            statusBadge(d.status),
            <div key="actions" className="flex flex-wrap gap-2">
              {d.status === "Draft" && canCollect && (
                <>
                  {small("Edit", () =>
                    setModal({
                      title: "Edit Collection Draft",
                      body: (
                        <CollectionForm
                          state={state}
                          current={d}
                          busy={busy}
                          onSave={(input) =>
                            save((e) => e.saveCollection(input, d.id))
                          }
                        />
                      ),
                    }),
                  )}
                  {small("Post", () =>
                    confirm("Post Collection", (e) => e.postCollection(d.id)),
                  )}
                  {small("Delete Draft", () =>
                    confirm("Delete Collection Draft", (e) =>
                      e.deleteCollection(d.id),
                    ),
                  )}
                </>
              )}
              {small("History", () => history(d.id))}
            </div>,
          ])}
      />
    );
  } else if (view === "Collection Register") {
    content = (
      <DataTable
        headers={[
          "Receipt / Customer",
          "Date / Mode",
          "Cash / CWT / Credit",
          "Status",
          "Actions",
        ]}
        rows={state.receipts
          .filter((r) =>
            match(r.id, r.receiptNo, customerName(r.customerId), r.mode),
          )
          .map((r) => [
            <div key={r.id}>
              <strong>{r.receiptNo}</strong>
              <p>{r.id}</p>
              <p>{customerName(r.customerId)}</p>
            </div>,
            `${r.date} / ${r.mode}`,
            `${money(r.cash)} / ${money(r.cwt)} / ${money(r.credit)}`,
            statusBadge(r.status),
            <div key="actions" className="flex max-w-xs flex-wrap gap-2">
              {small("Print", () => print(r.id, "RECEIPT"))}
              {canCollect &&
                r.status === "Posted" &&
                small("Request Void", () =>
                  action("Request Receipt Void", [reason], (e, v) =>
                    e.requestReceiptVoid(r.id, v.reason),
                  ),
                )}
              {canCollect &&
                r.mode.includes("Check") &&
                r.status === "Posted" &&
                small("Dishonor", () =>
                  action(
                    "Dishonor Check",
                    [
                      {
                        key: "reason",
                        label: "Dishonor reason (DAIF, closed account, etc.)",
                      },
                    ],
                    (e, v) => e.dishonorCheck(r.id, v.reason),
                  ),
                )}
              {small("History", () => history(r.id))}
            </div>,
          ])}
      />
    );
  } else if (view === "Short Payments") {
    content = (
      <DataTable
        headers={[
          "Receipt / Invoice",
          "Customer",
          "Reason",
          "Original / Remaining",
          "Status",
          "Actions",
        ]}
        rows={state.shortages
          .filter((s) => match(s.id, s.reason, s.receiptId))
          .map((s) => [
            <span key={s.id}>
              {s.receiptId}
              <br />
              {state.invoices.find((i) => i.id === s.invoiceId)?.no}
            </span>,
            customerName(
              state.invoices.find((i) => i.id === s.invoiceId)!.customerId,
            ),
            s.reason,
            `${money(s.amount)} / ${money(s.remaining)}`,
            statusBadge(s.status),
            <div key="actions" className="flex gap-2">
              {canAR &&
                s.status === "Open" &&
                small("Absorb", () =>
                  action(
                    "Absorb Outstanding Shortage",
                    [
                      {
                        key: "amount",
                        label: "Amount to absorb",
                        value: (s.remaining / 100).toFixed(2),
                      },
                      {
                        key: "reason",
                        label: "Reason",
                        options: options([
                          "Bank charges",
                          "Customer deduction or dispute",
                          "Partial payment by agreement",
                          "CWT certificate not provided",
                          "Rounding",
                          "Other",
                        ]),
                      },
                      { key: "remarks", label: "Remarks" },
                    ],
                    (e, v) =>
                      e.absorbShortage(
                        s.id,
                        parseMoney(v.amount),
                        v.reason,
                        v.remarks,
                      ),
                  ),
                )}
              {small("History", () => history(s.id))}
            </div>,
          ])}
      />
    );
  } else if (view === "Collection Follow-Up") {
    toolbar = canAR && (
      <Button
        onClick={() =>
          setModal({
            title: "Log Collection Follow-Up",
            body: (
              <FollowUpForm
                state={state}
                busy={busy}
                onSave={(input) => save((e) => e.logFollowUp(input))}
              />
            ),
          })
        }
      >
        Log Follow-Up
      </Button>
    );
    content = (
      <div className="space-y-5">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
          Needs follow-up:{" "}
          {needsFollowUp(state)
            .map((c) => c.name)
            .join(", ") || "None"}
          . Due next contacts:{" "}
          {
            state.followUps.filter(
              (f) => f.nextDate && f.nextDate <= state.businessDate,
            ).length
          }
          . No messages are sent automatically.
        </div>
        <DataTable
          headers={[
            "Customer / Date",
            "Channel / Contact",
            "Outcome / Notes",
            "Promise / Next",
            "Status",
            "History",
          ]}
          rows={state.followUps
            .filter((f) =>
              match(customerName(f.customerId), f.outcome, f.notes),
            )
            .slice()
            .reverse()
            .map((f) => [
              `${customerName(f.customerId)} / ${f.date}`,
              `${f.channel} / ${f.contact}`,
              `${f.outcome}: ${f.notes}`,
              `${f.promisedDate ? money(f.promisedAmount) + " by " + f.promisedDate : "No promise"} / Next ${f.nextDate || "Not set"}`,
              statusBadge(promiseStatus(state, f) || "Logged"),
              small("History", () => history(f.id)),
            ])}
        />
      </div>
    );
  } else if (view === "Refunds") {
    toolbar = canAR && (
      <Button
        onClick={() =>
          action(
            "Request Credit Disposition",
            [
              { key: "customer", label: "Customer", options: customers },
              { key: "amount", label: "Amount" },
              {
                key: "type",
                label: "Disposition",
                options: options(["REFUND", "INCOME"]),
              },
              reason,
            ],
            (e, v) =>
              e.requestCreditAction(
                v.customer,
                parseMoney(v.amount),
                v.type as "REFUND" | "INCOME",
                v.reason,
              ),
          )
        }
      >
        Credit to Refund / Income
      </Button>
    );
    content = (
      <DataTable
        headers={[
          "Request / Customer",
          "Type / Reason",
          "Amount",
          "Status",
          "Actions",
        ]}
        rows={state.refunds
          .filter((r) => match(r.id, customerName(r.customerId), r.reason))
          .map((r) => [
            `${r.id} / ${customerName(r.customerId)}`,
            `${r.type}: ${r.reason}`,
            money(r.amount),
            statusBadge(r.status),
            <div key="actions" className="flex gap-2">
              {r.status === "Approved" &&
                actor.role === "FM" &&
                small("Release", () =>
                  action(
                    "Release Approved Refund",
                    [
                      {
                        key: "method",
                        label: "Payout method",
                        options: options(["Bank transfer", "Company check"]),
                      },
                      { key: "reference", label: "Payout reference *" },
                    ],
                    (e, v) => e.releaseRefund(r.id, v.method, v.reference),
                  ),
                )}
              {small("History", () => history(r.id))}
            </div>,
          ])}
      />
    );
  } else if (view === "Approvals") {
    content = (
      <div className="space-y-4">
        <p className="text-sm text-slate-500">
          Independent approvers only. Write-offs require Finance Manager review
          before General Manager sign-off. Demo personas are not authenticated
          identities.
        </p>
        <DataTable
          headers={[
            "Type / Reference",
            "Customer",
            "Amount / Reason",
            "Required Role",
            "Status",
            "Decision",
          ]}
          rows={state.approvals
            .filter((a) =>
              match(a.recordId, a.kind, a.status, customerName(a.customerId)),
            )
            .slice()
            .reverse()
            .map((a) => [
              `${a.kind} / ${a.recordId}`,
              customerName(a.customerId),
              `${money(a.amount)} / ${a.reason}`,
              a.role,
              statusBadge(a.status),
              <div key="actions" className="flex gap-2">
                {a.status === "Pending" &&
                  actor.approvals &&
                  actor.id !== a.requestedBy &&
                  (actor.role === a.role ||
                    (a.role === "AR" && actor.role === "FM")) && (
                    <>
                      {small("Approve", () =>
                        action(
                          a.kind === "WRITE_OFF" && a.role === "FM"
                            ? "Review Write-Off"
                            : "Approve Request",
                          [reason],
                          (e, v) => e.decideApproval(a.id, true, v.reason),
                        ),
                      )}
                      {small("Decline", () =>
                        action("Decline Request", [reason], (e, v) =>
                          e.decideApproval(a.id, false, v.reason),
                        ),
                      )}
                    </>
                  )}
                {small("History", () => history(a.recordId))}
              </div>,
            ])}
        />
      </div>
    );
  } else if (view === "Period Closing") {
    content = (
      <PeriodPanel
        state={state}
        canAR={canAR}
        isFM={actor.role === "FM"}
        action={action}
        confirm={confirm}
      />
    );
  } else if (view === "Reports") {
    content = <Reports state={state} />;
  } else if (view === "Print Templates") {
    content = (
      <DataTable
        headers={["Template", "Document Type", "Company / Paper", "Actions"]}
        rows={state.templates.map((t) => [
          t.name,
          t.kind,
          `${t.company} / ${t.paper}`,
          <div key="actions" className="flex gap-2">
            {actor.role === "FM" &&
              small("Edit Template", () =>
                action(
                  "Save Print Template",
                  [
                    { key: "name", label: "Name", value: t.name },
                    { key: "title", label: "Printed title", value: t.title },
                    { key: "company", label: "Company", value: t.company },
                    { key: "address", label: "Address", value: t.address },
                    { key: "tin", label: "Company TIN", value: t.tin },
                    { key: "footer", label: "Footer", value: t.footer },
                    {
                      key: "paper",
                      label: "Paper",
                      value: t.paper,
                      options: options(["letter", "half-letter"]),
                    },
                  ],
                  (e, v) =>
                    e.saveTemplate({
                      ...t,
                      ...v,
                      paper: v.paper as PrintTemplate["paper"],
                    }),
                ),
              )}
            {small("History", () => history(t.id))}
          </div>,
        ])}
      />
    );
  } else if (view === "Reminders") {
    toolbar = (
      <Button
        onClick={() =>
          confirm("Acknowledge Reminder Review", (e) =>
            e.acknowledgeReminders(),
          )
        }
      >
        Acknowledge Review
      </Button>
    );
    content = (
      <div className="space-y-4">
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
          In-app reminders only. Email, SMS, courier and scheduled background
          delivery are not connected. Acknowledgement does not mark messages as
          sent.
        </p>
        <DataTable
          headers={[
            "Customer",
            "Open AR",
            "Overdue",
            "Credit",
            "Follow-Up",
            "SOA",
          ]}
          rows={state.customers
            .filter((c) => balance(state, "1100", c.id) > 0)
            .map((c) => [
              c.name,
              money(balance(state, "1100", c.id)),
              money(
                sum(
                  aging(state)
                    .filter((r) => r.invoice.customerId === c.id && r.days > 0)
                    .map((r) => r.amount),
                ),
              ),
              money(availableCredit(state, c.id)),
              needsFollowUp(state).some((n) => n.id === c.id)
                ? "Needs contact"
                : "Recent contact / active promise",
              small("Print SOA", () => print(c.id, "SOA")),
            ])}
        />
      </div>
    );
  } else if (view === "Audit & Integration") {
    content = (
      <div className="space-y-5">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
          All integration events below are pending handoff records, not sent or
          acknowledged. Directus legacy sales_invoice and collection tables do
          not provide this module&apos;s transactional schema. Browser audit
          data is editable by the device owner and is not a security boundary.
        </div>
        <DataTable
          headers={["Timestamp PHT", "Actor", "Record", "Action"]}
          rows={state.audit
            .filter((a) => match(a.actorName, a.recordId, a.action))
            .slice()
            .reverse()
            .map((a) => [pht(a.timestamp), a.actorName, a.recordId, a.action])}
        />
        <h2 className="font-semibold">Integration Outbox</h2>
        <DataTable
          headers={["Event", "Kind", "Reference", "Status"]}
          rows={state.outbox.map((o) => [o.id, o.kind, o.recordId, o.status])}
        />
        <h2 className="font-semibold">Journal Register</h2>
        <DataTable
          headers={[
            "Journal / Date",
            "Source / Reference",
            "Debits",
            "Credits",
            "Actor",
          ]}
          rows={state.journals.map((j) => [
            `${j.id} / ${j.date}`,
            `${j.source} / ${j.documentId}`,
            money(sum(j.lines.map((l) => l.debit))),
            money(sum(j.lines.map((l) => l.credit))),
            j.actorId,
          ])}
        />
      </div>
    );
  }
  return (
    <main className="min-h-screen bg-slate-50 text-slate-800">
      <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs text-amber-900">
        LOCAL DEMO ONLY | Browser storage, switchable personas, no remote
        posting or message delivery
      </div>
      <div className="mx-auto flex max-w-[1800px] flex-col lg:flex-row">
        <aside className="border-b bg-white p-4 lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:shrink-0 lg:overflow-y-auto lg:border-r">
          <div className="mb-6 flex items-center gap-3 px-2">
            <span className="rounded-xl bg-teal-800 p-2 text-white">
              <Landmark className="size-5" />
            </span>
            <div>
              <h1 className="font-semibold tracking-tight">Collections & Receivables</h1>
              <p className="text-xs text-slate-500">Financial Management</p>
            </div>
          </div>
          <nav
            aria-label="Collections & Receivables"
            className="flex gap-1 overflow-x-auto lg:flex-col"
          >
            {NAV.map((item) => (
              <button
                type="button"
                key={item}
                aria-current={view === item ? "page" : undefined}
                className={`whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm ${view === item ? "bg-teal-50 font-semibold text-teal-800" : "text-slate-500 hover:bg-slate-50"}`}
                onClick={() => {
                  setView(item);
                  setSearch("");
                }}
              >
                {item}
              </button>
            ))}
          </nav>
        </aside>
        <section className="min-w-0 flex-1">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b bg-white px-5 py-4 sm:px-8">
            <span className="text-xs text-slate-500">
              FINANCE / RECEIVABLES /{" "}
              <strong className="text-teal-700">{view.toUpperCase()}</strong>
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Demo persona"
                className="max-w-52 rounded border px-2 py-1 text-xs"
                value={actor.id}
                onChange={(e) =>
                  setActor(DEMO_ACTORS.find((a) => a.id === e.target.value)!)
                }
              >
                {DEMO_ACTORS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.role})
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void reload()}
                aria-label="Reload local data"
              >
                <RefreshCw className="size-4" />
              </Button>
            </div>
          </header>
          <div className="space-y-6 p-4 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-teal-700">
                  Vertex Ledger
                </p>
                <h2 className="text-3xl font-semibold tracking-tight text-slate-900">
                  {view}
                </h2>
                <p className="mt-2 text-sm text-slate-500">
                  Business date {state.businessDate} | Revision {state.revision}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canAR &&
                  small("Business Date", () =>
                    action(
                      "Set Business Date",
                      [
                        {
                          key: "date",
                          label: "Date",
                          type: "date",
                          value: state.businessDate,
                        },
                      ],
                      (e, v) => e.setBusinessDate(v.date),
                    ),
                  )}
                {toolbar}
              </div>
            </div>
            {error && (
              <div
                role="alert"
                className="sticky top-2 z-50 flex gap-2 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800"
              >
                <AlertCircle className="size-5 shrink-0" />
                {error}
              </div>
            )}
            {notice && (
              <p
                role="status"
                className="flex items-center gap-2 text-xs text-teal-800"
              >
                <CheckCircle2 className="size-4" />
                {notice}
              </p>
            )}
            {![
              "Dashboard",
              "Reports",
              "Period Closing",
              "Print Templates",
              "Reminders",
            ].includes(view) && (
              <div className="relative max-w-md">
                <Search className="absolute left-3 top-2.5 size-4 text-slate-400" />
                <Input
                  className="bg-white pl-9"
                  aria-label={`Search ${view}`}
                  placeholder={`Search ${view.toLowerCase()}...`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            )}
            {content}
            <footer className="flex items-center gap-2 border-t pt-5 text-xs text-slate-400">
              <BookOpen className="size-4" />
              Integer-centavo ledger | PFRS 15 / PFRS 9 workflow model | Local
              demonstration, not production accounting certification
            </footer>
          </div>
        </section>
      </div>
      <Dialog
        open={!!modal}
        onOpenChange={(open) => {
          if (!open && !busy) setModal(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{modal?.title}</DialogTitle>
            <DialogDescription>
              Local demonstration workflow. Actions are validated and persisted
              only in this browser.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p
              role="alert"
              className="rounded bg-red-50 p-3 text-sm text-red-800"
            >
              {error}
            </p>
          )}
          {modal?.body}
        </DialogContent>
      </Dialog>
    </main>
  );
}

function PeriodPanel({
  state,
  canAR,
  isFM,
  action,
  confirm,
}: {
  state: ARState;
  canAR: boolean;
  isFM: boolean;
  action: (
    title: string,
    fields: ActionField[],
    work: (engine: AREngine, values: Record<string, string>) => unknown,
  ) => void;
  confirm: (title: string, work: (engine: AREngine) => unknown) => void;
}) {
  const [month, setMonth] = useState(state.businessDate.slice(0, 7));
  const calculation = ecl(state);
  let checks: ReturnType<typeof checklist> = [];
  try {
    checks = checklist(state, month);
  } catch {
    /* Invalid partially entered month is not actionable. */
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label="Accounting month"
          type="month"
          value={month}
          onChange={setMonth}
        />
        {canAR && (
          <>
            <Button
              onClick={() =>
                confirm("Review and Post ECL", (e) => e.reviewEcl())
              }
            >
              Review ECL
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                confirm("Recognize Revenue", (e) => e.recognizeRevenue())
              }
            >
              Recognize Revenue
            </Button>
          </>
        )}
        {isFM && (
          <Button
            variant="outline"
            onClick={() =>
              action(
                "Set ECL Matrix",
                [
                  ...state.eclRates.map((rate, i) => ({
                    key: `r${i}`,
                    label: `${BUCKETS[i]} %`,
                    value: String(rate),
                  })),
                  { key: "reason", label: "Change reason" },
                ],
                (e, v) =>
                  e.setEclRates(
                    [
                      Number(v.r0),
                      Number(v.r1),
                      Number(v.r2),
                      Number(v.r3),
                      Number(v.r4),
                    ],
                    v.reason,
                  ),
              )
            }
          >
            Edit ECL Rates
          </Button>
        )}
      </div>
      <Card className="shadow-none">
        <CardContent className="p-5">
          <p className="text-sm">
            Required ECL {money(calculation.required)} | Current allowance{" "}
            {money(calculation.current)} | Adjustment{" "}
            {money(calculation.adjustment)}
          </p>
          <ul className="mt-5 space-y-3">
            {checks.map((check) => (
              <li
                key={check.label}
                className="flex items-center justify-between gap-3 border-b pb-3 text-sm"
              >
                <span>{check.label}</span>
                {statusBadge(check.ok ? "Complete" : "Incomplete")}
              </li>
            ))}
          </ul>
          <div className="mt-5 flex gap-3">
            {canAR && (
              <Button
                disabled={!checks.length || checks.some((c) => !c.ok)}
                onClick={() =>
                  action(
                    "Close Period",
                    [{ key: "remarks", label: "Closing remarks" }],
                    (e, v) => e.closePeriod(month, v.remarks),
                  )
                }
              >
                Close Period
              </Button>
            )}
            {isFM && state.periods[month] === "Closed" && (
              <Button
                variant="outline"
                onClick={() =>
                  action(
                    "Reopen Period",
                    [{ key: "reason", label: "Reopening reason *" }],
                    (e, v) => e.reopenPeriod(month, v.reason),
                  )
                }
              >
                Reopen Period
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
      <DataTable
        headers={["Month", "Status"]}
        rows={Object.entries(state.periods)
          .sort()
          .map(([key, value]) => [key, statusBadge(value)])}
      />
    </div>
  );
}

function Reports({ state }: { state: ARState }) {
  const [report, setReport] = useState("Aging");
  const [customerId, setCustomerId] = useState("");
  const [bucket, setBucket] = useState("");
  const [date, setDate] = useState(state.businessDate);
  const [quarter, setQuarter] = useState(
    String(Math.ceil(Number(state.businessDate.slice(5, 7)) / 3)),
  );
  let headers: string[] = [];
  let rows: (string | number)[][] = [];
  if (report === "Aging") {
    headers = [
      "Customer",
      "Invoice",
      "Invoice Date",
      "Due",
      "Days",
      "Bucket",
      "Outstanding PHP",
    ];
    rows = agingReport(state, customerId, bucket).map((r) => [
      r.customer,
      r.invoice,
      r.date,
      r.due,
      r.days,
      r.bucket,
      r.amount / 100,
    ]);
  }
  if (report === "Daily Collections") {
    headers = [
      "Receipt",
      "Customer",
      "Mode",
      "Collector",
      "Cash PHP",
      "CWT PHP",
      "Credits PHP",
    ];
    rows = dailyCollections(state, date, customerId).map((r) => [
      r.receipt,
      r.customer,
      r.mode,
      r.collector,
      r.cash / 100,
      r.cwt / 100,
      r.credit / 100,
    ]);
  }
  if (report === "Deferred Revenue") {
    headers = [
      "Invoice",
      "Customer",
      "From",
      "To",
      "Billed Base PHP",
      "Credits PHP",
      "Recognized PHP",
      "Ending PHP",
    ];
    rows = deferredRevenue(state, customerId).map((r) => [
      r.invoice,
      r.customer,
      r.from,
      r.to,
      r.billed / 100,
      r.credits / 100,
      r.recognized / 100,
      r.ending / 100,
    ]);
  }
  if (report === "BIR 2307") {
    headers = [
      "Date",
      "Customer",
      "TIN",
      "ATC",
      "Certificate",
      "Receipt",
      "CWT PHP",
    ];
    rows = bir2307(
      state,
      Number(date.slice(0, 4)) || Number(state.businessDate.slice(0, 4)),
      Number(quarter) || 1,
      customerId,
    ).map((r) => [
      r.date,
      r.customer,
      r.tin,
      r.atc,
      r.certificate,
      r.receipt,
      r.cwt / 100,
    ]);
  }
  if (report === "Trial Balance") {
    headers = ["Account", "Name", "Debit PHP", "Credit PHP"];
    rows = (Object.keys(ACCOUNTS) as (keyof typeof ACCOUNTS)[]).map(
      (account) => {
        const amount = balance(state, account);
        return [
          account,
          ACCOUNTS[account],
          Math.max(0, amount) / 100,
          Math.max(0, -amount) / 100,
        ];
      },
    );
  }
  if (report === "Reconciliation") {
    headers = ["Control", "Ledger PHP", "Subledger PHP", "Difference PHP"];
    const ar = sum(state.invoices.filter(posted).map(openAmount));
    const deferred = sum(state.invoices.filter(posted).map(deferredRemaining));
    rows = [
      [
        "Trade AR",
        balance(state, "1100") / 100,
        ar / 100,
        (balance(state, "1100") - ar) / 100,
      ],
      [
        "Deferred revenue",
        -balance(state, "2200") / 100,
        deferred / 100,
        (-balance(state, "2200") - deferred) / 100,
      ],
    ];
  }
  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-500">
        Read-only reports. Aging and deferred revenue reflect current
        business-date balances, not reconstructed historical snapshots. Exports
        contain no edit actions or document links.
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField
          label="Report"
          value={report}
          options={options([
            "Aging",
            "Daily Collections",
            "Deferred Revenue",
            "BIR 2307",
            "Trial Balance",
            "Reconciliation",
          ])}
          onChange={setReport}
        />
        {!["Trial Balance", "Reconciliation"].includes(report) && (
          <SearchSelect
            label="Customer (blank = all)"
            value={customerId}
            options={customerOptions(state)}
            onChange={setCustomerId}
          />
        )}
        {report === "Aging" && (
          <SelectField
            label="Aging bucket"
            value={bucket}
            options={BUCKETS.map((label, i) => ({ value: String(i), label }))}
            onChange={setBucket}
            blank="All buckets"
          />
        )}
        {["Daily Collections", "BIR 2307"].includes(report) && (
          <TextField
            label={
              report === "BIR 2307" ? "Date in tax year" : "Collection date"
            }
            type="date"
            value={date}
            onChange={setDate}
          />
        )}
        {report === "BIR 2307" && (
          <SelectField
            label="Quarter"
            value={quarter}
            options={[1, 2, 3, 4].map((n) => ({
              value: String(n),
              label: `Q${n}`,
            }))}
            onChange={setQuarter}
          />
        )}
      </div>
      <Button
        variant="outline"
        onClick={() => {
          const blob = new Blob(["\ufeff", csv([headers, ...rows])], {
            type: "text/csv;charset=utf-8",
          });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = `ar-${report.toLowerCase().replaceAll(" ", "-")}-${state.businessDate}.csv`;
          anchor.click();
          URL.revokeObjectURL(url);
        }}
      >
        <FileText className="size-4" />
        Export CSV
      </Button>
      <DataTable headers={headers} rows={rows} />
    </div>
  );
}
