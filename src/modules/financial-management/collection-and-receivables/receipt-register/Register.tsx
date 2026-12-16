"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type ReceiptRow = {
  crNo: string;
  draftId: string;
  date: string;
  customerId: number;
  customerName: string | null;
  customerCode: string | null;
  mode: string | null;
  modeGroup: string | null;
  checkType: string;
  reference: string;
  bank: string;
  cashCents: number;
  cwtCents: number;
  creditCents: number;
  excessCents: number;
  shortageCents: number;
  collectorId: number;
  collectorName: string;
  status: string;
  certStatus: string | null;
  jeNo: string | null;
  pendingKinds: string[];
};

type Detail = {
  receipt: ReceiptRow & {
    disposition: string | null;
    shortageTreatment: string | null;
    shortageReason: string | null;
    penaltyCents: number;
    absorbJeNo: string | null;
    postedAt: string | null;
    voidReason: string | null;
    voidRequestedByName?: string | null;
    voidRequestedAt?: string | null;
    voidDecidedByName?: string | null;
    voidDecidedAt?: string | null;
    withholdingCertificate: string | null;
    atc: string | null;
    pouchId: string | null;
    handoff: { kind: string; instrument: string; status: string; amountCents: number } | null;
  };
  customer: { name: string; code: string; tin: string | null } | null;
  allocations: {
    kind: string;
    label: string;
    date: string | null;
    amountCents: number;
    penaltyCents: number;
    principalCents: number;
    cwtCents: number;
  }[];
  journals: {
    jeNo: string;
    description: string;
    status: string;
    date: string | null;
    lines: { glCode: string | null; title: string | null; debit: number; credit: number; description: string }[];
  }[];
  approvals: { id: string; kind: string; status: string; reason: string; jeNo: string | null }[];
  history: { actorName: string; action: string; at: string; snapshot: unknown }[];
};

const money = (n: number) =>
  (n / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
const statusPill = (s: string) =>
  s === "Posted"
    ? "bg-emerald-100 text-emerald-800"
    : s === "Void Pending"
      ? "bg-amber-100 text-amber-800"
      : "bg-red-100 text-red-800";
const certPill = (s: string | null) =>
  s === "Verified" ? "bg-emerald-100 text-emerald-800" : "bg-sky-100 text-sky-800";
const field = "block w-full rounded-md border bg-background p-2 mt-1";
const API = "/api/fm/collection-and-receivables/receipt-register/";

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Unable to load Receipt Register.");
  return result.data;
}

