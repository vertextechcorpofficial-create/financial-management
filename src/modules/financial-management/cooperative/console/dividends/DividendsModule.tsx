"use client";

import { useState, type FormEvent } from "react";
import { Landmark, PieChart, Scale, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CooperativePageHero } from "../../components/CooperativePageHero";
import { MetricCard } from "../../members/components";
import { peso } from "../../members/format";
import { centsToAmount } from "../../loans/loan-schedule";
import { fieldErrorsFrom, MemberApiError, memberFetch, newRequestKey } from "../../members/client";
import { Panel, StatusChip } from "../components/ui";
import { dividendStatusLabel } from "../../status-labels";
import { reportManilaTime } from "../reports/report-dates";
import { calculateDividendPreview, readDividendAllocation } from "./allocation";
import { dividendIsEditable } from "./workflow";
import { DividendBasisPanel } from "./DividendBasisPanel";
import { DividendPostingDetails, DividendPostingDialog } from "./DividendPostingDialog";
import { DividendPools } from "./DividendPools";
import { dividendActionDetails, dividendInputs, type DividendBasis, type DividendInputs, type DividendPostedRun, type DividendWorkflow, type DividendYear } from "./types";
import { useDividendRead } from "./useDividendRead";

const empty: DividendInputs = { netSurplus: "", reservePercent: "", educationPercent: "", savingsSharePercent: "" };

function cleanSurplus(value: string) {
  const plain = value.replace(/,/g, "").replace(/[^\d.]/g, "");
  if (!plain) return "";
  const [whole = "", ...fraction] = plain.split(".");
  return `${(whole || "0").slice(0, 10)}${fraction.length ? "." + fraction.join("").slice(0, 2) : ""}`;
}

function formatSurplus(value: string) {
  const cleaned = cleanSurplus(value);
  if (!cleaned) return "";
  const [whole, fraction = ""] = cleaned.split(".");
  return `${Number(whole || "0").toLocaleString("en-US")}.${(fraction + "00").slice(0, 2)}`;
}

const fields = [
  ["netSurplus", "Net operating surplus (₱)"],
  ["reservePercent", "Reserve fund (%)"],
  ["educationPercent", "Education & training fund (%)"],
  ["savingsSharePercent", "Share for interest on savings (%)"],
] as const;
type Feedback = { message: string; error?: boolean; conflict?: boolean };

