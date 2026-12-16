"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Clock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type QueueDraft = {
  id: string;
  revision: number;
  customerId: number;
  customerName: string;
  customerCode: string;
  pouchId: string | null;
  date: string;
  mode: string | null;
  checkType: string;
  reference: string;
  bank: string;
  checkDate: string | null;
  itemLabels: string[];
  shortageReason: string | null;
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

type RecentRow = {
  crNo: string;
  draftId: string;
  customerName: string | null;
  customerCode: string | null;
  totalCents: number;
  postedAt: string | null;
};

type PostResult = {
  crNo: string | null;
  draftId: string;
  status: string;
  jeNo: string | null;
  absorbJeNo: string | null;
  handoffKind?: string | null;
  handoffInstrument?: string | null;
  duplicate?: boolean;
};

type HistRow = {
  actorName: string;
  action: string;
  at: string;
  snapshot: unknown;
};

const money = (n: number) =>
  (n / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
const field = "block w-full rounded-md border bg-background p-2 mt-1";
const dueOf = (d: QueueDraft) =>
  d.amounts.items - d.amounts.credits + d.amounts.excess - d.amounts.shortage;
const paidOf = (d: QueueDraft) => d.amounts.payment + d.amounts.withholding;
const balanceOf = (d: QueueDraft) =>
  d.ready ? "OK" : paidOf(d) - dueOf(d) > 0 ? "OVER" : paidOf(d) - dueOf(d) < 0 ? "SHORT" : "FIX";
const histSummary = (h: HistRow) => {
  const s = h.snapshot as { payment?: { amount?: number }; items?: unknown[] } | null;
  const bits: string[] = [];
  if (s?.payment?.amount != null) bits.push(money(s.payment.amount));
  if (Array.isArray(s?.items)) bits.push(`${s.items.length} item(s)`);
  return bits.join(" · ");
};

function BalancePill({ draft }: { draft: QueueDraft }) {
  const bal = balanceOf(draft);
  if (bal === "OK")
    return <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-800">Balanced</span>;
  if (bal === "OVER")
    return (
      <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-800">
        Over {money(paidOf(draft) - dueOf(draft))}
      </span>
    );
  if (bal === "SHORT")
    return (
      <span className="rounded bg-red-100 px-2 py-0.5 text-red-800">
        Short {money(dueOf(draft) - paidOf(draft))}
      </span>
    );
  return <span className="rounded bg-red-100 px-2 py-0.5 text-red-800">Needs fixing</span>;
}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch("/api/fm/collection-and-receivables/collection-posting/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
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
  const [recent, setRecent] = useState<RecentRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [posted, setPosted] = useState<PostResult | null>(null);
  const [q, setQ] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [modeFilter, setModeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [balanceFilter, setBalanceFilter] = useState("");
  const [highlight, setHighlight] = useState<string | null>(null);
  const [confirmPost, setConfirmPost] = useState<QueueDraft | null>(null);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [expandedHist, setExpandedHist] = useState<string | null>(null);
  const [histories, setHistories] = useState<Record<string, HistRow[]>>({});

  async function load() {
    const [q, r] = await Promise.all([api<QueueDraft[]>("queue"), api<RecentRow[]>("recent")]);
    setQueue(q);
    setRecent(r);
  }

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("draft");
    if (param && /^CRD-\d{4}-\d{5}$/.test(param)) setHighlight(param);
    load()
      .catch((e) => toast.error(e instanceof Error ? e.message : "Unable to load the queue."))
      .finally(() => setBusy(false));
  }, []);

  const customers = useMemo(
    () =>
      [...new Map(queue.map((d) => [d.customerId, `${d.customerCode} · ${d.customerName}`])).entries()],
    [queue],
  );
  const modes = useMemo(
    () =>
      [
        ...new Set(
          queue.map((d) =>
            (d.mode || "").toLowerCase().includes("check") ? "Check" : d.mode,
          ),
        ),
      ].filter((m): m is string => Boolean(m)),
    [queue],
  );
  const modeGroupOf = (d: QueueDraft) =>
    (d.mode || "").toLowerCase().includes("check") ? "Check" : d.mode;

  const filtered = queue.filter((d) => {
    if (statusFilter === "ready" && !d.ready) return false;
    if (statusFilter === "problem" && d.ready) return false;
    if (balanceFilter && balanceOf(d) !== balanceFilter) return false;
    if (customerFilter && String(d.customerId) !== customerFilter) return false;
    if (modeFilter && modeGroupOf(d) !== modeFilter) return false;
    if (
      q &&
      !`${d.id} ${d.customerName} ${d.customerCode} ${d.remarks} ${d.reference} ${d.bank}`
        .toLowerCase()
        .includes(q.toLowerCase())
    )
      return false;
    return true;
  });
  const filtersActive = Boolean(
    q || customerFilter || modeFilter || statusFilter !== "all" || balanceFilter,
  );
  const readyDrafts = queue.filter((d) => d.ready);
  const kpiReceived = queue.reduce((s, d) => s + paidOf(d), 0);
  const kpiReadySum = readyDrafts.reduce((s, d) => s + paidOf(d), 0);

  async function doPost(draft: QueueDraft): Promise<PostResult> {
    return api<PostResult>("post", "POST", { draftId: draft.id, revision: draft.revision });
  }

  async function executePost(draft: QueueDraft) {
    setBusy(true);
    try {
      const result = await doPost(draft);
      setPosted(result);
      toast.success(
        `${result.crNo} posted${result.jeNo ? ` · JE ${result.jeNo}` : ""}${result.absorbJeNo ? ` · absorption JE ${result.absorbJeNo}` : ""}${result.handoffKind ? ` · ${result.handoffKind}` : ""}${result.duplicate ? " (already posted — no duplicate issued)" : ""}`,
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Posting failed.");
    } finally {
      setBusy(false);
      setConfirmPost(null);
    }
  }

  async function executeBulkPost() {
    setBulkConfirmOpen(false);
    setBusy(true);
    const targets = [...readyDrafts];
    let okCount = 0;
    let lastErr = "";
    let lastResult: PostResult | null = null;
    for (const draft of targets) {
      try {
        lastResult = await doPost(draft);
        okCount++;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : "Posting failed.";
      }
    }
    if (lastResult) setPosted(lastResult);
    if (okCount > 0)
      toast.success(
        `${okCount} receipt(s) posted${lastErr ? ` · ${targets.length - okCount} failed: ${lastErr}` : ""}`,
      );
    else toast.error(lastErr || "Bulk posting failed.");
    await load().catch(() => {});
    setBusy(false);
  }

  async function toggleHistory(draft: QueueDraft) {
    if (expandedHist === draft.id) {
      setExpandedHist(null);
      return;
    }
    setExpandedHist(draft.id);
    if (!histories[draft.id]) {
      try {
        const rows = await api<HistRow[]>(`drafts/${draft.id}/history`);
        setHistories((h) => ({ ...h, [draft.id]: rows }));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Unable to load history.");
        setExpandedHist(null);
      }
    }
  }

  return (
    <main className="w-full space-y-5 p-5 text-sm">
      <p className="text-sm text-muted-foreground">
        {collector} · {date} · Posting by pouch: each ready draft posts independently
      </p>

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
            <Clock className="size-5" />
          </div>
          <div>
            <p className="text-muted-foreground">Drafts waiting</p>
            <p className="text-xl font-semibold">{queue.length}</p>
            <p className="text-xs text-muted-foreground">{money(kpiReceived)} received</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
            <ShieldCheck className="size-5" />
          </div>
          <div>
            <p className="text-muted-foreground">Balanced — ready to post</p>
            <p className="text-xl font-semibold">{readyDrafts.length}</p>
            <p className="text-xs text-muted-foreground">{money(kpiReadySum)} received</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-700">
            <AlertTriangle className="size-5" />
          </div>
          <div>
            <p className="text-muted-foreground">Not balanced</p>
            <p className="text-xl font-semibold">{queue.length - readyDrafts.length}</p>
            <p className="text-xs text-muted-foreground">Fix in Collection Entry before posting</p>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            className="rounded-md border px-3 py-1.5"
            href="/fm/collection-and-receivables/collection-entries"
          >
            + New collection
          </Link>
          <Button
            type="button"
            disabled={!readyDrafts.length || busy}
            onClick={() => setBulkConfirmOpen(true)}
          >
            Post all balanced ({readyDrafts.length})
          </Button>
          <span className="flex-1" />
        </div>
        <div className="grid gap-3 sm:grid-cols-5">
          <label className="block">
            Balance
            <select className={field} value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value)}>
              <option value="">All balances</option>
              <option value="OK">Balanced — ready to post</option>
              <option value="OVER">Over</option>
              <option value="SHORT">Short</option>
              <option value="FIX">Needs fixing</option>
            </select>
          </label>
          <div>
            Customer
            <SearchableSelect
              placeholder="All customers"
              value={customerFilter}
              options={customers.map(([id, label]) => ({ value: String(id), label }))}
              onValueChange={setCustomerFilter}
            />
          </div>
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
          <label className="block">
            Search
            <input
              className={field}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Draft no., reference, bank"
            />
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
              setBalanceFilter("");
            }}
          >
            Clear filters
          </Button>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Drafts in this pouch</h2>
        {busy && !queue.length && (
          <div className="space-y-2" aria-label="Loading drafts">
            <div className="h-16 animate-pulse rounded bg-muted" />
            <div className="h-16 animate-pulse rounded bg-muted" />
            <div className="h-16 animate-pulse rounded bg-muted" />
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-3">Draft</th>
                <th className="py-2 pr-3">Customer</th>
                <th className="py-2 pr-3">Payment</th>
                <th className="py-2 pr-3 text-right">Received</th>
                <th className="py-2 pr-3 text-right">Amount due</th>
                <th className="py-2 pr-3">Balance</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <Fragment key={d.id}>
                  <tr className={"border-b align-top " + (highlight === d.id ? "bg-amber-50" : "")}>
                    <td className="py-2 pr-3">
                      <strong>{d.id}</strong>
                      <span className="block text-xs text-muted-foreground">
                        {d.date} · {collector}
                      </span>
                    </td>
                    <td className="py-2 pr-3">
                      <strong>
                        {d.customerCode} · {d.customerName}
                      </strong>
                      <span className="block text-xs text-muted-foreground">
                        {d.itemLabels.join(", ") || "No items selected"}
                        {d.amounts.credits ? " · credits applied" : ""}
                        {d.amounts.excess ? ` · overpayment ${money(d.amounts.excess)}` : ""}
                        {d.amounts.shortage
                          ? ` · short ${money(d.amounts.shortage)} (${d.shortageReason || "no reason yet"})`
                          : ""}
                      </span>
                    </td>
                    <td className="py-2 pr-3">
                      {(d.mode || "").toLowerCase().includes("check")
                        ? d.checkType === "postdated"
                          ? "Post-dated check"
                          : "Dated check"
                        : d.mode || "No mode"}
                      <span className="block text-xs text-muted-foreground">
                        {d.reference}
                        {d.bank ? ` · ${d.bank}` : ""}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right">{money(paidOf(d))}</td>
                    <td className="py-2 pr-3 text-right">{money(dueOf(d))}</td>
                    <td className="py-2 pr-3">
                      <BalancePill draft={d} />
                      {d.problems.length > 0 && (
                        <span className="block max-w-65 text-xs text-muted-foreground">{d.problems[0]}</span>
                      )}
                    </td>
                    <td className="py-2">
                      <span className="flex flex-wrap justify-end gap-1">
                        <Link
                          className="rounded-md border px-3 py-1.5"
                          href={`/fm/collection-and-receivables/collection-entries?draft=${d.id}`}
                        >
                          Edit
                        </Link>
                        <Button
                          type="button"
                          disabled={!d.ready || busy}
                          onClick={() => setConfirmPost(d)}
                        >
                          Post
                        </Button>
                        <Button type="button" variant="ghost" onClick={() => void toggleHistory(d)}>
                          History
                        </Button>
                      </span>
                    </td>
                  </tr>
                  {expandedHist === d.id && (
                    <tr className="border-b">
                      <td colSpan={7} className="py-2">
                        {(histories[d.id] || []).length ? (
                          histories[d.id].map((h, i) => (
                            <p key={i} className="text-muted-foreground">
                              {h.at?.slice(0, 16).replace("T", " ")} · {h.action} · {h.actorName}
                              {histSummary(h) ? ` · ${histSummary(h)}` : ""}
                            </p>
                          ))
                        ) : (
                          <span className="text-muted-foreground">No history recorded.</span>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {!busy && !filtered.length && (
                <tr>
                  <td colSpan={7} className="py-4 text-muted-foreground">
                    No drafts waiting. Encode payments in Collection Entry.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          A draft can only be posted when the payment received (cash + CWT) equals the selected invoices and
          debit memos, less credits applied, plus any overpayment line. Posting assigns the CR number, closes
          the invoices and hands checks to Check Clearing and cash to the Deposit module.
        </p>
        {posted && (
          <p role="status">
            Last receipt: <strong>{posted.crNo}</strong> · Draft {posted.draftId} · JE {posted.jeNo || "—"}
            {posted.absorbJeNo ? ` · Absorption JE ${posted.absorbJeNo}` : ""}
          </p>
        )}
      </section>

      {recent.length > 0 && (
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="font-semibold">Recently posted</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <tbody>
                {recent.map((r) => (
                  <tr key={r.crNo} className="border-b">
                    <td className="py-2 pr-3">
                      <Link className="underline" href="/fm/collection-and-receivables/receipt-register">
                        {r.draftId} → {r.crNo}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">
                      {r.customerCode} · {r.customerName}
                    </td>
                    <td className="py-2 pr-3 text-right">{money(r.totalCents)}</td>
                    <td className="py-2 text-right text-muted-foreground">
                      {r.postedAt ? r.postedAt.slice(0, 10) : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <Dialog open={!!confirmPost} onOpenChange={(o) => { if (!o) setConfirmPost(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Post draft {confirmPost?.id}?</DialogTitle>
            <DialogDescription>
              {confirmPost
                ? `${confirmPost.customerCode} · ${confirmPost.customerName} — ${money(paidOf(confirmPost))} received against ${money(dueOf(confirmPost))} due. This issues one receipt and cannot be edited afterwards.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmPost(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || !confirmPost}
              onClick={() => { if (confirmPost) void executePost(confirmPost); }}
            >
              Post draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bulkConfirmOpen} onOpenChange={setBulkConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Post all balanced drafts?</DialogTitle>
            <DialogDescription>
              {readyDrafts.length} balanced draft(s) totaling {money(kpiReadySum)} received will post one by
              one, each independently. Failures are reported per draft and do not undo completed posts.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setBulkConfirmOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={() => void executeBulkPost()}>
              Post all balanced ({readyDrafts.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
