"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PolicyChoiceSelect } from "./components/PolicyChoiceSelect";
import { getPolicy, getPolicyHistory, getPolicyReadiness, savePolicy, PolicyError } from "./providers/policies.api";
import type { ListingFeeTreatment, PolicyChoice, PolicyDetail, PolicyHistoryPage } from "./types";

const HISTORY_PAGE_SIZE = 10;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LISTING_FEE_TREATMENTS: { value: ListingFeeTreatment; label: string }[] = [
  { value: "CONTRA_REVENUE", label: "Contra-revenue (reduce sales)" },
  { value: "DISTINCT_SERVICE_EXPENSE", label: "Distinct service expense" },
];

type ParsedRate = { value: number | null; error?: undefined } | { value?: undefined; error: string };

function unavailableChoice(id: number | null, kind: "branch" | "account"): PolicyChoice | null {
  if (id === null) return null;
  return {
    id,
    code: "",
    name: kind === "branch" ? `Unavailable branch #${id}` : `Unavailable account #${id}`,
    status: "INELIGIBLE",
    classification: "",
    eligible: false,
    reason: kind === "branch" ? "Saved branch could not be resolved." : "Saved account could not be resolved.",
  };
}

function rateInput(value: number | null | undefined) {
  if (value === null || value === undefined) return "";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? String(parsed) : "";
}

function parseRate(raw: string, label: string, maximum: number): ParsedRate {
  const value = raw.trim();
  if (!value) return { value: null };
  if (!/^\d{1,3}(?:\.\d{1,6})?$/.test(value)) {
    return { error: `Enter ${label} from 0 to ${maximum} with up to 6 decimal places.` };
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > maximum) {
    return { error: `Enter ${label} from 0 to ${maximum} with up to 6 decimal places.` };
  }
  return { value: parsed };
}

function formatManilaDateTime(value: string | null | undefined) {
  if (!value) return "Not recorded";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return value;
  const [, year, month, day, hour, minute, second = "00"] = match;
  const hours = Number(hour);
  const suffix = hours >= 12 ? "PM" : "AM";
  const displayHour = hours % 12 || 12;
  return `${MONTHS[Number(month) - 1]} ${Number(day)}, ${year}, ${displayHour}:${minute}:${second} ${suffix} PHT`;
}

function formatRateValue(value: number | null | undefined) {
  if (value === null || value === undefined) return "Not set";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? `${parsed}%` : "Not set";
}

function actionLabel(action: string) {
  return action === "POLICY_UPDATED" ? "Policy updated" : action.replaceAll("_", " ").toLowerCase();
}

