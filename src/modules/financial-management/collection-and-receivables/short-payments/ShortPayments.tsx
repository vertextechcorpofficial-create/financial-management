"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { toast } from "sonner";
import { CheckCircle2, Clock, DollarSign } from "lucide-react";

type Settlement = {
  id: string;
  kind: string;
  amountCents: number;
  collectionCrNo: string | null;
  jeNo: string | null;
  reason: string | null;
  remarks: string | null;
  actorId: number;
  createdAt: string;
};

type Segment = {
  crNo: string;
  receiptId: string;
  receiptStatus: string;
  date: string;
  customerId: number;
  customerName: string;
  customerCode: string;
  invoiceId: number;
  invoiceLabel: string;
  reason: string;
  remarks: string;
  shortageCents: number;
  collectedCents: number;
  absorbedCents: number;
  outstandingCents: number;
  openPrincipalCents: number;
  status: string;
  ageDays: number;
  held: boolean;
  heldDraftId: string | null;
  settlements: Settlement[];
};

const money = (n: number) =>
  (n / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
const field = "block w-full rounded-md border bg-background p-2 mt-1";
const ABSORB_REASONS = [
  "Bank charges deducted by customer / bank",
  "Rounding difference",
  "Immaterial - not cost-effective to collect",
  "Customer deduction accepted by management",
  "Other",
];

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch("/api/fm/collection-and-receivables/short-payments/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Unable to load Short Payments.");
  return result.data;
}

