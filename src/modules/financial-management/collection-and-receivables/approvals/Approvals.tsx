"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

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
const kindPill = (kind: string) =>
  kind === "refund"
    ? "bg-emerald-100 text-emerald-800"
    : kind === "income"
      ? "bg-amber-100 text-amber-800"
      : "bg-red-100 text-red-800";
const statusPill = (s: string) =>
  s === "Approved"
    ? "bg-emerald-100 text-emerald-800"
    : s === "Declined"
      ? "bg-red-100 text-red-800"
      : "bg-amber-100 text-amber-800";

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
  const [confirmTarget, setConfirmTarget] = useState<{ item: Approval; decision: "approve" | "decline" } | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const [q, setQ] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [payouts, setPayouts] = useState<Record<string, { method: string; ref: string }>>({});
  const [expanded, setExpanded] = useState<string | null>(null);

  async function load() {
    setQueue(await api<Approval[]>("queue"));
  }

  useEffect(() => {
    load()
      .catch((e) => toast.error(e instanceof Error ? e.message : "Unable to load approvals."))
      .finally(() => setBusy(false));
  }, []);

  const customers = useMemo(() => {
    const map = new Map<number, string>();
    for (const d of queue)
      if (d.customerId != null)
        map.set(d.customerId, `${d.customerCode || ""} · ${d.customerName || ""}`);
    return map;
  }, [queue]);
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

  function requestDecide(item: Approval, decision: "approve" | "decline") {
    setDeclineReason("");
    setConfirmTarget({ item, decision });
  }

  async function executeDecide() {
    if (!confirmTarget) return;
    const { item, decision } = confirmTarget;
    setBusy(true);
    try {
      const payout = payouts[item.id];
      const result = await api<Approval & { absorbJeNo?: string | null }>("decide", "POST", {
        approvalId: item.id,
        decision,
        ...(item.kind === "refund" && decision === "approve"
          ? { payoutMethod: payout?.method || "", payoutReference: payout?.ref || "" }
          : {}),
        ...(decision === "decline" && declineReason.trim() ? { reason: declineReason.trim() } : {}),
      });
      toast.success(
        `${item.crNo || "Request"} ${result.status.toLowerCase()}${result.jeNo ? ` · reversal JE ${result.jeNo}` : ""}`,
      );
      setConfirmTarget(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Decision failed.");
    } finally {
      setBusy(false);
    }
  }

  function row(item: Approval, withActions: boolean) {
    return (
      <Fragment key={item.id}>
        <tr className="border-b align-top">
          <td className="py-2 pr-3">
            <span className={`rounded px-2 py-0.5 ${kindPill(item.kind)}`}>
              {KIND_LABEL[item.kind] || item.kind}
            </span>
          </td>
          <td className="py-2 pr-3">
            <strong>{item.crNo || "—"}</strong>
            <span className="block text-xs text-muted-foreground">
              {item.requestedAt ? item.requestedAt.slice(0, 10) : ""}
            </span>
          </td>
          <td className="py-2 pr-3">
            <strong>
              {item.customerCode} · {item.customerName}
            </strong>
          </td>
          <td className="py-2 pr-3">
            {item.reason}
            <span className="block text-xs text-muted-foreground">
              Requested by {item.requestedByName}
              {item.decidedByName ? ` · ${item.status} by ${item.decidedByName}` : ""}
              {item.jeNo ? ` · JE ${item.jeNo}` : ""}
              {item.decisionReason ? ` · ${item.decisionReason}` : ""}
            </span>
          </td>
          <td className="py-2 pr-3 text-right">
            <strong>{money(item.amountCents)}</strong>
          </td>
          <td className="py-2">
            {withActions ? (
              <span className="flex flex-wrap justify-end gap-1">
                <Button type="button" disabled={busy} onClick={() => requestDecide(item, "approve")}>
                  {item.kind === "void" ? "Approve void" : "Approve"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => requestDecide(item, "decline")}
                >
                  Decline
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setExpanded(expanded === item.id ? null : item.id)}
                >
                  History
                </Button>
              </span>
            ) : (
              <span className="flex flex-wrap items-center justify-end gap-1">
                <span className={`rounded px-2 py-0.5 ${statusPill(item.status)}`}>{item.status}</span>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setExpanded(expanded === item.id ? null : item.id)}
                >
                  History
                </Button>
              </span>
            )}
          </td>
        </tr>
        {expanded === item.id && (
          <tr key={item.id + ":hist"} className="border-b">
            <td colSpan={6} className="py-2">
              <p className="text-muted-foreground">
                Requested by {item.requestedByName}
                {item.requestedAt ? ` · ${item.requestedAt.slice(0, 16).replace("T", " ")}` : ""}
              </p>
              {item.decidedByName ? (
                <p className="text-muted-foreground">
                  {item.status} by {item.decidedByName}
                  {item.decidedAt ? ` · ${item.decidedAt.slice(0, 16).replace("T", " ")}` : ""}
                  {item.jeNo ? ` · JE ${item.jeNo}` : ""}
                  {item.decisionReason ? ` · ${item.decisionReason}` : ""}
                </p>
              ) : (
                <p className="text-muted-foreground">Awaiting decision</p>
              )}
            </td>
          </tr>
        )}
        {withActions && item.kind === "refund" && (
          <tr key={item.id + ":payout"} className="border-b">
            <td colSpan={6} className="py-2">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Payout:</span>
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
              </span>
            </td>
          </tr>
        )}
      </Fragment>
    );
  }

  const tableHead = () => (
    <thead className="sticky top-0 z-10 bg-card">
      <tr className="border-b text-muted-foreground">
        <th className="py-2 pr-3">Type</th>
        <th className="py-2 pr-3">Reference</th>
        <th className="py-2 pr-3">Customer</th>
        <th className="py-2 pr-3">Details</th>
        <th className="py-2 pr-3 text-right">Amount</th>
        <th className="py-2 text-right">Action</th>
      </tr>
    </thead>
  );

  return (
    <main className="w-full space-y-5 p-5 text-sm">
      <p className="text-sm text-muted-foreground">
        {collector} · {date} · Access to this module allows deciding the requests shown.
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
          <div>
            Customer
            <SearchableSelect
              placeholder="All customers"
              value={customerFilter}
              options={[...customers.entries()].map(([id, label]) => ({ value: String(id), label }))}
              onValueChange={setCustomerFilter}
            />
          </div>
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
        {busy && !queue.length && (
          <div className="space-y-2" aria-label="Loading approvals">
            <div className="h-16 animate-pulse rounded bg-muted" />
            <div className="h-16 animate-pulse rounded bg-muted" />
            <div className="h-16 animate-pulse rounded bg-muted" />
          </div>
        )}
        {!busy && !pending.length && <p className="text-muted-foreground">Nothing waiting for approval.</p>}
        {pending.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              {tableHead()}
              <tbody>{pending.map((item) => row(item, true))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Decided ({decided.length})</h2>
        {!decided.length && <p className="text-muted-foreground">No decided requests yet.</p>}
        {decided.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              {tableHead()}
              <tbody>{decided.map((item) => row(item, false))}</tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Every approval is stamped with your user ID and PHT time in the record&apos;s history. Oldest
          requests are listed first.
        </p>
      </section>

      <Dialog
        open={!!confirmTarget}
        onOpenChange={(open) => { if (!open) setConfirmTarget(null); }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirmTarget?.decision === "approve" ? "Approve" : "Decline"}{" "}
              {confirmTarget ? KIND_LABEL[confirmTarget.item.kind] || confirmTarget.item.kind : ""}?
            </DialogTitle>
            <DialogDescription>
              {confirmTarget
                ? `${confirmTarget.item.crNo || "Request"} · ${confirmTarget.item.customerCode || ""} ${confirmTarget.item.customerName || ""} · ${money(confirmTarget.item.amountCents)} — requested by ${confirmTarget.item.requestedByName}. ${confirmTarget.item.reason}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {confirmTarget?.decision === "decline" && (
            <label className="block">
              Reason (optional)
              <textarea
                className={field}
                rows={3}
                value={declineReason}
                maxLength={500}
                onChange={(e) => setDeclineReason(e.target.value)}
              />
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant={
                confirmTarget?.decision === "decline" ||
                confirmTarget?.item.kind === "void" ||
                confirmTarget?.item.kind === "dishonor"
                  ? "destructive"
                  : "default"
              }
              disabled={busy}
              onClick={() => void executeDecide()}
            >
              {confirmTarget?.decision === "approve" ? "Approve" : "Decline"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