export default function PoliciesModule() {
  const [policy, setPolicy] = useState<PolicyDetail | null>(null);
  const [warehouse, setWarehouse] = useState<PolicyChoice | null>(null);
  const [source, setSource] = useState<PolicyChoice | null>(null);
  const [destination, setDestination] = useState<PolicyChoice | null>(null);
  const [vatRate, setVatRate] = useState("");
  const [ewtRate, setEwtRate] = useState("");
  const [treatment, setTreatment] = useState<"" | ListingFeeTreatment>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PolicyError | null>(null);
  const [notice, setNotice] = useState("");
  const [historyPage, setHistoryPage] = useState(1);
  const [history, setHistory] = useState<PolicyHistoryPage | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);

  const accept = useCallback((data: PolicyDetail) => {
    setPolicy(data);
    setWarehouse(data.warehouse ?? unavailableChoice(data.warehouseBranchId, "branch"));
    setSource(data.warehouseAccount ?? unavailableChoice(data.warehouseAccountId, "account"));
    setDestination(data.consignmentAccount ?? unavailableChoice(data.consignmentAccountId, "account"));
    setVatRate(rateInput(data.vatRate));
    setEwtRate(rateInput(data.ewtRate));
    setTreatment(data.defaultListingFeeTreatment ?? "");
  }, []);

  const fail = useCallback((cause: unknown) => {
    setError(cause instanceof PolicyError
      ? cause
      : new PolicyError("Unable to reach the service. Reload settings before saving again.", 503));
  }, []);

  const reload = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      accept(await getPolicy());
      setHistoryPage(1);
      setHistoryRevision(current => current + 1);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  }, [accept, fail]);

  useEffect(() => {
    let active = true;
    getPolicy()
      .then(data => { if (active) accept(data); })
      .catch(cause => { if (active) fail(cause); });
    return () => { active = false; };
  }, [accept, fail]);

  useEffect(() => {
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError("");
    getPolicyHistory(historyPage, HISTORY_PAGE_SIZE, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setHistory(data);
        setHistoryLoading(false);
      })
      .catch(cause => {
        if (controller.signal.aborted) return;
        setHistoryError(cause instanceof Error ? cause.message : "Unable to load policy history.");
        setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [historyPage, historyRevision]);

  const denied = error?.status === 401 || error?.status === 403;
  const fieldErrors = error?.fieldErrors ?? {};

  const save = async () => {
    if (!policy || busy) return;
    setNotice("");
    const vat = parseRate(vatRate, "VAT rate", 100);
    const ewt = parseRate(ewtRate, "EWT rate", 25);
    const errors: Record<string, string> = {};
    if (vat.error) errors.vatRate = vat.error;
    if (ewt.error) errors.ewtRate = ewt.error;
    if (Object.keys(errors).length) {
      setError(new PolicyError("Check the highlighted fields.", 400, errors));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await savePolicy({
        version: policy.version,
        warehouseBranchId: warehouse?.id ?? null,
        warehouseAccountId: source?.id ?? null,
        consignmentAccountId: destination?.id ?? null,
        vatRate: vat.value ?? null,
        ewtRate: ewt.value ?? null,
        defaultListingFeeTreatment: treatment || null,
      });
      setHistoryPage(1);
      setHistoryRevision(current => current + 1);
      try {
        const fresh = await getPolicy();
        accept(fresh);
        if (fresh.version !== saved.version) {
          setError(new PolicyError("The policy changed again after your save. Reload to review the latest settings.", 409));
        } else {
          setNotice("Policy saved. Readiness below reflects the saved settings.");
        }
      } catch {
        setError(new PolicyError("Save succeeded, but the settings could not be refreshed. Reload before editing.", 503));
      }
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const readiness = await getPolicyReadiness();
      setPolicy(current => current ? { ...current, readiness } : current);
      setNotice("Readiness checked against saved settings. Save edited selections before checking again.");
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  return <main className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Policies</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Configure approved tax rates, listing-fee treatment, warehouse and inventory mappings. Incomplete settings can be saved; readiness lists what still blocks posting.
        </p>
      </div>
      <Button variant="outline" disabled={busy} onClick={() => void reload()}>Reload settings</Button>
    </div>

    {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
      {denied ? "You do not have access to Policies." : error.message}
    </p>}
    {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-sm text-emerald-900">{notice}</p>}
    {!policy && !error && <p role="status" className="text-sm text-muted-foreground">Loading settings...</p>}

    {policy && !denied && <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(22rem,0.85fr)]">
      <div className="space-y-5">
        <section className="space-y-4 rounded-xl border bg-card p-4">
          <div>
            <h2 className="font-semibold">Warehouse and inventory mappings</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Shipment posting uses the source warehouse and two distinct balance-sheet Current Assets accounts.</p>
          </div>
          <PolicyChoiceSelect label="Source warehouse" kind="branches" selected={warehouse} disabled={busy} error={fieldErrors.warehouseBranchId} onSelect={setWarehouse} />
          <PolicyChoiceSelect label="Warehouse inventory account (credit)" kind="accounts" selected={source} disabled={busy} error={fieldErrors.warehouseAccountId} onSelect={setSource} />
          <PolicyChoiceSelect label="Inventory on consignment account (debit)" kind="accounts" selected={destination} disabled={busy} error={fieldErrors.consignmentAccountId} onSelect={setDestination} />
        </section>

        <section className="space-y-4 rounded-xl border bg-card p-4">
          <div>
            <h2 className="font-semibold">Tax and listing fee defaults</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Leave a field blank until Finance and Tax approve it. Missing values stay visible as readiness blockers.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="policy-vat-rate" className="block text-sm font-medium">VAT rate (%)</label>
              <Input id="policy-vat-rate" inputMode="decimal" placeholder="Not set" value={vatRate} disabled={busy}
                aria-invalid={Boolean(fieldErrors.vatRate)} aria-describedby={fieldErrors.vatRate ? "policy-vat-rate-error" : undefined}
                onChange={event => {
                  setVatRate(event.target.value);
                  if (error?.fieldErrors.vatRate) setError(null);
                }} />
              {fieldErrors.vatRate && <p id="policy-vat-rate-error" role="alert" className="text-sm text-destructive">{fieldErrors.vatRate}</p>}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="policy-ewt-rate" className="block text-sm font-medium">EWT rate (%)</label>
              <Input id="policy-ewt-rate" inputMode="decimal" placeholder="Not set" value={ewtRate} disabled={busy}
                aria-invalid={Boolean(fieldErrors.ewtRate)} aria-describedby={fieldErrors.ewtRate ? "policy-ewt-rate-error" : undefined}
                onChange={event => {
                  setEwtRate(event.target.value);
                  if (error?.fieldErrors.ewtRate) setError(null);
                }} />
              {fieldErrors.ewtRate && <p id="policy-ewt-rate-error" role="alert" className="text-sm text-destructive">{fieldErrors.ewtRate}</p>}
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="policy-listing-fee-treatment" className="block text-sm font-medium">Default listing fee treatment</label>
            <select id="policy-listing-fee-treatment" value={treatment} disabled={busy}
              aria-invalid={Boolean(fieldErrors.defaultListingFeeTreatment)}
              aria-describedby={fieldErrors.defaultListingFeeTreatment ? "policy-listing-fee-treatment-error" : undefined}
              onChange={event => {
                setTreatment(event.target.value as "" | ListingFeeTreatment);
                if (error?.fieldErrors.defaultListingFeeTreatment) setError(null);
              }}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm">
              <option value="">Not set</option>
              {LISTING_FEE_TREATMENTS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            {fieldErrors.defaultListingFeeTreatment && <p id="policy-listing-fee-treatment-error" role="alert" className="text-sm text-destructive">{fieldErrors.defaultListingFeeTreatment}</p>}
          </div>
        </section>

        <section className="space-y-2 rounded-xl border bg-card p-4">
          <h2 className="font-semibold">Valuation: Product master provisional</h2>
          <p className="text-sm text-muted-foreground">
            The valuation source and method still await Finance and Accounting approval. Saving policy settings does not approve valuation, and readiness stays blocked until that contract is recorded.
          </p>
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy || error?.status === 409 || error?.status === 503} onClick={() => void save()}>Save policy</Button>
          <Button variant="outline" disabled={busy} onClick={() => void check()}>Check policy readiness</Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Version {policy.version} | Updated by {policy.updatedBy ?? "Not recorded"} | {formatManilaDateTime(policy.updatedAt)}
        </p>
      </div>

      <div className="space-y-5">
        <section aria-label="Policy readiness" className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Policy readiness</h2>
            <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${policy.readiness.ready ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
              {policy.readiness.ready ? "Ready" : "Blocked"}
            </span>
          </div>
          {policy.readiness.ready
            ? <p className="text-sm text-muted-foreground">All required policy settings are configured.</p>
            : <>
              <p className="text-sm text-muted-foreground">{policy.readiness.blockers.length} requirement{policy.readiness.blockers.length === 1 ? "" : "s"} must be resolved before posting.</p>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {policy.readiness.blockers.map(blocker => <li key={blocker.code + blocker.field}>{blocker.message}</li>)}
              </ul>
            </>}
          <p className="text-xs text-muted-foreground">
            Saved values: VAT {formatRateValue(policy.vatRate)} · EWT {formatRateValue(policy.ewtRate)}
          </p>
        </section>

        <section aria-label="Policy change history" className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Change history</h2>
            <Button type="button" variant="outline" size="sm" disabled={historyLoading} onClick={() => setHistoryRevision(current => current + 1)}>
              Refresh history
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Newest first. Each policy save records the actor, Manila timestamp, version, and changed values.</p>
          {historyError && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 text-sm text-destructive">{historyError}</p>}
          {historyLoading && !history && <p role="status" className="text-sm text-muted-foreground">Loading history...</p>}
          {history && history.items.length === 0 && <p className="text-sm text-muted-foreground">No policy changes have been recorded.</p>}
          {history && history.items.length > 0 && <ol className="space-y-3">
            {history.items.map(entry => <li key={entry.id} className="rounded-lg border bg-muted/20 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">{actionLabel(entry.action)}</p>
                  <p className="text-xs text-muted-foreground">
                    {entry.actorName || (entry.actorId ? `User ${entry.actorId}` : "System")} · {formatManilaDateTime(entry.occurredAt)}
                  </p>
                </div>
                {entry.version !== null && <span className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px]">v{entry.version}</span>}
              </div>
              {entry.changes.length > 0
                ? <dl className="mt-2 space-y-1.5 border-t pt-2 text-xs">
                  {entry.changes.map(change => <div key={change.field} className="grid gap-0.5 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
                    <dt className="text-muted-foreground">{change.label}</dt>
                    <dd className="min-w-0 break-words">{change.before} → {change.after}</dd>
                  </div>)}
                </dl>
                : <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">Snapshot recorded; no display-field changes were detected.</p>}
            </li>)}
          </ol>}
          {history && history.total > history.pageSize && <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <Button type="button" size="sm" variant="outline" disabled={history.page <= 1 || historyLoading} onClick={() => setHistoryPage(current => Math.max(1, current - 1))}>Previous history page</Button>
            <span>Page {history.page} of {Math.max(1, Math.ceil(history.total / history.pageSize))}</span>
            <Button type="button" size="sm" variant="outline" disabled={!history.hasMore || historyLoading} onClick={() => setHistoryPage(current => current + 1)}>Next history page</Button>
          </div>}
        </section>
      </div>
    </div>}
  </main>;
}
