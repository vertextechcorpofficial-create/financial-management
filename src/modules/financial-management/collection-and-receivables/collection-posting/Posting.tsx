"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";

type QueueDraft = {
  id: string;
  revision: number;
  customerId: number;
  customerName: string;
  customerCode: string;
  pouchId: string | null;
  mode: string | null;
  checkType: string;
  amounts: {
    payment: number;
    withholding: number;
    credits: number;
    items: number;
    excess: number;
    shortage: number;
  };
  problems: string[];
  ready: boolean;
  remarks: string;
};

type PostResult = {
  crNo: string | null;
  draftId: string;
  status: string;
  jeNo: string | null;
  absorbJeNo: string | null;
  duplicate?: boolean;
};

const money = (n: number) =>
  (n / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
const field = "block w-full rounded-md border bg-background p-2 mt-1";

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(
    "/api/fm/collection-and-receivables/collection-posting/" + path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    },
  );
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Unable to load Collection Posting.");
  return result.data;
}

export default function Posting({
  collector,
  date,
}: {
  collector: string;
  date: string;
}) {
  const [queue, setQueue] = useState<QueueDraft[]>([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [posted, setPosted] = useState<PostResult | null>(null);
  const [q, setQ] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [modeFilter, setModeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [highlight, setHighlight] = useState<string | null>(null);

  async function load() {
    setQueue(await api<QueueDraft[]>("queue"));
  }

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("draft");
    if (param && /^CRD-\d{4}-\d{5}$/.test(param)) setHighlight(param);
    load()
      .catch((e) => setMessage(e instanceof Error ? e.message : "Unable to load the queue."))
      .finally(() => setBusy(false));
  }, []);

  const customers = useMemo(
    () =>
      [...new Map(queue.map((d) => [d.customerId, `${d.customerCode} · ${d.customerName}`])).entries()],
    [queue],
  );
  const modes = useMemo(
    () => [...new Set(queue.map((d) => d.mode).filter((m): m is string => Boolean(m)))],
    [queue],
  );
  const filtered = queue.filter((d) => {
    if (statusFilter === "ready" && !d.ready) return false;
    if (statusFilter === "problem" && d.ready) return false;
    if (customerFilter && String(d.customerId) !== customerFilter) return false;
    if (modeFilter && d.mode !== modeFilter) return false;
    if (q && !`${d.id} ${d.customerName} ${d.customerCode} ${d.remarks}`.toLowerCase().includes(q.toLowerCase()))
      return false;
    return true;
  });
  const filtersActive = Boolean(q || customerFilter || modeFilter || statusFilter !== "all");

  async function post(draft: QueueDraft) {
    if (
      !window.confirm(
        `Post ${draft.id} for ${draft.customerName}? This issues one receipt and cannot be edited afterwards.`,
      )
    )
      return;
    setBusy(true);
    setMessage("");
    try {
      const result = await api<PostResult>("post", "POST", {
        draftId: draft.id,
        revision: draft.revision,
      });
      setPosted(result);
      setMessage(
        `${result.crNo} posted${result.jeNo ? ` · JE ${result.jeNo}` : ""}${result.absorbJeNo ? ` · absorption JE ${result.absorbJeNo}` : ""}${result.duplicate ? " (already posted — no duplicate issued)" : ""}`,
      );
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Posting failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-5 text-sm">
      <header>
        <h1 className="text-2xl font-semibold">Collection Posting</h1>
        <p className="text-muted-foreground">
          {collector} · {date} · Posting by pouch: each ready draft posts independently
        </p>
      </header>
      <p role="status" className="font-medium">
        {message}
      </p>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="block">
            Search
            <input
              className={field}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Draft, customer or remarks"
            />
          </label>
          <label className="block">
            Customer
            <select className={field} value={customerFilter} onChange={(e) => setCustomerFilter(e.target.value)}>
              <option value="">All customers</option>
              {customers.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Payment mode
            <select className={field} value={modeFilter} onChange={(e) => setModeFilter(e.target.value)}>
              <option value="">All modes</option>
              {modes.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Balance status
            <select className={field} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="ready">Ready</option>
              <option value="problem">Problematic</option>
            </select>
          </label>
        </div>
        {filtersActive && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setQ("");
              setCustomerFilter("");
              setModeFilter("");
              setStatusFilter("all");
            }}
          >
            Clear filters
          </Button>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Drafts in this pouch</h2>
        {busy && !queue.length && <p className="text-muted-foreground">Loading…</p>}
        {!busy && !filtered.length && <p className="text-muted-foreground">No drafts match.</p>}
        {filtered.map((d) => (
          <article
            key={d.id}
            className={
              "space-y-2 border-t py-3 " +
              (highlight === d.id ? "rounded bg-amber-50 p-2" : "")
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <strong>{d.id}</strong>
              <span>
                {d.customerCode} · {d.customerName}
              </span>
              <span className="text-muted-foreground">
                {d.mode || "No mode"}
                {d.checkType === "postdated" ? " · Post-dated check" : ""}
              </span>
              <span
                className={
                  d.ready
                    ? "rounded bg-emerald-100 px-2 py-0.5"
                    : "rounded bg-red-100 px-2 py-0.5"
                }
              >
                {d.ready ? "Ready" : "Problematic"}
              </span>
              <span className="flex-1" />
              <a
                className="rounded-md border px-3 py-1.5"
                href={`/fm/collection-and-receivables/collection-entries?draft=${d.id}`}
              >
                Edit
              </a>
              <Button type="button" disabled={!d.ready || busy} onClick={() => void post(d)}>
                Post draft
              </Button>
            </div>
            <p className="text-muted-foreground">
              Received {money(d.amounts.payment)} · CWT {money(d.amounts.withholding)} · Credits{" "}
              {money(d.amounts.credits)} = Items {money(d.amounts.items)}
              {d.amounts.excess ? ` + excess ${money(d.amounts.excess)}` : ""}
              {d.amounts.shortage ? ` − shortage ${money(d.amounts.shortage)}` : ""}
            </p>
            {d.problems.length > 0 && (
              <ul className="list-disc pl-5 text-red-700">
                {d.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </article>
        ))}
        {posted && (
          <p role="status">
            Last receipt: <strong>{posted.crNo}</strong> · Draft {posted.draftId} · JE {posted.jeNo || "—"}
            {posted.absorbJeNo ? ` · Absorption JE ${posted.absorbJeNo}` : ""}
          </p>
        )}
      </section>
    </main>
  );
}
