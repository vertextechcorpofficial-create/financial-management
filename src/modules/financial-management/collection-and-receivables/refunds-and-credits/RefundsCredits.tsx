"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

type Source = {
  kind: string;
  sourceId: number;
  label: string;
  totalCents: number;
  appliedCents: number;
  availableCents: number;
  createdAt: string | null;
};
type CreditRow = {
  customerId: number;
  customerName: string;
  customerCode: string;
  policy: string | null;
  availableCents: number;
  openArCents: number;
  sources: Source[];
  movements: { at: string | null; kind: string; label: string; amountCents: number }[];
  lastMovementAt: string | null;
  ageDays: number;
  highlight: boolean;
};
type RequestRow = {
  id: string;
  kind: string;
  customerId: number;
  customerName: string | null;
  customerCode: string | null;
  amountCents: number;
  sourceKind: string;
  sourceLabel: string;
  crNo: string | null;
  reason: string;
  status: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  payoutMethod: string | null;
  payoutReference: string | null;
  reserveJeNo: string | null;
  releaseJeNo: string | null;
};

const money = (n: number) =>
  (n / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
const field = "block w-full rounded-md border bg-background p-2 mt-1";

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch("/api/fm/collection-and-receivables/refunds-and-credits/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Unable to load Refunds & Credits.");
  return result.data;
}

