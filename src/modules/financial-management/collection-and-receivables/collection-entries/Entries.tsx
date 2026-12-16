"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Button } from "@/components/ui/button";

type Customer = {
  id: number;
  name: string;
  code: string;
  tin: string | null;
  fullPayment: boolean;
  creditHold: boolean;
  atc: string | null;
  excessPolicy?: string | null;
};
type Item = {
  id: number;
  kind: string;
  label: string;
  available: number;
  penaltyOpen?: number;
  gross?: number;
  discount?: number;
  vatIncluded?: number;
  date?: string;
  dueDate?: string | null;
  held?: boolean;
  heldDraftId?: string | null;
  lastCollection?: { crNo: string; shortageReason?: string | null } | null;
  customerId?: number;
  customerCode?: string;
};
type Line = Pick<Item, "id" | "kind"> & { amount: number };
type Method = { method_id: number; method_name: string; coa_id?: number | null };
type Summary = {
  id: string;
  revision: number;
  customer_name: string;
  remarks: string;
};
type Excess = { amount: number; disposition?: string | null } | null;
type Shortage = {
  amount: number;
  reason?: string | null;
  remarks?: string;
  treatment?: string | null;
} | null;
type Draft = {
  id?: string;
  revision?: number;
  customerId: number;
  items: Line[];
  credits: Line[];
  payment: {
    methodId: number | null;
    amount: number;
    reference?: string;
    bank?: string;
    checkDate?: string | null;
  };
  withholding: { amount: number; certificate?: string };
  excess?: Excess;
  shortage?: Shortage;
  shortageCr?: string | null;
  remarks: string;
};
const blank: Draft = {
  customerId: 0,
  items: [],
  credits: [],
  payment: { amount: 0, methodId: null },
  withholding: { amount: 0 },
  excess: null,
  shortage: null,
  remarks: "",
};
const SHORT_REASONS = [
  "Bank charges deducted by customer / bank",
  "Customer deduction or dispute",
  "Partial payment by agreement",
  "CWT certificate not yet provided",
  "Rounding difference",
  "Other",
];
const money = (n: number) =>
  (n / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
const field = "block w-full rounded-md border bg-background p-2 mt-1";
const key = (i: Line | Item) => i.kind + ":" + i.id;
const sum = (lines: Line[]) => lines.reduce((s, x) => s + (x.amount || 0), 0);

function totalsOf(draft: Draft, cwtAmount: number, adjOn: boolean) {
  const items = sum(draft.items);
  const credits = sum(draft.credits);
  const paid = (draft.payment.amount || 0) + cwtAmount;
  const raw = paid - (items - credits);
  const excessAmt = adjOn && raw > 0 ? raw : 0;
  const shortageAmt = adjOn && raw < 0 ? -raw : 0;
  const due = items - credits + excessAmt - shortageAmt;
  return { items, credits, excess: excessAmt, shortage: shortageAmt, due, paid, raw, diff: paid - due };
}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(
    "/api/fm/collection-and-receivables/collection-entries/" + path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    }
  );
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Unable to load Collection Entries.");
  return result.data;
}