export default function DividendsModule({ currentYear }: { currentYear: number }) {
  const [year, setYear] = useState(String(currentYear));
  const [yearInput, setYearInput] = useState(year);
  const [yearError, setYearError] = useState("");
  const [edits, setEdits] = useState<Partial<DividendInputs>>({});
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof DividendInputs, string>>>({});
  const [feedback, setFeedback] = useState<Feedback>();
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const endpoint = `/api/fm/cooperative/year-end-dividends/${year}`;
  const result = useDividendRead<DividendYear>(endpoint);
  const posted = result.data?.posted;
  const workflow = result.data?.workflow;
  const status = posted ? "POSTED" as const : workflow?.status ?? "DRAFT" as const;
  const basis = useDividendRead<DividendBasis>(result.data && !posted ? endpoint + "/basis" : null);
  const draft = result.data?.draft;
  const saved = draft && !workflow?.resetValues
    ? { ...draft.values, netSurplus: formatSurplus(draft.values.netSurplus) } : empty;
  const values = { ...saved, ...edits };
  const normalized = { ...values, netSurplus: cleanSurplus(values.netSurplus) };
  const savedNormalized = { ...saved, netSurplus: cleanSurplus(saved.netSurplus) };
  const parsed = dividendInputs.safeParse(normalized);
  const dirty = fields.some(([key]) => normalized[key] !== savedNormalized[key]);
  const editable = !posted && dividendIsEditable(status) && Boolean(result.data) && !result.loading && !result.error && !saving && !submitting;
  const canSubmit = editable && Boolean(draft) && !dirty && parsed.success && !saving && !submitting;
  const preview = posted ? readDividendAllocation(posted.allocation) :
    !result.loading && !result.error && !basis.loading && !basis.error && basis.data && parsed.success
      ? calculateDividendPreview(parsed.data, basis.data) : undefined;
  const pending = result.error ? "Retry loading the draft to preview allocations." :
    basis.error ? "Retry loading the posted member data to preview allocations." :
    result.loading || basis.loading ? "Loading data for the allocation preview…" :
    "Enter valid reviewed values to preview allocations.";
  const previewDetail = result.loading || basis.loading ? "Loading allocation preview…" :
    result.error || basis.error ? "Preview unavailable" : posted ? "Posted allocation" : "Draft preview";
  const cardPending = result.loading || basis.loading ? "Loading preview…" :
    result.error || basis.error ? "Preview unavailable" : "Enter valid values to preview";
  const formatPeso = (value: bigint) => peso(centsToAmount(value));
  const totals = preview ? {
    netSurplus: formatPeso(preview.netSurplus),
    distributable: formatPeso(preview.distributable),
    allocated: formatPeso(preview.savings.allocated + preview.patronage.allocated),
    undividedSurplus: formatPeso(preview.undividedSurplus),
  } : null;
  const previewLoading = result.loading || basis.loading;

  function openYear(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = yearInput.trim();
    if (!/^[1-9]\d{3}$/.test(next) || Number(next) > currentYear) {
      setYearError("Choose the current Manila year or an earlier calendar year.");
      return;
    }
    setYearError("");
    if (next === year || saving || submitting) return;
    if (dirty && !window.confirm("Discard unsaved changes and open another year?")) return;
    setEdits({});
    setFieldErrors({});
    setFeedback(undefined);
    setYear(next);
    result.reload();
    basis.reload();
  }

  function openPosted(run: DividendPostedRun) {
    setEdits({});
    setFeedback(undefined);
    result.replace({
      draft: run.draft, posted: run, postingAvailable: true,
      workflow: { status: "POSTED", approval: null, resetValues: false },
    });
  }

  async function submitForApproval() {
    if (!draft || !canSubmit) return;
    setSubmitting(true);
    setFeedback(undefined);
    try {
      await memberFetch(`${endpoint}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: draft.revision, requestKey: newRequestKey() }),
      });
      setFeedback({ message: "Submitted for approval." });
      result.reload();
    } catch (error) {
      setFeedback({
        message: error instanceof Error ? error.message : "The allocation could not be submitted.",
        error: true,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || feedback?.conflict) return;
    if (!parsed.success) {
      setFieldErrors(Object.fromEntries(parsed.error.issues.map(issue => [issue.path[0], issue.message])));
      setFeedback({ message: "Check the highlighted fields.", error: true });
      return;
    }
    setSaving(true);
    setFeedback(undefined);
    setFieldErrors({});
    try {
      result.replace(await memberFetch<DividendYear>(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...parsed.data, expectedRevision: draft?.revision ?? 0 }),
      }));
      setEdits({});
      setFeedback({ message: "Draft saved." });
    } catch (error) {
      const detail = dividendActionDetails.safeParse(error instanceof MemberApiError ? error.payload?.details : null);
      if (detail.success && detail.data.run) {
        openPosted(detail.data.run);
        return;
      }
      setFieldErrors(fieldErrorsFrom(error));
      setFeedback({
        message: error instanceof Error ? error.message : "The draft could not be saved. Try again.",
        error: true, conflict: error instanceof MemberApiError && error.payload?.code === "DIVIDEND_DRAFT_CHANGED",
      });
    } finally {
      setSaving(false);
    }
  }

  return <main className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
    <CooperativePageHero
      icon={PieChart}
      title="Year-end dividends"
      description="Save the reviewed surplus, verify the member basis, and post the annual savings and patronage credits."
      actions={<div className="w-full space-y-2 sm:w-auto">
        <form onSubmit={openYear} className="w-full space-y-1 sm:w-auto" noValidate>
          <label htmlFor="dividend-year" className="block text-[11px] font-medium text-muted-foreground">Year</label>
          <div className="flex items-center gap-2">
            <Input id="dividend-year" inputMode="numeric" maxLength={4} value={yearInput} disabled={saving}
              onChange={event => { setYearInput(event.target.value); setYearError(""); }}
              aria-invalid={Boolean(yearError)} aria-describedby={yearError ? "dividend-year-error" : undefined} className="h-9 w-24" />
            <Button type="submit" variant="outline" className="h-9" disabled={saving}>Open year</Button>
          </div>
          {yearError && <p id="dividend-year-error" role="alert" className="text-sm text-destructive">{yearError}</p>}
        </form>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <Button type="button" variant="outline" className="h-9" disabled={!draft && !posted}
            onClick={() => window.open(`${endpoint}/print`, "_blank", "noopener,noreferrer")}>
            Print report
          </Button>
          <Button type="button" variant="outline" className="h-9" disabled={result.loading}
            onClick={() => { result.reload(); basis.reload(); }}>
            Refresh
          </Button>
        </div>
      </div>}
    />

    {!posted && workflow && workflow.status !== "DRAFT" && (
      <WorkflowNotice workflow={workflow} canPost={Boolean(result.data?.postingAvailable) && Number(year) < currentYear} />
    )}

    {previewLoading && !totals ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-28 animate-pulse rounded-xl border bg-muted/30" />)}
    </div> : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <MetricCard icon={PieChart} label="Net surplus" value={totals?.netSurplus ?? "—"} detail={totals ? previewDetail : cardPending} tone="emerald" />
      <MetricCard icon={Landmark} label="Distributable" value={totals?.distributable ?? "—"} detail={totals ? "After reserve and education funds" : cardPending} tone="sky" />
      <MetricCard icon={Wallet} label="Allocated" value={totals?.allocated ?? "—"} detail={totals ? "Savings interest + patronage refund" : cardPending} tone="amber" />
      <MetricCard icon={Scale} label="Undivided surplus" value={totals?.undividedSurplus ?? "—"} detail={totals ? "Retained in the Cooperative" : cardPending} tone="slate" />
    </div>}

    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Panel
        title="Allocation"
        description="Review the surplus split and save the draft before posting."
        actions={<StatusChip status={status} label={dividendStatusLabel(status)} />}
      >
        {result.loading && <p role="status" className="mb-3 text-sm text-muted-foreground">Loading draft…</p>}
        {result.error && <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{result.error}</span>
          <Button type="button" variant="outline" size="sm" onClick={result.reload}>Retry draft</Button>
        </div>}
        {result.data && <form onSubmit={save} className="space-y-3" noValidate>
          {draft && <p className="text-sm text-muted-foreground">
            Revision {draft.revision} · Saved by {draft.savedBy} · {reportManilaTime(draft.savedAt)} PHT
          </p>}
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([key, label]) => {
              const error = fieldErrors[key];
              return <div key={key} className="space-y-1.5">
                <label htmlFor={`dividend-${key}`} className="block text-sm font-medium">{label}</label>
                <Input id={`dividend-${key}`} inputMode="decimal" value={values[key]} disabled={!editable}
                  placeholder={key === "netSurplus" ? "0.00" : undefined}
                  maxLength={key === "netSurplus" ? 17 : undefined}
                  aria-invalid={Boolean(error)} aria-describedby={error ? `dividend-${key}-error` : undefined}
                  onChange={event => {
                    const value = key === "netSurplus" ? cleanSurplus(event.target.value) : event.target.value;
                    setEdits(previous => {
                      const next = { ...previous };
                      const savedValue = key === "netSurplus" ? cleanSurplus(saved[key]) : saved[key];
                      if (value === savedValue) delete next[key];
                      else next[key] = value;
                      return next;
                    });
                    setFieldErrors(previous => ({ ...previous, [key]: undefined }));
                    setFeedback(previous => previous?.conflict ? previous : undefined);
                  }}
                  onBlur={key === "netSurplus" ? event => {
                    const formatted = formatSurplus(event.target.value);
                    setEdits(previous => {
                      const next = { ...previous };
                      if (cleanSurplus(formatted) === cleanSurplus(saved[key])) delete next[key];
                      else next[key] = formatted;
                      return next;
                    });
                  } : undefined} />
                {error && <span id={`dividend-${key}-error`} className="block text-sm text-destructive">{error}</span>}
              </div>;
            })}
          </div>
          <p className="text-sm text-muted-foreground">The savings share applies to the surplus after the reserve and education funds.</p>
          {!posted && <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={!editable || feedback?.conflict}>{saving ? "Saving…" : "Save draft"}</Button>
            <Button type="button" variant="outline" disabled={!canSubmit} onClick={() => void submitForApproval()}>
              {submitting ? "Submitting…" : "Submit for approval"}
            </Button>
            {editable && dirty && <span className="text-xs text-muted-foreground">Save the draft before submitting.</span>}
            {feedback && <span role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
              {feedback.message}
            </span>}
            {feedback?.conflict && <Button type="button" variant="outline" onClick={() => {
              result.reload();
              setFeedback(undefined);
            }}>Load latest draft</Button>}
          </div>}
        </form>}
      </Panel>
      <DividendPools preview={preview} pending={pending} unsaved={dirty} revision={draft?.revision} posted={Boolean(posted)} />
    </div>

    <DividendBasisPanel key={year} data={posted?.basis ?? basis.data} loading={result.loading || basis.loading}
      error={basis.error} onRefresh={!posted && result.data ? basis.reload : undefined} preview={preview}
      actions={!posted && status === "APPROVED" && result.data?.postingAvailable && Number(year) < currentYear && <DividendPostingDialog key={year}
        endpoint={endpoint} disabled={!draft || dirty || Boolean(feedback?.conflict)}
        reloadYear={result.reload} onPosted={openPosted} />} />
    {posted && <Panel title={posted.reference}
      description={`Posted by ${posted.postedBy} · ${reportManilaTime(posted.postedAt)} PHT`}>
      <DividendPostingDetails preview={posted} journals={posted.journals} />
    </Panel>}
  </main>;
}

function WorkflowNotice({ workflow, canPost }: { workflow: DividendWorkflow; canPost: boolean }) {
  const approval = workflow.approval;
  if (!approval || workflow.status === "DRAFT" || workflow.status === "POSTED") return null;
  const actor = approval.decidedByName ?? approval.submittedByName;
  const when = reportManilaTime(approval.decidedAt ?? approval.submittedAt);
  const reason = approval.reason ? ` Reason: ${approval.reason}` : "";
  const tone = workflow.status === "REJECTED"
    ? "border-rose-200 bg-rose-50/70 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200"
    : workflow.status === "APPROVED"
      ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
      : workflow.status === "REVISION"
        ? "border-amber-300 bg-amber-50/70 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        : "border-sky-200 bg-sky-50/70 text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200";
  const message = workflow.status === "PENDING"
    ? `Submitted by ${actor} · ${when} PHT. Waiting for approval in Approvals.`
    : workflow.status === "APPROVED"
      ? `Approved by ${actor} · ${when} PHT. ${canPost ? "Posting is available." : "Posting opens after the calendar year ends."}${reason}`
      : workflow.status === "REJECTED"
        ? `Rejected by ${actor} · ${when} PHT. Enter the allocation again and resubmit.${reason}`
        : `Revision requested by ${actor} · ${when} PHT. Fields are unlocked for editing.${reason}`;
  return <div role="status" className={`rounded-xl border p-3 text-sm ${tone}`}>{message}</div>;
}