export default function ShortPayments({
  collector,
  date,
}: {
  collector: string;
  date: string;
}) {
  const [rows, setRows] = useState<Segment[]>([]);
  const [busy, setBusy] = useState(true);

  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [reasonFilter, setReasonFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [absorbing, setAbsorbing] = useState<Segment | null>(null);
  const [absorbAmount, setAbsorbAmount] = useState("");
  const [absorbReason, setAbsorbReason] = useState("");
  const [absorbRemarks, setAbsorbRemarks] = useState("");

  async function load() {
    setRows(await api<Segment[]>("register"));
  }

  useEffect(() => {
    load()
      .catch((e) => toast.error(e instanceof Error ? e.message : "Unable to load short payments."))
      .finally(() => setBusy(false));
  }, []);

  const customers = useMemo(
    () =>
      [...new Map(rows.map((r) => [r.customerId, `${r.customerCode} · ${r.customerName}`])).entries()].map(
        ([id, label]) => ({ value: String(id), label }),
      ),
    [rows],
  );
  const reasons = useMemo(() => [...new Set(rows.map((r) => r.reason).filter(Boolean))], [rows]);

  const filtered = rows.filter((r) => {
    if (statusFilter === "OPEN" && !(r.outstandingCents > 0)) return false;
    if (statusFilter === "DONE" && r.outstandingCents !== 0) return false;
    if (statusFilter && statusFilter !== "OPEN" && statusFilter !== "DONE" && r.status !== statusFilter)
      return false;
    if (reasonFilter && r.reason !== reasonFilter) return false;
    if (customerFilter && String(r.customerId) !== customerFilter) return false;
    if (fromDate && String(r.date) < fromDate) return false;
    if (toDate && String(r.date) > toDate) return false;
    if (
      q &&
      !`${r.crNo} ${r.invoiceLabel} ${r.reason} ${r.remarks} ${r.customerName}`.toLowerCase().includes(q.toLowerCase())
    )
      return false;
    return true;
  });
  const filtersActive = Boolean(q || statusFilter || reasonFilter || customerFilter || fromDate || toDate);

  const openRows = rows.filter((r) => r.outstandingCents > 0);
  const totalOutstanding = openRows.reduce((s, r) => s + r.outstandingCents, 0);
  const totalCollected = rows.reduce((s, r) => s + r.collectedCents, 0);
  const totalAbsorbed = rows.reduce((s, r) => s + r.absorbedCents, 0);

  const absorbCents = Math.round(Number(absorbAmount || 0) * 100);
  const absorbValid =
    absorbing &&
    absorbCents > 0 &&
    absorbCents <= absorbing.outstandingCents &&
    absorbReason !== "" &&
    (absorbReason !== "Other" || absorbRemarks.trim() !== "");

  async function confirmAbsorb() {
    if (!absorbing || !absorbValid) return;
    setBusy(true);
    try {
      const result = await api<{ jeNo: string; outstandingCents: number; status: string }>("absorb", "POST", {
        crNo: absorbing.crNo,
        invoiceId: absorbing.invoiceId,
        amountCents: absorbCents,
        reason: absorbReason,
        remarks: absorbRemarks.trim() || undefined,
      });
      toast.success(
        `${money(absorbCents)} absorbed · JE ${result.jeNo} · outstanding now ${money(result.outstandingCents)} (${result.status})`,
      );
      setAbsorbing(null);
      setAbsorbAmount("");
      setAbsorbReason("");
      setAbsorbRemarks("");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Absorption failed.");
    } finally {
      setBusy(false);
    }
  }

  const keyOf = (r: Segment) => `${r.crNo}:${r.invoiceId}`;

  return (
    <main className="w-full space-y-5 p-5 text-sm">
      <p className="text-sm text-muted-foreground">
        {collector} · {date} · Open shortages left on posted receipts. Shortages absorbed at posting do
        not appear here.
      </p>


      <section className="grid gap-3 sm:grid-cols-3">
        <div className="relative rounded-xl border bg-card p-4">
          <div className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
            <Clock className="size-5" />
          </div>
          <p className="text-muted-foreground">Open shortages</p>
          <p className="text-xl font-semibold">{money(totalOutstanding)}</p>
          <p className="text-xs text-muted-foreground">{openRows.length} invoice(s) still short</p>
        </div>
        <div className="relative rounded-xl border bg-card p-4">
          <div className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="size-5" />
          </div>
          <p className="text-muted-foreground">Collected later</p>
          <p className="text-xl font-semibold">{money(totalCollected)}</p>
          <p className="text-xs text-muted-foreground">Shortages paid by the customer afterwards</p>
        </div>
        <div className="relative rounded-xl border bg-card p-4">
          <div className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
            <DollarSign className="size-5" />
          </div>
          <p className="text-muted-foreground">Absorbed</p>
          <p className="text-xl font-semibold">{money(totalAbsorbed)}</p>
          <p className="text-xs text-muted-foreground">Posted to bank charges &amp; short payments absorbed</p>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="block">
            Status
            <select className={field} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="OPEN">Outstanding (open or partly settled)</option>
              <option value="DONE">Settled, collected or absorbed</option>
              <option value="Open">Open</option>
              <option value="Partly settled">Partly settled</option>
              <option value="Collected">Collected</option>
              <option value="Absorbed">Absorbed</option>
              <option value="Settled">Settled</option>
            </select>
          </label>
          <div>
            Customer
            <SearchableSelect
              placeholder="All customers"
              value={customerFilter}
              options={customers}
              onValueChange={setCustomerFilter}
            />
          </div>
          <label className="block">
            Reason
            <select className={field} value={reasonFilter} onChange={(e) => setReasonFilter(e.target.value)}>
              <option value="">All reasons</option>
              {reasons.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Search
            <input
              className={field}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Receipt, invoice, reason"
            />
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
        {filtersActive && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setStatusFilter("");
              setReasonFilter("");
              setCustomerFilter("");
              setQ("");
              setFromDate("");
              setToDate("");
            }}
          >
            Clear filters
          </Button>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Shortages ({filtered.length})</h2>
        {busy && !rows.length && (
          <div className="space-y-2" aria-label="Loading short payments">
            <div className="h-16 animate-pulse rounded bg-muted" />
            <div className="h-16 animate-pulse rounded bg-muted" />
            <div className="h-16 animate-pulse rounded bg-muted" />
          </div>
        )}
        {!busy && !filtered.length && <p className="text-muted-foreground">No short payments match.</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-3">Receipt / customer</th>
                <th className="py-2 pr-3">Invoice</th>
                <th className="py-2 pr-3">Reason</th>
                <th className="py-2 pr-3 text-right">Shortage</th>
                <th className="py-2 pr-3 text-right">Settled</th>
                <th className="py-2 pr-3 text-right">Outstanding</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <Fragment key={keyOf(r)}>
                  <tr className="border-b align-top">
                    <td className="py-2 pr-3">
                      <Link
                          className="font-medium underline"
                          href={`/fm/collection-and-receivables/receipt-register?cr=${r.crNo}`}
                        >
                          {r.crNo}
                        </Link>{" "}
                      <span className="text-muted-foreground">{r.date}</span>
                      <span className="block">
                        {r.customerCode} · {r.customerName}
                      </span>
                    </td>
                    <td className="py-2 pr-3">{r.invoiceLabel}</td>
                    <td className="py-2 pr-3">
                      {r.reason}
                      {r.remarks ? <span className="block text-xs text-muted-foreground">{r.remarks}</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-right">{money(r.shortageCents)}</td>
                    <td className="py-2 pr-3 text-right">
                      {r.collectedCents + r.absorbedCents ? money(r.collectedCents + r.absorbedCents) : "—"}
                      {r.collectedCents + r.absorbedCents ? (
                        <span className="block text-xs text-muted-foreground">
                          {[r.collectedCents ? `${money(r.collectedCents)} collected` : "", r.absorbedCents ? `${money(r.absorbedCents)} absorbed` : ""]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right">
                      <strong>{money(r.outstandingCents)}</strong>
                      <span
                        className={`mt-1 inline-block rounded px-2 py-0.5 text-xs ${
                          r.status === "Open"
                            ? "bg-sky-100 text-sky-800"
                            : r.status === "Partly settled"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {r.status}
                      </span>
                      {r.outstandingCents > 0 ? (
                        <span className="block text-xs text-muted-foreground">
                          {r.ageDays} day{r.ageDays === 1 ? "" : "s"} old
                        </span>
                      ) : null}
                      {r.held && r.heldDraftId ? (
                        <span className="block text-xs text-muted-foreground">Held by draft {r.heldDraftId}</span>
                      ) : null}
                    </td>
                    <td className="py-2">
                      <span className="flex flex-wrap gap-1">
                        {r.outstandingCents > 0 && (
                          <>
                            {r.heldDraftId ? (
                              <Link
                                className="rounded-md border px-3 py-1.5"
                                href={`/fm/collection-and-receivables/collection-posting?draft=${r.heldDraftId}`}
                              >
                                Held draft →
                              </Link>
                            ) : (
                              <Link
                                className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground"
                                href={`/fm/collection-and-receivables/collection-entries?customerId=${r.customerId}&invoiceId=${r.invoiceId}&shortageCr=${r.crNo}`}
                              >
                                Collect
                              </Link>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                setAbsorbing(r);
                                setAbsorbAmount("");
                                setAbsorbReason("");
                                setAbsorbRemarks("");
                              }}
                            >
                              Absorb
                            </Button>
                          </>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setExpanded(expanded === keyOf(r) ? null : keyOf(r))}
                        >
                          History
                        </Button>
                      </span>
                    </td>
                  </tr>
                  {expanded === keyOf(r) && (
                    <tr key={keyOf(r) + ":hist"} className="border-b">
                      <td colSpan={7} className="py-2">
                        {r.settlements.length ? (
                          r.settlements.map((s) => (
                            <p key={s.id} className="text-muted-foreground">
                              {s.createdAt} · {s.kind} {money(s.amountCents)}
                              {s.collectionCrNo ? ` via ${s.collectionCrNo}` : ""}
                              {s.jeNo ? ` · JE ${s.jeNo}` : ""}
                              {s.reason ? ` · ${s.reason}${s.remarks ? ` (${s.remarks})` : ""}` : ""}
                            </p>
                          ))
                        ) : (
                          <span className="text-muted-foreground">No settlements yet.</span>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>

        {absorbing && (
          <div className="space-y-3 rounded border p-4">
            <h3 className="font-semibold">
              Absorb shortage — {absorbing.crNo} · {absorbing.invoiceLabel}
            </h3>
            <p className="text-muted-foreground">
              Outstanding {money(absorbing.outstandingCents)} (shortage {money(absorbing.shortageCents)} · settled{" "}
              {money(absorbing.collectedCents + absorbing.absorbedCents)}). Posts Dr Bank Charges &amp; Short
              Payments Absorbed / Cr Accounts Receivable and reduces the invoice open balance.
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                Amount to absorb (₱)
                <input
                  aria-label="Amount to absorb"
                  className={field}
                  type="number"
                  step="0.01"
                  min="0"
                  value={absorbAmount}
                  placeholder={`Up to ${(absorbing.outstandingCents / 100).toFixed(2)}`}
                  onChange={(e) => setAbsorbAmount(e.target.value)}
                />
              </label>
              <label className="block">
                Reason
                <select className={field} value={absorbReason} onChange={(e) => setAbsorbReason(e.target.value)}>
                  <option value="">— Select —</option>
                  {ABSORB_REASONS.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                Remarks
                <input
                  className={field}
                  value={absorbRemarks}
                  placeholder={absorbReason === "Other" ? "Required if the reason is Other" : "Optional"}
                  onChange={(e) => setAbsorbRemarks(e.target.value)}
                />
              </label>
            </div>
            <div className="flex gap-2">
              <Button type="button" disabled={busy || !absorbValid} onClick={() => void confirmAbsorb()}>
                Absorb
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setAbsorbing(null);
                  setAbsorbAmount("");
                  setAbsorbReason("");
                  setAbsorbRemarks("");
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          <strong>Collect</strong> opens Collection Entry with the invoice selected — once posted, the shortage
          shows as collected. <strong>Absorb</strong> writes off what&apos;s left to Bank Charges &amp; Short
          Payments Absorbed (Dr 6200 / Cr AR) with a reason.
        </p>
      </section>
    </main>
  );
}
