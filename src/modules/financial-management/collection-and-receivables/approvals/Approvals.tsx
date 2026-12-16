"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";

type Approval = {
  id: string;
  kind: string;
  crNo: string | null;
  customerId: number | null;
  customerName: string | null;
  customerCode: string | null;
  amountCents: number;
  reason: string;
  status: string;
  requestedBy: number;
  requestedByName: string;
  requestedAt: string | null;
  decidedBy: number | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionReason: string;
  jeNo: string | null;
};

const money = (n: number) =>
  (n / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
const field = "block w-full rounded-md border bg-background p-2 mt-1";
const KIND_LABEL: Record<string, string> = {
  void: "Receipt void",
  dishonor: "Dishonor",
  refund: "Refund",
  income: "Credit → other income",
};

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch("/api/fm/collection-and-receivables/approvals/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Unable to load Approvals.");
  return result.data;
}

export default function Approvals({
  collector,
  date,
}: {
  collector: string;
  date: string;
}) {
  const [queue, setQueue] = useState<Approval[]>([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [q, setQ] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [payouts, setPayouts] = useState<Record<string, { method: string; ref: string }>>({});

  async function load() {
    setQueue(await api<Approval[]>("queue"));
  }

  useEffect(() => {
    load()
      .catch((e) => setMessage(e instanceof Error ? e.message : "Unable to load approvals."))
      .finally(() => setBusy(false));
  }, []);

  const customers = useMemo(
    () =>
      [...new Map(queue.map((d) => [d.customerId, `${d.customerCode || ""} · ${d.customerName || ""}`])).entries()],
    [queue],
  );
  const kinds = useMemo(() => [...new Set(queue.map((d) => d.kind))], [queue]);
  const filtered = queue.filter((d) => {
    if (kindFilter && d.kind !== kindFilter) return false;
    if (customerFilter && String(d.customerId) !== customerFilter) return false;
    if (
      q &&
      !`${d.crNo || ""} ${d.customerName || ""} ${d.reason} ${d.requestedByName}`.toLowerCase().includes(q.toLowerCase())
    )
      return false;
    return true;
  });
  const pending = filtered.filter((d) => d.status === "Pending");
  const decided = filtered.filter((d) => d.status !== "Pending");
  const filtersActive = Boolean(q || kindFilter || customerFilter);

  async function decide(item: Approval, decision: "approve" | "decline") {
    const label = decision === "approve" ? "Approve" : "Decline";
    if (!window.confirm(`${label} ${KIND_LABEL[item.kind] || item.kind} for ${item.crNo || "—"}?`))
      return;
    setBusy(true);
    setMessage("");
    try {
      const payout = payouts[item.id];
      const result = await api<Approval & { absorbJeNo?: string | null }>("decide", "POST", {
        approvalId: item.id,
        decision,
        ...(item.kind === "refund" && decision === "approve"
          ? { payoutMethod: payout?.method || "", payoutReference: payout?.ref || "" }
          : {}),
      });
      setMessage(
        `${item.crNo || "Request"} ${result.status.toLowerCase()}${result.jeNo ? ` · reversal JE ${result.jeNo}` : ""}`,
      );
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Decision failed.");
    } finally {
      setBusy(false);
    }
  }

  function row(item: Approval) {
    return (
      <article key={item.id} className="space-y-1 border-t py-3">
        <div className="flex flex-wrap items-center gap-2">
          <strong>{item.crNo || "—"}</strong>
          <span className="rounded bg-muted px-2 py-0.5">{KIND_LABEL[item.kind] || item.kind}</span>
          <span>
            {item.customerCode} · {item.customerName}
          </span>
          <span className="flex-1" />
          <span>{money(item.amountCents)}</span>
          {item.status === "Pending" && (
            <>
              <Button type="button" disabled={busy} onClick={() => void decide(item, "approve")}>
                {item.kind === "void" ? "Approve void" : "Approve"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void decide(item, "decline")}
              >
                Decline
              </Button>
            </>
          )}
        </div>
        {item.kind === "refund" && item.status === "Pending" && (
          <div className="flex flex-wrap gap-2">
            <select
              aria-label={`Payout method for ${item.crNo || item.id}`}
              className="rounded border p-2"
              value={payouts[item.id]?.method || ""}
              onChange={(e) =>
                setPayouts((p) => ({ ...p, [item.id]: { method: e.target.value, ref: p[item.id]?.ref || "" } }))
              }
            >
              <option value="">Payout method…</option>
              <option>Bank transfer (InstaPay)</option>
              <option>Bank transfer (PESONet)</option>
              <option>Company check</option>
              <option>E-wallet</option>
            </select>
            <input
              aria-label={`Payout reference for ${item.crNo || item.id}`}
              className="w-56 rounded border p-2"
              placeholder="Reference / check no."
              value={payouts[item.id]?.ref || ""}
              onChange={(e) =>
                setPayouts((p) => ({ ...p, [item.id]: { method: p[item.id]?.method || "", ref: e.target.value } }))
              }
            />
          </div>
        )}
        <p className="text-muted-foreground">
          {item.reason}
          <span className="block text-xs">
            Requested by {item.requestedByName}
            {item.decidedByName ? ` · ${item.status} by ${item.decidedByName}` : ""}
            {item.jeNo ? ` · JE ${item.jeNo}` : ""}
            {item.decisionReason ? ` · ${item.decisionReason}` : ""}
          </span>
        </p>
      </article>
    );
  }

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-5 text-sm">
      <header>
        <h1 className="text-2xl font-semibold">Approvals</h1>
        <p className="text-muted-foreground">
          {collector} · {date} · Access to this module allows deciding the requests shown.
        </p>
      </header>
      <p role="status" className="font-medium">
        {message}
      </p>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            Search
            <input
              className={field}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="CR no., customer, reason"
            />
          </label>
          <label className="block">
            Type
            <select className={field} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
              <option value="">All types ({queue.length})</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k] || k}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Customer
            <select className={field} value={customerFilter} onChange={(e) => setCustomerFilter(e.target.value)}>
              <option value="">All customers</option>
              {customers.map(([id, label]) => (
                <option key={String(id)} value={String(id)}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {filtersActive && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setQ("");
              setKindFilter("");
              setCustomerFilter("");
            }}
          >
            Clear filters
          </Button>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Pending ({pending.length})</h2>
        {busy && !queue.length && <p className="text-muted-foreground">Loading…</p>}
        {!busy && !pending.length && <p className="text-muted-foreground">Nothing waiting for approval.</p>}
        {pending.map(row)}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Decided ({decided.length})</h2>
        {!decided.length && <p className="text-muted-foreground">No decided requests yet.</p>}
        {decided.map(row)}
      </section>
    </main>
  );
}