export default function Register({
  collector,
  date,
  initialCr,
}: {
  collector: string;
  date: string;
  initialCr?: string;
}) {
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(true);
  const [printCr, setPrintCr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [collectorFilter, setCollectorFilter] = useState("");
  const [modeFilter, setModeFilter] = useState("");
  const [checkTypeFilter, setCheckTypeFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [voidReason, setVoidReason] = useState("");

  async function load() {
    setRows(await api<ReceiptRow[]>("receipts"));
  }

  useEffect(() => {
    load()
      .then(() => {
        if (initialCr) void openDetail(initialCr);
      })
      .catch((e) =>
        toast.error(e instanceof Error ? e.message : "Unable to load the register."),
      )
      .finally(() => setBusy(false));
  }, [initialCr]);

  const customers = useMemo(
    () =>
      [...new Map(rows.map((r) => [r.customerId, `${r.customerCode || ""} · ${r.customerName || ""}`])).entries()].map(
        ([id, label]) => ({ value: String(id), label }),
      ),
    [rows],
  );
  const collectors = useMemo(
    () =>
      [...new Map(rows.map((r) => [r.collectorId, r.collectorName])).entries()].map(([id, label]) => ({
        value: String(id),
        label,
      })),
    [rows],
  );
  const modes = useMemo(
    () => [...new Set(rows.map((r) => r.modeGroup).filter((m): m is string => Boolean(m)))],
    [rows],
  );

  const filtered = rows.filter((r) => {
    if (statusFilter && r.status !== statusFilter) return false;
    if (customerFilter && String(r.customerId) !== customerFilter) return false;
    if (collectorFilter && String(r.collectorId) !== collectorFilter) return false;
    if (modeFilter && r.modeGroup !== modeFilter) return false;
    if (checkTypeFilter && r.checkType !== checkTypeFilter) return false;
    if (fromDate && String(r.date) < fromDate) return false;
    if (toDate && String(r.date) > toDate) return false;
    if (
      q &&
      !`${r.crNo} ${r.draftId} ${r.reference} ${r.bank} ${r.customerName || ""} ${r.customerCode || ""}`
        .toLowerCase()
        .includes(q.toLowerCase())
    )
      return false;
    return true;
  });
  const filtersActive = Boolean(
    q || statusFilter || customerFilter || collectorFilter || modeFilter || checkTypeFilter || fromDate || toDate,
  );

  async function openDetail(crNo: string) {
    setBusy(true);
    try {
      setDetail(await api<Detail>(`receipts/${crNo}`));
      setVoidReason("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Unable to load the receipt.");
    } finally {
      setBusy(false);
    }
  }

  async function act(path: string, body: unknown, done: string) {
    setBusy(true);
    try {
      await api(path, "POST", body);
      toast.success(done);
      await load();
      if (detail) setDetail(await api<Detail>(`receipts/${detail.receipt.crNo}`));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  const canVerify = (r: ReceiptRow) =>
    r.status === "Posted" && r.cwtCents > 0 && r.certStatus === "Received";

  return (
    <main className="w-full space-y-5 p-5 text-sm">
      <p className="text-sm text-muted-foreground">
        {collector} · {date} · Posted receipts are immutable — voids reverse through Approvals.
      </p>
      <div className="rounded border bg-muted/20 p-3">
        Posted receipts close the invoices they pay. Check receipts are marked <strong>Dated</strong> or{" "}
        <strong>Post-dated</strong> and handed to the <strong>Check Clearing</strong> module; cash goes to the{" "}
        <strong>Deposit</strong> module.
      </div>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="block">
            Search
            <input
              className={field}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="CR no., reference, bank"
            />
          </label>
          <label className="block">
            Status
            <select className={field} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              {["Posted", "Void Pending", "Voided", "Dishonored"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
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
          <div>
            Collector
            <SearchableSelect
              placeholder="All collectors"
              value={collectorFilter}
              options={collectors}
              onValueChange={setCollectorFilter}
            />
          </div>
          <label className="block">
            Payment mode
            <select className={field} value={modeFilter} onChange={(e) => setModeFilter(e.target.value)}>
              <option value="">All payment modes</option>
              {modes.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Check type
            <select className={field} value={checkTypeFilter} onChange={(e) => setCheckTypeFilter(e.target.value)}>
              <option value="">Any check type</option>
              <option value="Dated check">Dated check</option>
              <option value="Post-dated check">Post-dated check</option>
            </select>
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
              setQ("");
              setStatusFilter("");
              setCustomerFilter("");
              setCollectorFilter("");
              setModeFilter("");
              setCheckTypeFilter("");
              setFromDate("");
              setToDate("");
            }}
          >
            Clear filters
          </Button>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="font-semibold">Posted receipts ({filtered.length})</h2>
        {busy && !rows.length && (
          <div className="space-y-2" aria-label="Loading receipts">
            <div className="h-14 animate-pulse rounded bg-muted" />
            <div className="h-14 animate-pulse rounded bg-muted" />
            <div className="h-14 animate-pulse rounded bg-muted" />
          </div>
        )}
        {!busy && !filtered.length && <p className="text-muted-foreground">No receipts.</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-3">CR no.</th>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Customer</th>
                <th className="py-2 pr-3">Mode</th>
                <th className="py-2 pr-3">Reference</th>
                <th className="py-2 pr-3 text-right">Cash/bank</th>
                <th className="py-2 pr-3 text-right">CWT</th>
                <th className="py-2 pr-3 text-right">Total settled</th>
                <th className="py-2 pr-3 text-right">Unapplied</th>
                <th className="py-2 pr-3">Collector</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.crNo} className="border-b align-top">
                  <td className="py-2 pr-3">
                    <button type="button" className="underline" onClick={() => void openDetail(r.crNo)}>
                      {r.crNo}
                    </button>
                    <span className="block text-xs text-muted-foreground">from {r.draftId}</span>
                  </td>
                  <td className="py-2 pr-3">{r.date}</td>
                  <td className="py-2 pr-3">
                    {r.customerCode} · {r.customerName}
                  </td>
                  <td className="py-2 pr-3">
                    {r.mode}
                    {r.checkType ? <span className="block text-xs">{r.checkType}</span> : null}
                    {r.creditCents > 0 ? (
                      <span className="block text-xs text-muted-foreground">+ {money(r.creditCents)} credit applied</span>
                    ) : null}
                    {r.shortageCents > 0 ? (
                      <span className="block text-xs text-red-700">short {money(r.shortageCents)}</span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3">{r.reference || "—"}</td>
                  <td className="py-2 pr-3 text-right">{money(r.cashCents)}</td>
                  <td className="py-2 pr-3 text-right">{r.cwtCents ? money(r.cwtCents) : "—"}</td>
                  <td className="py-2 pr-3 text-right">{money(r.cashCents + r.cwtCents)}</td>
                  <td className="py-2 pr-3 text-right">{r.excessCents ? money(r.excessCents) : "—"}</td>
                  <td className="py-2 pr-3">{r.collectorName}</td>
                  <td className="py-2 pr-3">
                    <span className={`rounded px-2 py-0.5 ${statusPill(r.status)}`}>{r.status}</span>
                  </td>
                  <td className="py-2">
                    <span className="flex flex-wrap gap-1">
                      {canVerify(r) && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void act("verify-2307", { crNo: r.crNo }, "Form 2307 marked Verified.")}
                        >
                          Mark 2307 verified
                        </Button>
                      )}
                      {r.status === "Void Pending" && (
                        <Link
                          className="rounded-md border px-3 py-1.5"
                          href="/fm/collection-and-receivables/approvals"
                        >
                          In Approvals →
                        </Link>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog open={!!detail} onOpenChange={(open) => { if (!open) setDetail(null); }}>
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Collection Receipt {detail?.receipt.crNo}</DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-2 py-0.5 ${statusPill(detail.receipt.status)}`}>
                  {detail.receipt.status}
                </span>
                <span className="flex-1" />
                {detail.receipt.status !== "Voided" && (
                  <Button type="button" variant="outline" onClick={() => setPrintCr(detail.receipt.crNo)}>
                    Print…
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={() => setDetail(null)}>
                  Close
                </Button>
              </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <dl className="space-y-1">
              <dt className="text-muted-foreground">Received from</dt>
              <dd>
                {detail.customer?.name} ({detail.customer?.code})
              </dd>
              <dt className="text-muted-foreground">TIN</dt>
              <dd>{detail.customer?.tin || "—"}</dd>
              <dt className="text-muted-foreground">Payment mode</dt>
              <dd>
                {detail.receipt.mode}
                {detail.receipt.bank ? ` · ${detail.receipt.bank}` : ""}
                {detail.receipt.checkType ? ` · ${detail.receipt.checkType}` : ""}
              </dd>
              <dt className="text-muted-foreground">Reference</dt>
              <dd>{detail.receipt.reference || "—"}</dd>
              {detail.receipt.creditCents > 0 && (
                <>
                  <dt className="text-muted-foreground">Credit applied</dt>
                  <dd>{money(detail.receipt.creditCents)}</dd>
                </>
              )}
              {detail.receipt.shortageCents > 0 && (
                <>
                  <dt className="text-muted-foreground">Short payment</dt>
                  <dd>
                    {money(detail.receipt.shortageCents)} — {detail.receipt.shortageReason || ""}
                    <span className="block text-xs text-muted-foreground">
                      {detail.receipt.shortageTreatment === "absorb"
                        ? "Absorbed as bank charges / rounding"
                        : "Left open on the invoice"}
                    </span>
                  </dd>
                </>
              )}
            </dl>
            <dl className="space-y-1">
              <dt className="text-muted-foreground">CR date</dt>
              <dd>{detail.receipt.date}</dd>
              <dt className="text-muted-foreground">Collected by</dt>
              <dd>
                {detail.receipt.collectorName} · Pouch {detail.receipt.pouchId}
              </dd>
              <dt className="text-muted-foreground">Posted at</dt>
              <dd>{detail.receipt.postedAt || "—"}</dd>
              <dt className="text-muted-foreground">Draft</dt>
              <dd>{detail.receipt.draftId}</dd>
              {detail.receipt.handoff && (
                <>
                  <dt className="text-muted-foreground">Handoff</dt>
                  <dd>
                    {detail.receipt.handoff.kind} ({detail.receipt.handoff.instrument}) ·{" "}
                    {detail.receipt.handoff.status} · {money(detail.receipt.handoff.amountCents)}
                  </dd>
                </>
              )}
              {detail.receipt.withholdingCertificate && (
                <>
                  <dt className="text-muted-foreground">BIR 2307</dt>
                  <dd>
                    {detail.receipt.withholdingCertificate}
                    {detail.receipt.atc ? ` · ${detail.receipt.atc}` : ""}{" "}
                    <span className={`rounded px-2 py-0.5 ${certPill(detail.receipt.certStatus)}`}>
                      {detail.receipt.certStatus}
                    </span>
                  </dd>
                </>
              )}
              {detail.receipt.voidReason && (
                <>
                  <dt className="text-muted-foreground">Reversal reason</dt>
                  <dd>
                    {detail.receipt.voidReason}
                    {detail.receipt.voidRequestedByName && (
                      <span className="block text-xs text-muted-foreground">
                        Requested by {detail.receipt.voidRequestedByName}
                        {detail.receipt.voidRequestedAt ? ` · ${detail.receipt.voidRequestedAt.slice(0, 16).replace("T", " ")}` : ""}
                      </span>
                    )}
                    {detail.receipt.voidDecidedByName && (
                      <span className="block text-xs text-muted-foreground">
                        Decided by {detail.receipt.voidDecidedByName}
                        {detail.receipt.voidDecidedAt ? ` · ${detail.receipt.voidDecidedAt.slice(0, 16).replace("T", " ")}` : ""}
                      </span>
                    )}
                  </dd>
                </>
              )}
              <dt className="text-muted-foreground">Journals</dt>
              <dd>
                {detail.receipt.jeNo || "—"}
                {detail.receipt.absorbJeNo ? ` · absorption ${detail.receipt.absorbJeNo}` : ""}
              </dd>
            </dl>
          </div>

          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-3">Applied to</th>
                <th className="py-2 pr-3 text-right">Penalty</th>
                <th className="py-2 pr-3 text-right">Cash</th>
                <th className="py-2 pr-3 text-right">CWT</th>
                <th className="py-2 pr-3 text-right">Total applied</th>
              </tr>
            </thead>
            <tbody>
              {detail.allocations
                .filter((a) => a.kind === "invoice" || a.kind === "debit")
                .map((a, i) => (
                  <tr key={i} className="border-b">
                    <td className="py-2 pr-3">{a.label}</td>
                    <td className="py-2 pr-3 text-right">{a.penaltyCents ? money(a.penaltyCents) : "—"}</td>
                    <td className="py-2 pr-3 text-right">{money(a.principalCents - (a.cwtCents || 0) + a.penaltyCents)}</td>
                    <td className="py-2 pr-3 text-right">
                      {detail.receipt.cwtCents > 0 ? money(a.cwtCents || 0) : "—"}
                    </td>
                    <td className="py-2 pr-3 text-right">{money(a.penaltyCents + a.principalCents)}</td>
                  </tr>
                ))}
              {detail.receipt.excessCents > 0 && (
                <tr className="border-b">
                  <td className="py-2 pr-3">
                    Excess payment —{" "}
                    {detail.receipt.disposition === "refund_request"
                      ? "refund request (Refunds Payable)"
                      : detail.receipt.disposition === "other_income"
                        ? "other income"
                        : "customer advance / unapplied credit"}
                  </td>
                  <td className="py-2 pr-3 text-right">—</td>
                  <td className="py-2 pr-3 text-right">{money(detail.receipt.excessCents)}</td>
                  <td className="py-2 pr-3 text-right">—</td>
                  <td className="py-2 pr-3 text-right">{money(detail.receipt.excessCents)}</td>
                </tr>
              )}
            </tbody>
          </table>

          {detail.journals.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-semibold">Journal entries</h3>
              {detail.journals.map((j) => (
                <div key={j.jeNo} className="rounded border p-3">
                  <p className="font-medium">
                    {j.jeNo} · {j.description} · {j.status}
                  </p>
                  <table className="mt-1 w-full text-left">
                    <tbody>
                      {j.lines.map((l, i) => (
                        <tr key={i} className="border-b">
                          <td className="py-1 pr-3">
                            {l.glCode} {l.title}
                            <span className="block text-xs text-muted-foreground">{l.description}</span>
                          </td>
                          <td className="py-1 pr-3 text-right">{l.debit ? money(l.debit * 100) : ""}</td>
                          <td className="py-1 text-right">{l.credit ? money(l.credit * 100) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}

          {detail.approvals.length > 0 && (
            <div className="space-y-1">
              <h3 className="font-semibold">Approvals</h3>
              {detail.approvals.map((a) => (
                <p key={a.id} className="text-muted-foreground">
                  {a.kind} · {a.status}
                  {a.jeNo ? ` · JE ${a.jeNo}` : ""} — {a.reason}
                </p>
              ))}
            </div>
          )}

          <div className="space-y-1">
            <h3 className="font-semibold">History</h3>
            {detail.history.map((h, i) => (
              <p key={i} className="text-muted-foreground">
                {h.at} · {h.action} · {h.actorName}
              </p>
            ))}
            {!detail.history.length && <p className="text-muted-foreground">No history recorded.</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {canVerify(detail.receipt) && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void act("verify-2307", { crNo: detail.receipt.crNo }, "Form 2307 marked Verified.")
                }
              >
                Mark 2307 verified
              </Button>
            )}
            {detail.receipt.status === "Posted" && (
              <>
                <input
                  aria-label="Void reason"
                  className="w-64 rounded border p-2"
                  value={voidReason}
                  maxLength={500}
                  placeholder="Void reason (required)"
                  onChange={(e) => setVoidReason(e.target.value)}
                />
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy || !voidReason.trim()}
                  onClick={() =>
                    void act(
                      "request-void",
                      { crNo: detail.receipt.crNo, reason: voidReason.trim() },
                      "Void request sent to Approvals.",
                    )
                  }
                >
                  Request void
                </Button>
              </>
            )}
            {detail.receipt.status === "Void Pending" && (
              <Link className="rounded-md border px-3 py-1.5" href="/fm/collection-and-receivables/approvals">
                In Approvals →
              </Link>
            )}
          </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!printCr} onOpenChange={(open) => { if (!open) setPrintCr(null); }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Collection Receipt {printCr}</DialogTitle>
          </DialogHeader>
          {printCr && (
            <iframe
              title="Receipt preview"
              src={`${API}receipts/${printCr}/print`}
              className="h-[68vh] w-full rounded border"
            />
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPrintCr(null)}>
              Close
            </Button>
            {printCr && (
              <a
                className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground"
                href={`${API}receipts/${printCr}/print`}
                target="_blank"
                rel="noreferrer"
                download={`${printCr}.pdf`}
              >
                Download PDF
              </a>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