export default function Entries({
  collector,
  date,
  initialDraftId,
  initialCustomerId,
  initialInvoiceId,
  shortageCr,
}: {
  collector: string;
  date: string;
  initialDraftId?: string;
  initialCustomerId?: number;
  initialInvoiceId?: number;
  shortageCr?: string;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [methods, setMethods] = useState<Method[]>([]);
  const [drafts, setDrafts] = useState<Summary[]>([]);
  const [form, setForm] = useState<Draft>(blank);
  const [sources, setSources] = useState<{ items: Item[]; credits: Item[] }>({
    items: [],
    credits: [],
  });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(true);
  const [cwtOn, setCwtOn] = useState(false);
  const [adjOn, setAdjOn] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [suggestedCwt, setSuggestedCwt] = useState<number | null>(null);
  const [remoteQ, setRemoteQ] = useState("");
  const [remoteResults, setRemoteResults] = useState<Item[]>([]);
  const [remoteMsg, setRemoteMsg] = useState("");
  const [pendingMemos, setPendingMemos] = useState<{ id: number; label: string; status: string }[]>([]);
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const customer = customers.find((c) => c.id === form.customerId);
  const method = methods.find((m) => m.method_id === form.payment.methodId) || null;
  const isCheck = (method?.method_name || "").toLowerCase().includes("check") || Boolean(form.payment.checkDate && form.payment.bank);
  const isCash = !method || (method.method_name || "").toLowerCase() === "cash";
  const cwtAmount = cwtOn ? form.withholding.amount || 0 : 0;
  const totals = useMemo(() => totalsOf(form, cwtAmount, adjOn), [form, cwtAmount, adjOn]);
  const sourceSummary = useMemo(() => {
    const remainingFor = (items: Item[], lines: Line[]) =>
      items.reduce((sum, item) => {
        const openTotal = item.available + (item.penaltyOpen || 0);
        const applied = lines.find((l) => key(l) === key(item))?.amount || 0;
        return sum + Math.max(0, openTotal - applied);
      }, 0);
    return {
      invoices: remainingFor(sources.items.filter((i) => i.kind === "invoice"), form.items),
      debits: remainingFor(sources.items.filter((i) => i.kind === "debit"), form.items),
      credits: remainingFor(sources.credits, form.credits),
    };
  }, [sources, form.items, form.credits]);
  const heldDrafts = [
    ...new Set(sources.items.map((x) => x.heldDraftId).filter((x): x is string => Boolean(x))),
  ];
  const isPostdated = Boolean(form.payment.checkDate && form.payment.checkDate > date);

  function buildPayload(next: Draft = form): Draft {
    const t = totalsOf(next, cwtOn ? next.withholding.amount || 0 : 0, adjOn);
    return {
      ...next,
      payment: {
        ...next.payment,
        reference: next.payment.reference || undefined,
        bank: isCheck ? next.payment.bank || undefined : undefined,
        checkDate: isCheck ? next.payment.checkDate || null : null,
      },
      withholding: {
        amount: cwtOn ? next.withholding.amount || 0 : 0,
        certificate: cwtOn ? next.withholding.certificate || undefined : undefined,
      },
      excess: adjOn && t.raw > 0 ? { amount: t.raw, disposition: next.excess?.disposition || null } : null,
      shortage:
        adjOn && t.raw < 0
          ? {
              amount: -t.raw,
              reason: next.shortage?.reason || null,
              remarks: next.shortage?.remarks || "",
              treatment: next.shortage?.treatment || "open",
            }
          : null,
    };
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      api<Customer[]>("customers"),
      api<Method[]>("payment-methods"),
      api<Summary[]>("drafts"),
    ])
      .then(([c, m, d]) => {
        if (active) {
          setCustomers(c);
          setMethods(m);
          setDrafts(d);
        }
        if (active && initialDraftId) {
          api<Draft>("drafts/" + initialDraftId)
            .then((draft) => {
              if (active) void open(draft);
            })
            .catch(() => {
              if (active) toast.error("Draft " + initialDraftId + " could not be opened.");
            });
        } else if (active && initialCustomerId) {
          const query = "?customerId=" + initialCustomerId;
          Promise.all([
            api<Item[]>("open-items" + query),
            api<Item[]>("credits" + query),
            api<{ id: number; label: string; status: string }[]>(
              "pending-memos" + query,
            ).catch(() => [] as { id: number; label: string; status: string }[]),
          ])
            .then(([items, credits, pending]) => {
              if (!active) return;
              setSources({ items, credits });
              setPendingMemos(pending);
              const item = initialInvoiceId
                ? items.find((x) => x.kind === "invoice" && !x.held && x.id === initialInvoiceId && !x.held)
                : undefined;
              setForm({
                ...blank,
                customerId: initialCustomerId,
                shortageCr: shortageCr || null,
                items: item
                  ? [{ kind: item.kind, id: item.id, amount: item.available + (item.penaltyOpen || 0) }]
                  : [],
              });
              if (initialInvoiceId && !item)
                toast.error("The shortage invoice is no longer open for this customer.");
            })
            .catch(() => {
              if (active) toast.error("Shortage pre-selection could not be loaded.");
            });
        }
      })
      .catch((e) => {
        if (active) toast.error(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [initialDraftId, initialCustomerId, initialInvoiceId, shortageCr]);

  useEffect(() => {
    if (!form.customerId) {
      setProblems([]);
      setSuggestedCwt(null);
      return;
    }
    if (checkTimer.current) clearTimeout(checkTimer.current);
    checkTimer.current = setTimeout(() => {
      api<{ problems: string[]; suggestedCwt?: number | null }>("draft-check", "POST", buildPayload())
        .then((r) => {
          setProblems(r.problems || []);
          setSuggestedCwt(r.suggestedCwt ?? null);
        })
        .catch(() => {
          setProblems([]);
          setSuggestedCwt(null);
        });
    }, 450);
    return () => {
      if (checkTimer.current) clearTimeout(checkTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.customerId, form.items, form.credits, form.payment, form.withholding, form.excess, form.shortage, cwtOn, adjOn, customers]);

  async function perform(task: () => Promise<void>) {
    setBusy(true);
    try {
      await task();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  async function open(next: Draft) {
    const query = "?customerId=" + next.customerId;
    const [items, credits, pending] = next.customerId
      ? await Promise.all([
          api<Item[]>(
            "open-items" + query + (next.id ? "&draftId=" + next.id : "")
          ),
          api<Item[]>("credits" + query),
          api<{ id: number; label: string; status: string }[]>(
            "pending-memos" + query,
          ).catch(() => [] as { id: number; label: string; status: string }[]),
        ])
      : [[], [], []];
    setSources({ items, credits });
    setPendingMemos(pending);
    setForm(next);
    setCwtOn((next.withholding?.amount || 0) > 0);
    setAdjOn(Boolean(next.excess?.amount || next.shortage?.amount));
    setRemoteResults([]);
    setRemoteMsg("");
  }
  function resetForm() {
    setForm(blank);
    setCwtOn(false);
    setAdjOn(false);
    setProblems([]);
    setSuggestedCwt(null);
    setSources({ items: [], credits: [] });
    setRemoteResults([]);
    setRemoteMsg("");
    setRemoteQ("");
    setPendingMemos([]);
  }
  async function save(remove = false, goToPosting = false) {
    const { id, ...rest } = buildPayload();
    const result = await api<{ id: string }>(
      id ? "drafts/" + id : "drafts",
      remove ? "DELETE" : id ? "PATCH" : "POST",
      remove ? { revision: form.revision } : { ...rest, ...(id ? { revision: form.revision } : {}) }
    );
    if (goToPosting && !remove) {
      window.location.href =
        "/fm/collection-and-receivables/collection-posting?draft=" + result.id;
      return;
    }
    resetForm();
    if (remove) window.history.replaceState(null, "", window.location.pathname);
    toast.success(result.id + (remove ? " deleted." : " saved."));
    setDrafts(await api<Summary[]>("drafts"));
  }
  function autoSelect() {
    if (!customer) return;
    const ordered = [...sources.items]
      .filter((i) => !i.held)
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || a.id - b.id);
    const picked = new Map<string, Line>();
    const add = (item: Item, amount: number) => {
      if (amount <= 0) return;
      const k = key(item);
      const prev = picked.get(k);
      picked.set(k, { kind: item.kind, id: item.id, amount: (prev?.amount || 0) + amount });
    };
    let cashLeft = (form.payment.amount || 0) + (form.credits || []).reduce((s, x) => s + (x.amount || 0), 0);
    for (const item of ordered) {
      const pen = Math.min(item.penaltyOpen || 0, cashLeft);
      if (pen > 0) { add(item, pen); cashLeft -= pen; }
    }
    let left = cashLeft + (form.withholding?.amount || 0);
    for (const item of ordered) {
      const amount = Math.min(item.available, left);
      if (amount > 0) { add(item, amount); left -= amount; }
    }
    const lines = [...picked.values()];
    setForm({ ...form, items: lines });
    if (!lines.length) toast.error("Enter the payment received first, then auto-select.");
  }
  function clearSelection() {
    setForm({ ...form, items: [] });
  }
  async function fetchRemote() {
    setRemoteMsg("");
    if (remoteQ.trim().length < 2) {
      setRemoteMsg("Enter at least 2 characters to search remotes.");
      setRemoteResults([]);
      return;
    }
    try {
      const rows = await api<Item[]>("credits/search?q=" + encodeURIComponent(remoteQ.trim()));
      setRemoteResults(rows);
      if (!rows.length) setRemoteMsg("No remote credits found.");
    } catch (e) {
      setRemoteMsg(e instanceof Error ? e.message : "Remote search failed.");
      setRemoteResults([]);
    }
  }
  function applyRemote(item: Item) {
    if (!customer) return;
    if (item.customerCode && item.customerCode !== customer.code) return;
    const kind = item.kind;
    const line: Line = { kind, id: item.id, amount: item.available };
    if (kind === "invoice" || kind === "debit") {
      setForm({ ...form, items: form.items.some((x) => key(x) === key(line)) ? form.items : [...form.items, line] });
    } else {
      setForm({ ...form, credits: form.credits.some((x) => key(x) === key(line)) ? form.credits : [...form.credits, line] });
    }
    setRemoteMsg(`Applied ${item.label} (${item.customerCode}).`);
  }
  const defaultDisposition =
    customer?.excessPolicy === "customer_credit" ||
    customer?.excessPolicy === "refund_request" ||
    customer?.excessPolicy === "other_income"
      ? customer.excessPolicy
      : null;
  const dueLabel = totals.shortage ? "Shortage accepted" : "Overpayment";
  const dueValue = totals.shortage ? totals.shortage : totals.excess;
  const balancePill = !customer
    ? ["", "Select a customer"]
    : totals.diff === 0 && (totals.items || totals.excess)
      ? ["ok", "Balanced"]
      : totals.diff > 0
        ? ["warn", `Over by ${money(totals.diff)}`]
        : totals.diff < 0
          ? ["bad", `Short by ${money(-totals.diff)}`]
          : ["", "Nothing selected"];

  return (
    <main className="w-full space-y-5 p-5 text-sm">
      <p className="text-sm text-muted-foreground">
        {collector} · {date} · Drafts only
      </p>

      <div className="grid min-w-0 gap-5 lg:grid-cols-[2fr_1fr] [&>*]:min-w-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void perform(() => save());
          }}
        >
          <fieldset
            disabled={busy}
            className="min-w-0 space-y-4 rounded-xl border bg-card p-5"
          >
            <h2 className="text-lg font-semibold">
              {form.id || "New customer draft"}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                Customer
                <SearchableSelect
                  placeholder="Select a customer"
                  value={String(form.customerId || "")}
                  options={customers.map((c) => ({
                    value: String(c.id),
                    label: c.code + " · " + c.name + " (#" + c.id + ")",
                  }))}
                  onValueChange={(value) =>
                    void perform(() => open({ ...blank, customerId: Number(value) }))
                  }
                />
              </div>
              <div>
                <span className="text-muted-foreground">Collected by</span>
                <p className="mt-2">{collector}</p>
                <p className="text-muted-foreground">Collection date {date} · Receipt no. assigned on posting</p>
              </div>
            </div>
            {customer && (
              <>
                <p>
                  TIN {customer.tin || "unavailable"} ·{" "}
                  {customer.fullPayment
                    ? "Full payment required"
                    : "Partial payment allowed"}{" "}
                  · {customer.creditHold ? "Credit hold" : "No credit hold"} ·
                  ATC {customer.atc || "unassigned"} · Excess policy {customer.excessPolicy || "review"}
                </p>
                {customer.creditHold && (
                  <p role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-red-800">
                    Credit hold: checks are not accepted from this customer.
                  </p>
                )}
                {customer.fullPayment && (
                  <p role="status" className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">
                    Full payment only: each selected item must be paid in full.
                  </p>
                )}

                <section className="space-y-3">
                  <h3 className="font-semibold">Payment details</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      Payment mode
                      <SearchableSelect
                        placeholder="Choose later"
                        value={String(form.payment.methodId || "")}
                        options={[
                          { value: "0", label: "Choose later" },
                          ...methods.map((m) => ({
                            value: String(m.method_id),
                            label: m.method_name,
                          })),
                        ]}
                        onValueChange={(value) =>
                          setForm({
                            ...form,
                            payment: {
                              ...form.payment,
                              methodId: Number(value) || null,
                              bank: Number(value) && (methods.find((m) => m.method_id === Number(value))?.method_name || "").toLowerCase().includes("check") ? form.payment.bank : form.payment.bank,
                              checkDate: (methods.find((m) => m.method_id === Number(value))?.method_name || "").toLowerCase().includes("check") ? form.payment.checkDate || date : form.payment.checkDate,
                            },
                          })
                        }
                      />
                    </div>
                    <label>
                      {isCheck ? "Check no." : isCash ? "Reference / OR no. (optional)" : "Reference no."}
                      <input
                        className={field}
                        value={form.payment.reference || ""}
                        onChange={(e) => setForm({ ...form, payment: { ...form.payment, reference: e.target.value } })}
                      />
                    </label>
                    {isCheck && (
                      <>
                        <label>
                          Drawee bank
                          <input
                            className={field}
                            value={form.payment.bank || ""}
                            onChange={(e) => setForm({ ...form, payment: { ...form.payment, bank: e.target.value } })}
                          />
                        </label>
                        <label>
                          Check date {isPostdated ? "(Post-dated check)" : "(Dated check)"}
                          <input
                            className={field}
                            type="date"
                            value={form.payment.checkDate || date}
                            onChange={(e) => setForm({ ...form, payment: { ...form.payment, checkDate: e.target.value || null } })}
                          />
                        </label>
                      </>
                    )}
                    <label>
                      Payment received (PHP)
                      <input
                        className={field}
                        type="number"
                        step="0.01"
                        min="0"
                        value={form.payment.amount / 100}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            payment: {
                              ...form.payment,
                              amount: Math.round(Number(e.target.value) * 100) || 0,
                            },
                          })
                        }
                      />
                    </label>
                  </div>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={cwtOn} onChange={(e) => setCwtOn(e.target.checked)} />
                    Customer withheld CWT (BIR Form 2307)
                  </label>
                  {cwtOn && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label>
                        CWT withheld (PHP){customer.atc ? ` (${customer.atc})` : ""}
                        <input
                          className={field}
                          type="number"
                          step="0.01"
                          min="0"
                          value={form.withholding.amount / 100}
                          onChange={(e) =>
                            setForm({ ...form, withholding: { ...form.withholding, amount: Math.round(Number(e.target.value) * 100) || 0 } })
                          }
                        />
                        {suggestedCwt !== null && suggestedCwt >= 0 && (
                          <span className="block text-xs text-muted-foreground">
                            Suggested CWT on selected items: {money(suggestedCwt)}
                          </span>
                        )}
                      </label>
                      <label>
                        BIR 2307 reference
                        <input
                          className={field}
                          value={form.withholding.certificate || ""}
                          onChange={(e) => setForm({ ...form, withholding: { ...form.withholding, certificate: e.target.value } })}
                        />
                      </label>
                    </div>
                  )}
                </section>

                {/* Invoices / debit memos */}
                <section className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">Invoices to pay</h3>
                    <span className="text-xs text-muted-foreground">Amounts include VAT</span>
                    <span className="flex-1" />
                    <Button type="button" variant="outline" onClick={autoSelect}>
                      Auto-select oldest first
                    </Button>
                    <Button type="button" variant="ghost" onClick={clearSelection}>
                      Clear selection
                    </Button>
                  </div>
                  {heldDrafts.length > 0 && (
                    <div className="rounded border bg-muted/20 p-3 text-xs">
                      {sources.items.filter((x) => x.held).length} invoice(s) are held by another draft:{" "}
                      {heldDrafts.map((id, i) => (
                        <span key={id}>
                          {i > 0 ? ", " : ""}
                          <Link
                            className="font-mono underline"
                            href={`/fm/collection-and-receivables/collection-posting?draft=${id}`}
                          >
                            {id}
                          </Link>
                        </span>
                      ))}{" "}
                      — post or delete that draft to collect them here.
                    </div>
                  )}
                  {!sources.items.some((x) => x.kind === "invoice" && !x.held) && (
                    <p className="text-muted-foreground">No open invoices for this customer.</p>
                  )}
                  {sources.items.some((x) => x.kind === "invoice" && !x.held) && (
                    <div className="min-w-0 overflow-x-auto">
                      <table className="w-full text-left tabular-nums">
                        <thead className="sticky top-0 z-10 bg-card">
                          <tr className="border-b text-muted-foreground">
                            <th className="py-2 pr-2" />
                            <th className="py-2 pr-3">Document</th>
                            <th className="py-2 pr-3">Type</th>
                            <th className="py-2 pr-3">Due</th>
                            <th className="py-2 pr-3 text-right">Days late</th>
                            <th className="py-2 pr-3 text-right">Open balance</th>
                            <th className="py-2 pr-3 text-right">VAT included</th>
                            <th className="py-2 text-right">Amount to pay</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sources.items
                            .filter((x) => x.kind === "invoice" && !x.held)
                            .map((item) => {
                              const selected = form.items.find((x) => key(x) === key(item));
                              const others = form.items.filter((x) => key(x) !== key(item));
                              const change = (amount: number | null) =>
                                setForm({
                                  ...form,
                                  items: amount === null ? others : [...others, { kind: item.kind, id: item.id, amount }],
                                });
                              const held = Boolean(item.held);
                              const due = item.dueDate || (item.date ? String(item.date).slice(0, 10) : null);
                              const daysLate = due
                                ? Math.floor((Date.parse(date) - Date.parse(due)) / 86400000)
                                : 0;
                              const vatDenom = (item.gross || 0) - (item.discount || 0);
                              const vatShown =
                                vatDenom > 0
                                  ? Math.round(((item.vatIncluded || 0) * item.available) / vatDenom)
                                  : item.vatIncluded || 0;
                              return (
                                <tr
                                  key={key(item)}
                                  className={"border-b align-top " + (selected ? "bg-emerald-50" : "") + (held ? " opacity-60" : "")}
                                >
                                  <td className="py-2 pr-2">
                                    <input
                                      type="checkbox"
                                      disabled={held}
                                      checked={!!selected}
                                      onChange={(e) =>
                                        change(e.target.checked ? item.available + (item.penaltyOpen || 0) : null)
                                      }
                                    />
                                  </td>
                                  <td className="py-2 pr-3">
                                    <span className="font-mono">{item.label}</span>
                                    {held ? (
                                      <span className="block text-xs text-muted-foreground">Held by another draft</span>
                                    ) : null}
                                    {item.lastCollection && (
                                      <span className="block text-xs text-amber-700">
                                        Remaining balance after{" "}
                                        <span className="font-mono">{item.lastCollection.crNo}</span>
                                        {item.lastCollection.shortageReason
                                          ? ` — shortage: ${item.lastCollection.shortageReason}`
                                          : " — partial payment"}
                                      </span>
                                    )}
                                    {selected && Boolean(item.penaltyOpen) && (
                                      <span className="block text-xs text-muted-foreground">
                                        penalty {money(Math.min(item.penaltyOpen || 0, selected.amount))} · principal{" "}
                                        {money(Math.max(0, selected.amount - Math.min(item.penaltyOpen || 0, selected.amount)))}
                                      </span>
                                    )}
                                    {selected && (
                                      <span className="block text-xs text-muted-foreground">
                                        remaining {money(Math.max(0, item.available + (item.penaltyOpen || 0) - selected.amount))}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 pr-3">
                                    <span className="rounded bg-muted px-2 py-0.5">Invoice</span>
                                  </td>
                                  <td className="py-2 pr-3">{due || "—"}</td>
                                  <td className="py-2 pr-3 text-right">
                                    {daysLate > 0 ? <span className="text-red-700">{daysLate}</span> : "—"}
                                  </td>
                                  <td className="py-2 pr-3 text-right">
                                    <strong>{money(item.available + (item.penaltyOpen || 0))}</strong>
                                    {Boolean(item.penaltyOpen) && (
                                      <span className="block text-xs text-muted-foreground">
                                        incl. penalty {money(item.penaltyOpen || 0)}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 pr-3 text-right">{vatShown ? money(vatShown) : "—"}</td>
                                  <td className="py-2 text-right">
                                    {selected ? (
                                      <input
                                        aria-label={"Apply " + item.label}
                                        className="w-32 rounded border p-2 text-right"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        max={(item.available + (item.penaltyOpen || 0)) / 100}
                                        value={selected.amount / 100}
                                        readOnly={customer.fullPayment}
                                        disabled={customer.fullPayment}
                                        onChange={(e) => change(Math.round(Number(e.target.value) * 100))}
                                      />
                                    ) : (
                                      <span className="text-muted-foreground">—</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {form.items
                    .filter((line) => !sources.items.some((s) => key(s) === key(line)))
                    .map((line) => (
                      <Button
                        type="button"
                        variant="outline"
                        key={key(line)}
                        onClick={() =>
                          setForm({ ...form, items: form.items.filter((x) => x !== line) })
                        }
                      >
                        Remove unavailable {line.kind} #{line.id}
                      </Button>
                    ))}
                </section>

                {/* Credits */}
                <section className="space-y-2">
                  <h3 className="font-semibold">Memos & customer credits</h3>
                  <p className="text-xs text-muted-foreground">
                    Debit memos add to what is paid · credit memos and credits reduce it. Pending memos are not spendable.
                  </p>
                  {pendingMemos.length > 0 && (
                    <div className="rounded border bg-muted/20 p-3 text-xs">
                      {pendingMemos.length} memo(s) for this customer are still pending approval:{" "}
                      {pendingMemos.map((m) => m.label).join(", ")}. Once approved, they appear under memos
                      &amp; customer credits.
                    </div>
                  )}
                  {!sources.items.some((x) => x.kind === "debit" && !x.held) && !sources.credits.length && (
                    <p className="text-muted-foreground">No eligible credits</p>
                  )}
                  {(sources.items.some((x) => x.kind === "debit" && !x.held) || sources.credits.length > 0) && (
                    <div className="min-w-0 overflow-x-auto">
                      <table className="w-full text-left tabular-nums">
                        <thead className="sticky top-0 z-10 bg-card">
                          <tr className="border-b text-muted-foreground">
                            <th className="py-2 pr-2" />
                            <th className="py-2 pr-3">Memo / source</th>
                            <th className="py-2 pr-3">Type</th>
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 pr-3 text-right">Open / available</th>
                            <th className="py-2 pr-3 text-right">Effect</th>
                            <th className="py-2 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sources.items
                            .filter((x) => x.kind === "debit" && !x.held)
                            .map((item) => {
                              const selected = form.items.find((x) => key(x) === key(item));
                              const others = form.items.filter((x) => key(x) !== key(item));
                              const change = (amount: number | null) =>
                                setForm({
                                  ...form,
                                  items: amount === null ? others : [...others, { kind: item.kind, id: item.id, amount }],
                                });
                              const held = Boolean(item.held);
                              return (
                                <tr
                                  key={key(item)}
                                  className={"border-b align-top " + (selected ? "bg-amber-50" : "") + (held ? " opacity-60" : "")}
                                >
                                  <td className="py-2 pr-2">
                                    <input
                                      type="checkbox"
                                      disabled={held}
                                      checked={!!selected}
                                      onChange={(e) => change(e.target.checked ? item.available : null)}
                                    />
                                  </td>
                                  <td className="py-2 pr-3">
                                    <span className="font-mono">{item.label}</span>
                                    {held ? (
                                      <span className="block text-xs text-muted-foreground">Held by another draft</span>
                                    ) : null}
                                    {selected && (
                                      <span className="block text-xs text-muted-foreground">
                                        remaining {money(Math.max(0, item.available - selected.amount))}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 pr-3">
                                    <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-800">Debit memo</span>
                                  </td>
                                  <td className="py-2 pr-3">{item.date || "—"}</td>
                                  <td className="py-2 pr-3 text-right">{money(item.available)}</td>
                                  <td className="py-2 pr-3 text-right font-semibold text-amber-700">+ adds</td>
                                  <td className="py-2 text-right">
                                    {selected ? (
                                      <input
                                        aria-label={"Apply " + item.label}
                                        className="w-32 rounded border p-2 text-right"
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        max={item.available / 100}
                                        value={selected.amount / 100}
                                        onChange={(e) => change(Math.round(Number(e.target.value) * 100))}
                                      />
                                    ) : (
                                      <span className="text-muted-foreground">—</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          {sources.credits.map((item) => {
                            const selected = form.credits.find((x) => key(x) === key(item));
                            const others = form.credits.filter((x) => key(x) !== key(item));
                            const change = (amount: number | null) =>
                              setForm({
                                ...form,
                                credits: amount === null ? others : [...others, { kind: item.kind, id: item.id, amount }],
                              });
                            return (
                              <tr
                                key={key(item)}
                                className={"border-b align-top " + (selected ? "bg-emerald-50" : "")}
                              >
                                <td className="py-2 pr-2">
                                  <input
                                    type="checkbox"
                                    checked={!!selected}
                                    onChange={(e) => change(e.target.checked ? item.available : null)}
                                  />
                                </td>
                                <td className="py-2 pr-3">
                                  <span className="font-mono">{item.label}</span>
                                  {selected && (
                                    <span className="block text-xs text-muted-foreground">
                                      remaining {money(Math.max(0, item.available - selected.amount))}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 pr-3">
                                  <span className="rounded bg-sky-100 px-2 py-0.5 text-sky-800">
                                    {item.kind === "memo" ? "Credit memo" : "Customer credit"}
                                  </span>
                                </td>
                                <td className="py-2 pr-3">{item.date || "—"}</td>
                                <td className="py-2 pr-3 text-right">{money(item.available)}</td>
                                <td className="py-2 pr-3 text-right font-semibold text-emerald-700">- reduces</td>
                                <td className="py-2 text-right">
                                  {selected ? (
                                    <input
                                      aria-label={"Apply credit " + item.label}
                                      className="w-32 rounded border p-2 text-right"
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      max={item.available / 100}
                                      value={selected.amount / 100}
                                      onChange={(e) => change(Math.round(Number(e.target.value) * 100))}
                                    />
                                  ) : (
                                    <span className="text-muted-foreground">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="space-y-2 rounded border p-3">
                    <p className="font-medium">Fetch Remote credit</p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        aria-label="Remote credit search"
                        className="min-w-48 flex-1 rounded border p-2"
                        placeholder="Search memo / return no."
                        value={remoteQ}
                        onChange={(e) => setRemoteQ(e.target.value)}
                      />
                      <Button type="button" variant="outline" onClick={() => void fetchRemote()}>
                        Fetch Remote
                      </Button>
                    </div>
                    {remoteMsg && <p className="text-muted-foreground">{remoteMsg}</p>}
                    {remoteResults.map((item) => {
                      const matches = item.customerCode === customer.code;
                      return (
                        <div key={"remote:" + item.kind + ":" + item.id + ":" + (item.customerCode || "")} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                          <span>
                            {item.label} · {money(item.available)} · {item.customerCode} ({item.kind})
                          </span>
                          {matches ? (
                            <Button type="button" variant="outline" onClick={() => applyRemote(item)}>
                              Apply
                            </Button>
                          ) : (
                            <span className="text-red-700">
                              Belongs to {item.customerCode} (current {customer.code}) — cannot apply
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Payment difference */}
                <section className="space-y-3 rounded border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">Payment difference</h3>
                    {totals.raw === 0 ? (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-900">None — payment matches selected items</span>
                    ) : totals.raw > 0 ? (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-900">Overpayment {money(totals.raw)}</span>
                    ) : (
                      <span className="rounded bg-red-100 px-2 py-0.5 text-red-900">Shortage {money(-totals.raw)}</span>
                    )}
                    <span className="flex-1" />
                    <span className="text-muted-foreground">
                      Payment received {money(totals.paid)} vs selected {money(totals.items - totals.credits)}
                    </span>
                  </div>
                  {totals.raw !== 0 && (
                    <>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={adjOn}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setAdjOn(on);
                            if (on && totals.raw > 0 && !form.excess?.disposition) {
                              setForm({ ...form, excess: { amount: totals.raw, disposition: defaultDisposition } });
                            }
                          }}
                        />
                        {totals.raw > 0 ? `Record the ${money(totals.raw)} overpayment` : `Accept the ${money(-totals.raw)} short payment`}
                      </label>
                      {adjOn && totals.raw > 0 && (
                        <div className="grid gap-2 sm:grid-cols-3">
                          {(
                            [
                              ["customer_credit", "Keep as customer credit", "Offsets future invoices"],
                              ["refund_request", "Refund to customer", "Refund request to approvals"],
                              ["other_income", "Other income", "Per policy / small excess"],
                            ] as const
                          ).map(([value, label, hint]) => (
                            <label key={value} className="flex gap-2 rounded border p-2">
                              <input
                                type="radio"
                                name="excess-disposition"
                                checked={form.excess?.disposition === value}
                                onChange={() => setForm({ ...form, excess: { amount: totals.raw, disposition: value } })}
                              />
                              <span>
                                <strong>{label}</strong>
                                {defaultDisposition === value && <span className="ml-1 rounded bg-emerald-100 px-1 text-xs">policy</span>}
                                <span className="block text-xs text-muted-foreground">{hint}</span>
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                      {adjOn && totals.raw < 0 && (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label>
                            Reason for shortage
                            <select
                              className={field}
                              value={form.shortage?.reason || ""}
                              onChange={(e) => setForm({ ...form, shortage: { amount: -totals.raw, reason: e.target.value || null, remarks: form.shortage?.remarks || "", treatment: form.shortage?.treatment || "open" } })}
                            >
                              <option value="">— Select —</option>
                              {SHORT_REASONS.map((r) => (
                                <option key={r} value={r}>{r}</option>
                              ))}
                            </select>
                          </label>
                          <label>
                            Shortage remarks
                            <input
                              className={field}
                              value={form.shortage?.remarks || ""}
                              placeholder={form.shortage?.reason === "Other" ? "Required — explain the shortage" : "Optional details"}
                              onChange={(e) => setForm({ ...form, shortage: { amount: -totals.raw, reason: form.shortage?.reason || null, remarks: e.target.value, treatment: form.shortage?.treatment || "open" } })}
                            />
                          </label>
                          <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
                            {(
                              [
                                ["open", "Keep it open on the invoice", "The last selected item stays partly open."],
                                ["absorb", "Absorb as bank charges / rounding", "Closes the invoices and books the difference."],
                              ] as const
                            ).map(([value, label, hint]) => (
                              <label key={value} className="flex gap-2 rounded border p-2">
                                <input
                                  type="radio"
                                  name="shortage-treatment"
                                  checked={(form.shortage?.treatment || "open") === value}
                                  onChange={() => setForm({ ...form, shortage: { amount: -totals.raw, reason: form.shortage?.reason || null, remarks: form.shortage?.remarks || "", treatment: value } })}
                                />
                                <span>
                                  <strong>{label}</strong>
                                  <span className="block text-xs text-muted-foreground">{hint}</span>
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </section>

                <label className="block">
                  Remarks
                  <textarea
                    className={field}
                    value={form.remarks}
                    maxLength={1000}
                    onChange={(e) =>
                      setForm({ ...form, remarks: e.target.value })
                    }
                  />
                </label>

                {/* Totals bar */}
                <div className="sticky bottom-4 z-10 rounded border bg-card p-3 shadow-sm">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>Remaining by source — Invoices <strong>{money(sourceSummary.invoices)}</strong></span>
                    <span>Debit memos <strong>{money(sourceSummary.debits)}</strong></span>
                    <span>Credits <strong>{money(sourceSummary.credits)}</strong></span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>Invoices <strong>{money(totals.items)}</strong></span>
                    <span aria-hidden>+</span>
                    <span>Less credits <strong>{money(totals.credits)}</strong></span>
                    <span aria-hidden>{totals.shortage ? "−" : "+"}</span>
                    <span>{dueLabel} <strong>{money(dueValue)}</strong></span>
                    <span aria-hidden>=</span>
                    <span>Amount due <strong>{money(totals.due)}</strong></span>
                    <span aria-hidden>|</span>
                    <span>Payment received <strong>{money(totals.paid)}</strong></span>
                    <span className={balancePill[0] === "ok" ? "rounded bg-emerald-100 px-2 py-0.5" : balancePill[0] === "warn" ? "rounded bg-amber-100 px-2 py-0.5" : balancePill[0] === "bad" ? "rounded bg-red-100 px-2 py-0.5" : ""}>
                      {balancePill[1]}
                    </span>
                  </div>
                  {problems.length > 0 && (
                    <p className="mt-2 text-muted-foreground">
                      ⚠ {problems[0]}{problems.length > 1 ? ` (+${problems.length - 1} more)` : ""} — you can still save it as a draft.
                    </p>
                  )}
                  {problems.length === 0 && customer && totals.diff === 0 && (totals.items || totals.excess) && (
                    <p className="mt-2 text-muted-foreground">✓ Ready — after saving, post it from Collection Posting.</p>
                  )}
                </div>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={!customer} type="submit">
                Save draft
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!customer}
                onClick={() => void perform(() => save(false, true))}
              >
                Save draft &amp; go to posting
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={resetForm}
              >
                Clear
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void perform(() => open(blank))}
              >
                New draft
              </Button>
              {form.id && (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => setDeleteOpen(true)}
                >
                  Delete draft
                </Button>
              )}
            </div>
          </fieldset>
        </form>
        <aside className="rounded-xl border p-5">
          <h2 className="mb-3 text-lg font-semibold">Saved drafts</h2>
          {!busy && !drafts.length && <p>No drafts yet</p>}
          {drafts.map((d) => (
            <button
              key={d.id}
              disabled={busy}
              className="block w-full break-words border-t py-3 text-left hover:bg-muted"
              onClick={() =>
                void perform(async () =>
                  open(await api<Draft>("drafts/" + d.id))
                )
              }
            >
              <strong>{d.id}</strong>
              <br />
              {d.customer_name}
              <br />
              {d.remarks}
            </button>
          ))}
        </aside>
      </div>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete draft {form.id}?</DialogTitle>
            <DialogDescription>
              This releases its invoices and cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setDeleteOpen(false);
                void perform(() => save(true));
              }}
            >
              Delete draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