export default function RefundsCredits({
  collector,
  date,
}: {
  collector: string;
  date: string;
}) {
  const [tab, setTab] = useState<"credits" | "requests">("credits");
  const [credits, setCredits] = useState<CreditRow[]>([]);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [modal, setModal] = useState<CreditRow | null>(null);
  const [reqType, setReqType] = useState<"refund" | "income">("refund");
  const [reqSource, setReqSource] = useState("");
  const [reqAmount, setReqAmount] = useState("");
  const [reqReason, setReqReason] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [q, setQ] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  async function load() {
    const [c, r] = await Promise.all([api<CreditRow[]>("credits"), api<RequestRow[]>("requests")]);
    setCredits(c);
    setRequests(r);
  }

  useEffect(() => {
    load()
      .catch((e) => setMessage(e instanceof Error ? e.message : "Unable to load Refunds & Credits."))
      .finally(() => setBusy(false));
  }, []);

  const customers = useMemo(() => {
    const map = new Map<number, string>();
    for (const c of credits) map.set(c.customerId, `${c.customerCode} · ${c.customerName}`);
    for (const r of requests)
      if (!map.has(r.customerId)) map.set(r.customerId, `${r.customerCode || ""} · ${r.customerName || ""}`);
    return map;
  }, [credits, requests]);

  const filteredRequests = requests.filter((r) => {
    if (statusFilter && r.status !== statusFilter) return false;
    if (typeFilter && r.kind !== typeFilter) return false;
    if (customerFilter && String(r.customerId) !== customerFilter) return false;
    if (fromDate && String(r.requestedAt).slice(0, 10) < fromDate) return false;
    if (toDate && String(r.requestedAt).slice(0, 10) > toDate) return false;
    if (q && !`${r.crNo || ""} ${r.sourceLabel} ${r.reason} ${r.customerName || ""}`.toLowerCase().includes(q.toLowerCase()))
      return false;
    return true;
  });
  const reqFiltersActive = Boolean(statusFilter || typeFilter || customerFilter || q || fromDate || toDate);

  const modalSource = useMemo(
    () => modal?.sources.find((s) => `${s.kind}:${s.sourceId}` === reqSource) || null,
    [modal, reqSource],
  );
  const amountCents = Math.round(Number(reqAmount || 0) * 100);
  const modalValid =
    modal && modalSource && amountCents > 0 && amountCents <= modalSource.availableCents && reqReason.trim() !== "";

  async function submitRequest() {
    if (!modal || !modalSource || !modalValid) return;
    setBusy(true);
    setMessage("");
    try {
      await api("create-request", "POST", {
        customerId: modal.customerId,
        kind: reqType,
        sourceKind: modalSource.kind,
        sourceId: modalSource.sourceId,
        amountCents,
        reason: reqReason.trim(),
      });
      setMessage(
        reqType === "refund"
          ? "Refund requested — credit reserved and sent to Approvals."
          : "Income request sent to Approvals (no journal yet).",
      );
      setModal(null);
      setReqAmount("");
      setReqReason("");
      await load();
      setTab("requests");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-5 text-sm">
      <header>
        <h1 className="text-2xl font-semibold">Refunds &amp; Credits</h1>
        <p className="text-muted-foreground">
          {collector} · {date} · Refunds reserve credit immediately; income requests stay unposted until
          approved.
        </p>
      </header>
      <p role="status" className="font-medium">
        {message}
      </p>

      <div className="flex gap-2">
        <Button type="button" variant={tab === "credits" ? "default" : "outline"} onClick={() => setTab("credits")}>
          Credits
        </Button>
        <Button type="button" variant={tab === "requests" ? "default" : "outline"} onClick={() => setTab("requests")}>
          Requests ({requests.filter((r) => r.status === "Pending").length} pending)
        </Button>
      </div>

      {tab === "credits" ? (
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="font-semibold">Customer credits</h2>
          {busy && !credits.length && <p className="text-muted-foreground">Loading…</p>}
          {!busy && !credits.length && <p className="text-muted-foreground">No credits.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Policy</th>
                  <th className="py-2 pr-3 text-right">Available credit</th>
                  <th className="py-2 pr-3 text-right">Open AR</th>
                  <th className="py-2 pr-3">Last movement</th>
                  <th className="py-2 pr-3">Age</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {credits.map((c) => (
                  <Fragment key={c.customerId}>
                    <tr className="border-b align-top">
                      <td className="py-2 pr-3">
                        <strong>
                          {c.customerCode} · {c.customerName}
                        </strong>
                        <span className="block text-xs text-muted-foreground">
                          {c.sources.map((s) => `${s.label}: ${money(s.availableCents)}`).join(" · ") || "No sources"}
                        </span>
                      </td>
                      <td className="py-2 pr-3">{c.policy || "—"}</td>
                      <td className="py-2 pr-3 text-right font-semibold">{money(c.availableCents)}</td>
                      <td className="py-2 pr-3 text-right">{money(c.openArCents)}</td>
                      <td className="py-2 pr-3">{c.lastMovementAt || "—"}</td>
                      <td className={`py-2 pr-3 ${c.highlight ? "font-semibold text-red-700" : ""}`}>
                        {c.ageDays} day{c.ageDays === 1 ? "" : "s"}
                      </td>
                      <td className="py-2">
                        <span className="flex flex-wrap gap-1">
                          {c.openArCents > 0 && (
                            <Link
                              className="rounded-md border px-3 py-1.5"
                              href={`/fm/collection-and-receivables/collection-entries?customerId=${c.customerId}`}
                            >
                              Use to settle
                            </Link>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy || c.availableCents <= 0}
                            onClick={() => {
                              setModal(c);
                              setReqType("refund");
                              const first = c.sources.find((s) => s.availableCents > 0);
                              setReqSource(first ? `${first.kind}:${first.sourceId}` : "");
                              setReqAmount("");
                              setReqReason("");
                            }}
                          >
                            Refund / recognize…
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => setExpanded(expanded === c.customerId ? null : c.customerId)}
                          >
                            History
                          </Button>
                        </span>
                      </td>
                    </tr>
                    {expanded === c.customerId && (
                      <tr key={`${c.customerId}-hist`} className="border-b">
                        <td colSpan={7} className="py-2">
                          {c.movements.length ? (
                            c.movements.map((m, i) => (
                              <p key={i} className="text-muted-foreground">
                                {m.at || "—"} · {m.kind} · {m.label} · {money(m.amountCents)}
                              </p>
                            ))
                          ) : (
                            <span className="text-muted-foreground">No movements recorded.</span>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Credits older than 60 days are highlighted. Unless refunded or recognized, credits offset the
            customer&apos;s next invoices through Collection Entry.
          </p>
        </section>
      ) : (
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block">
              Status
              <select className={field} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                {["Pending", "Released", "Recognized", "Declined"].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Type
              <select className={field} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">All types</option>
                <option value="refund">Refund</option>
                <option value="income">Recognize as other income</option>
              </select>
            </label>
            <label className="block">
              Customer
              <select className={field} value={customerFilter} onChange={(e) => setCustomerFilter(e.target.value)}>
                <option value="">All customers</option>
                {[...customers.entries()].map(([id, label]) => (
                  <option key={String(id)} value={String(id)}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Search
              <input className={field} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Reference, reason, customer" />
            </label>
            <label className="block">
              From
              <input className={field} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </label>
            <label className="block">
              To
              <input className={field} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </label>
          </div>
          {reqFiltersActive && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setStatusFilter("");
                setTypeFilter("");
                setCustomerFilter("");
                setQ("");
                setFromDate("");
                setToDate("");
              }}
            >
              Clear filters
            </Button>
          )}
          <h2 className="font-semibold">Requests ({filteredRequests.length})</h2>
          {!busy && !filteredRequests.length && <p className="text-muted-foreground">No requests match.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-2 pr-3">Request</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Journals</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((r) => (
                  <tr key={r.id} className="border-b align-top">
                    <td className="py-2 pr-3">
                      {r.crNo || r.sourceLabel}
                      <span className="block text-xs text-muted-foreground">
                        {r.requestedAt?.slice(0, 10)} · by {r.requestedByName}
                      </span>
                      <span className="block text-xs text-muted-foreground">{r.reason}</span>
                    </td>
                    <td className="py-2 pr-3">{r.kind === "income" ? "Credit → other income" : "Refund"}</td>
                    <td className="py-2 pr-3">
                      {r.customerCode} · {r.customerName}
                    </td>
                    <td className="py-2 pr-3 text-right">{money(r.amountCents)}</td>
                    <td className="py-2 pr-3">
                      {r.status}
                      {r.payoutMethod ? (
                        <span className="block text-xs text-muted-foreground">
                          {r.payoutMethod} · {r.payoutReference}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-xs text-muted-foreground">
                      {r.reserveJeNo ? `reserve ${r.reserveJeNo}` : ""}
                      {r.releaseJeNo ? ` · decision ${r.releaseJeNo}` : ""}
                    </td>
                    <td className="py-2">
                      {r.status === "Pending" && (
                        <Link className="rounded-md border px-3 py-1.5" href="/fm/collection-and-receivables/approvals">
                          In Approvals →
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">Requests are approved in the Approvals module.</p>
        </section>
      )}

      {modal && (
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="font-semibold">
            Refund / recognize — {modal.customerCode} · {modal.customerName}
          </h2>
          <p className="text-muted-foreground">
            Available credit {money(modal.availableCents)} · Open AR {money(modal.openArCents)}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              Action
              <select className={field} value={reqType} onChange={(e) => setReqType(e.target.value as "refund" | "income")}>
                <option value="refund">Refund to customer (reserves credit now)</option>
                <option value="income">Recognize as other income (no journal yet)</option>
              </select>
            </label>
            <label className="block">
              Credit source
              <select className={field} value={reqSource} onChange={(e) => setReqSource(e.target.value)}>
                {modal.sources
                  .filter((s) => s.availableCents > 0)
                  .map((s) => (
                    <option key={`${s.kind}:${s.sourceId}`} value={`${s.kind}:${s.sourceId}`}>
                      {s.label} — available {money(s.availableCents)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block">
              Amount (₱)
              <input
                aria-label="Request amount"
                className={field}
                type="number"
                step="0.01"
                min="0"
                value={reqAmount}
                placeholder={modalSource ? `Up to ${(modalSource.availableCents / 100).toFixed(2)}` : ""}
                onChange={(e) => setReqAmount(e.target.value)}
              />
            </label>
            <label className="block">
              Reason
              <input
                className={field}
                value={reqReason}
                placeholder="Required — e.g. Customer requested refund"
                onChange={(e) => setReqReason(e.target.value)}
              />
            </label>
          </div>
          <div className="flex gap-2">
            <Button type="button" disabled={busy || !modalValid} onClick={() => void submitRequest()}>
              Submit request
            </Button>
            <Button type="button" variant="outline" onClick={() => setModal(null)}>
              Cancel
            </Button>
          </div>
        </section>
      )}
    </main>
  );
}
