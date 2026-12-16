"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { consignmentRequestId } from "@/modules/financial-management/consignment/utils/request-id";
import { RequestEmployeePicker } from "./components/RequestEmployeePicker";
import { RequestSection } from "./components/RequestReview";
import { enrollmentEvidenceKinds, type AgencyChoice, type EmployeeChoice } from "./components/types-requests";
import { declineAgency, enrollExisting, EnrollmentApiError, enrollRequest, previewExisting, priorLoans, resubmitEnrollment } from "./api";
import { deductionMonthLabel, deductionMonths, unusualReference } from "./rules";
import { requiredEnrollmentEvidence } from "./verification-rules";
import type { EnrollmentDetail, EnrollmentOutcome, EnrollmentTerms, ExistingLoanReview, PriorLoan } from "./types";

function Field({ label, required, error, hint, children }: {
  label: string; required?: boolean; error?: string; hint?: string; children: ReactNode;
}) {
  return <label className="block min-w-0 space-y-1 text-sm">
    <span className="block font-medium">{label}{required && <span aria-hidden="true" className="text-destructive"> *</span>}</span>
    {children}
    {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    {error && <span className="block text-xs text-destructive">{error}</span>}
  </label>;
}

export function EnrollmentEditor({ record, agencies, openMonth, canOpenSetup, onBack, onReload, refreshMonth, onSaved, transferEmployee }: {
  record?: EnrollmentDetail;
  transferEmployee?: EmployeeChoice;
  agencies: AgencyChoice[];
  openMonth: string | null;
  canOpenSetup?: boolean;
  onBack: () => void;
  onReload: () => void;
  refreshMonth: () => void;
  onSaved: (result: EnrollmentOutcome) => void;
}) {
  const filed = record?.request.form;
  const saved = record?.enrollment;
  const correcting = record?.status === "RETURNED";
  const [employee, setEmployee] = useState<EmployeeChoice | null>(transferEmployee ?? null);
  const [selectedAgency, setSelectedAgency] = useState("");
  const [program, setProgram] = useState(record?.program ?? "");
  const [transfer, setTransfer] = useState(!!transferEmployee);
  const [fields, setFields] = useState({
    agencyReference: saved?.agencyReference ?? filed?.agencyReference ?? "",
    originalPrincipal: saved?.originalPrincipal ?? "", monthlyAmortization: saved?.monthlyAmortization ?? "",
    installmentCount: saved?.installmentCount.toString() ?? "", installmentsPaid: saved?.installmentsPaid.toString() ?? "",
    firstDeductionMonth: saved?.firstDeductionMonth ?? "",
    priorLoanId: (saved ? saved.priorLoanId : filed?.renewalLoanId)?.toString() ?? "", referenceConfirmed: saved?.referenceConfirmed ?? false,
  });
  const [showDecline, setShowDecline] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<"enroll" | "decline" | "review" | null>(null);
  const [error, setError] = useState<{ message: string; status?: number; fields?: Record<string, string> } | null>(null);
  const [prior, setPrior] = useState<{ key: string; items?: PriorLoan[]; supported?: boolean; error?: string }>();
  const [priorAttempt, retryPrior] = useState(0);
  const [review, setReview] = useState<{ payload: string; result: ExistingLoanReview } | null>(null);
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const agencyId = filed?.agencyId ?? Number(selectedAgency);
  const employeeId = filed?.employeeId ?? employee?.id;
  const agency = agencies.find(item => item.id === agencyId);
  const programPolicy = agency?.programPolicies.find(row => row.program === program);
  const lookupKey = employeeId + ":" + agencyId + ":" + priorAttempt;
  const choices = prior?.key === lookupKey ? prior : undefined;
  const months = deductionMonths(openMonth);
  const unusual = agency && unusualReference(agency.shortCode, fields.agencyReference);
  const errors = error?.fields;
  const terms: EnrollmentTerms = {
    ...fields, installmentCount: Number(fields.installmentCount), installmentsPaid: Number(fields.installmentsPaid),
    priorLoanId: fields.priorLoanId ? Number(fields.priorLoanId) : null,
  };
  const existing = { ...terms, employeeId: employeeId ?? 0, agencyId, program, transfer };
  const identity = JSON.stringify(existing);
  const reviewed = review?.payload === identity ? review.result : null;
  const requiredEvidence = requiredEnrollmentEvidence({
    origin: saved?.origin ?? (record ? "REQUEST" : transfer ? "TRANSFER" : "EXISTING"),
    installmentsPaid: terms.installmentsPaid, priorLoanId: terms.priorLoanId,
  }, filed?.applicationType === "RENEWAL");
  const step = record ? 2 : reviewed ? 3 : pending === "review" ? 2 : 1;

  useEffect(() => {
    if (!employeeId || !agencyId) return;
    const controller = new AbortController();
    priorLoans(employeeId, agencyId, controller.signal).then(result => {
      if (!controller.signal.aborted) setPrior({ key: lookupKey, ...result });
    }).catch(cause => {
      if (!controller.signal.aborted) setPrior({ key: lookupKey, error: cause instanceof Error ? cause.message : "Could not load prior loans." });
    });
    return () => controller.abort();
  }, [employeeId, agencyId, lookupKey]);

  function change<K extends keyof typeof fields>(name: K, value: typeof fields[K]) {
    setFields(current => ({ ...current, [name]: value, ...(name === "agencyReference" ? { referenceConfirmed: false } : {}) }));
    setError(null);
  }

  function showError(cause: unknown) {
    if (cause instanceof EnrollmentApiError) {
      setError({ message: cause.message, fields: cause.fieldErrors, status: cause.status });
      if (cause.fieldErrors?.firstDeductionMonth) refreshMonth();
      if (cause.status === 409 && !record) setReview(null);
      toast.error(cause.message, cause.status === 409 && record && !cause.fieldErrors?.agencyReference
        ? { action: { label: "Reload request", onClick: onReload } } : undefined);
    } else {
      const message = "The enrollment service could not complete the request. Try again.";
      setError({ message });
      toast.error(message);
    }
  }

  async function save(action: "enroll" | "decline", payload: object, send: (key: string) => Promise<EnrollmentOutcome>) {
    if (pending) return;
    const key = JSON.stringify({ action, payload });
    if (attempt.current?.payload !== key) attempt.current = { payload: key, key: consignmentRequestId() };
    setPending(action);
    setError(null);
    try {
      onSaved(await send(attempt.current.key));
    } catch (cause) {
      showError(cause);
    } finally {
      setPending(null);
    }
  }

  async function submitExisting() {
    if (pending) return;
    setPending("review");
    setError(null);
    try {
      const result = await previewExisting(existing);
      setReview({ payload: identity, result });
      setPending("enroll");
      const payload = { ...existing, token: result.token };
      const key = JSON.stringify({ action: "enroll", payload });
      if (attempt.current?.payload !== key) attempt.current = { payload: key, key: consignmentRequestId() };
      onSaved(await enrollExisting(existing, attempt.current.key, result.token));
    } catch (cause) {
      showError(cause);
    } finally {
      setPending(null);
    }
  }

  // Mirrors the server's required set so the primary action can be gated before any
  // request is made. Keys match the API field errors, so messages render identically.
  // Employee, agency, and program are only editable on a brand-new enrollment; when an
  // existing record supplies them, holding them against local state would dead-end the form.
  const missingRequired = (() => {
    const found: string[] = [];
    if (!record) {
      if (!employeeId) found.push("employeeId");
      if (!agencyId) found.push("agencyId");
      if (!program.trim()) found.push("program");
    }
    if (!fields.agencyReference.trim()) found.push("agencyReference");
    if (!fields.originalPrincipal.trim()) found.push("originalPrincipal");
    if (!fields.monthlyAmortization.trim()) found.push("monthlyAmortization");
    if (!fields.installmentCount.trim()) found.push("installmentCount");
    if (!fields.firstDeductionMonth) found.push("firstDeductionMonth");
    if (filed?.applicationType === "RENEWAL" && !fields.priorLoanId) found.push("priorLoanId");
    return found;
  })();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (record && correcting) {
      void save("enroll", terms, key => resubmitEnrollment(record, terms, key));
    } else if (record) {
      void save("enroll", terms, key => enrollRequest(record, terms, key));
    } else {
      void submitExisting();
    }
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button type="button" variant="ghost" disabled={Boolean(pending)} onClick={onBack}>{correcting ? "Back to saved enrollment" : "Back to enrollment"}</Button>
      {record?.status === "APPROVED" && <Button type="button" variant="outline" disabled={Boolean(pending)} aria-expanded={showDecline}
        onClick={() => { setShowDecline(value => !value); setError(null); }}>Agency did not approve</Button>}
    </div>
    <h2 className="text-base font-semibold">{record ? (correcting ? "Correct enrollment · " : "Enter the approved loan details · ") + record.reference : "Enroll an existing loan"}</h2>
    {!correcting && <p className="max-w-3xl text-sm text-muted-foreground">
      Enter the terms exactly as printed on the agency notice. A second person verifies the enrollment before payroll deducts anything.
    </p>}
    {correcting && saved?.returnReason && <div className="space-y-1 rounded-lg border p-3 text-sm">
      <p className="font-medium">Return reason</p>
      <p className="whitespace-pre-wrap break-words">{saved.returnReason}</p>
    </div>}
    {showDecline && record ? <form className="space-y-3 rounded-lg border p-4" onSubmit={event => {
      event.preventDefault();
      void save("decline", { reason }, key => declineAgency(record, reason.trim(), key));
    }}>
      <Field label="Agency reason or reference" required>
        <Textarea required maxLength={500} value={reason} disabled={Boolean(pending)} onChange={event => setReason(event.target.value)} />
      </Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={Boolean(pending)} onClick={() => { setShowDecline(false); setError(null); }}>Back to loan details</Button>
        <Button type="submit" variant="destructive" disabled={Boolean(pending) || !reason.trim()}>
          {pending === "decline" ? "Saving…" : "Confirm agency decline"}
        </Button>
      </div>
    </form> : <form className="space-y-4" noValidate onSubmit={submit}>
      {record ? <dl className="grid gap-3 rounded-lg border bg-muted/30 p-3 text-sm sm:grid-cols-3">
        <div><dt className="text-muted-foreground">Employee</dt><dd>{record.employeeName}</dd>{errors?.employeeId && <dd className="text-destructive">{errors.employeeId}</dd>}</div>
        <div><dt className="text-muted-foreground">Agency</dt><dd>{record.agencyName}</dd>{errors?.agencyId && <dd className="text-destructive">{errors.agencyId}</dd>}</div>
        <div><dt className="text-muted-foreground">Program</dt><dd>{record.program}</dd>{errors?.program && <dd className="text-destructive">{errors.program}</dd>}</div>
      </dl> : <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1 text-sm">
          <div className="font-medium">Employee<span aria-hidden="true" className="text-destructive"> *</span></div>
          <RequestEmployeePicker label="Employee" value={employee} invalid={Boolean(errors?.employeeId)} disabled={Boolean(pending)}
            onChange={choice => { setEmployee(choice); change("priorLoanId", ""); }} />
          {errors?.employeeId && <span className="text-xs text-destructive">{errors.employeeId}</span>}
        </div>
        <Field label="Agency / lender" required error={errors?.agencyId}>
          <NativeSelect className="w-full" required disabled={Boolean(pending)} value={selectedAgency} onChange={event => {
            setSelectedAgency(event.target.value);
            setProgram("");
            setFields(current => ({ ...current, priorLoanId: "", agencyReference: "", referenceConfirmed: false }));
            setError(null);
          }}>
            <option value="">Choose agency</option>
            {agencies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Program" required error={errors?.program}>
          <NativeSelect className="w-full" required value={program} disabled={!agency || Boolean(pending)}
            onChange={event => { setProgram(event.target.value); setError(null); }}>
            <option value="">Choose program</option>
            {agency?.programs.map(item => <option key={item}>{item}</option>)}
          </NativeSelect>
        </Field>
      </div>}
      <fieldset disabled={Boolean(pending)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-2">
          <Field label="Agency reference" required hint={programPolicy?.referenceExample ? "Example " + programPolicy.referenceExample : agency?.referenceExample ? "Example " + agency.referenceExample : "Enter the reference as printed on the agency notice."}
            error={errors?.agencyReference ?? errors?.referenceConfirmed}>
            <Input required value={fields.agencyReference} maxLength={120} aria-invalid={Boolean(errors?.agencyReference)}
              onChange={event => change("agencyReference", event.target.value)} />
          </Field>
          {unusual && <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={fields.referenceConfirmed}
              onChange={event => change("referenceConfirmed", event.target.checked)} />
            <span><span className="block text-xs text-muted-foreground">Unusual format for {agency?.name}.</span>Reference is correct as printed</span>
          </label>}
        </div>
        <Field label="Original principal (₱)" required error={errors?.originalPrincipal}>
          <Input required inputMode="decimal" value={fields.originalPrincipal} maxLength={13}
            onChange={event => change("originalPrincipal", event.target.value)} />
        </Field>
        <Field label="Exact monthly amortization (₱)" required hint="Use the amount on the agency notice." error={errors?.monthlyAmortization}>
          <Input required inputMode="decimal" value={fields.monthlyAmortization} maxLength={13}
            onChange={event => change("monthlyAmortization", event.target.value)} />
        </Field>
        <Field label="Number of installments" required error={errors?.installmentCount}>
          <Input required type="number" step={1} min={1} value={fields.installmentCount}
            onChange={event => change("installmentCount", event.target.value)} />
        </Field>
        <Field label="Installments already paid" hint="Use the statement of account for transfers or renewals." error={errors?.installmentsPaid}>
          <Input type="number" step={1} min={0} value={fields.installmentsPaid} placeholder="0"
            onChange={event => change("installmentsPaid", event.target.value)} />
        </Field>
        <Field label="First deduction month" required error={errors?.firstDeductionMonth}>
          <NativeSelect className="w-full" required disabled={!months.length}
            value={months.includes(fields.firstDeductionMonth) ? fields.firstDeductionMonth : ""}
            onChange={event => change("firstDeductionMonth", event.target.value)}>
            <option value="">Choose month</option>
            {fields.firstDeductionMonth && !months.includes(fields.firstDeductionMonth) &&
              <option value={fields.firstDeductionMonth}>{deductionMonthLabel(fields.firstDeductionMonth)} (saved)</option>}
            {months.map(month => <option key={month} value={month}>{deductionMonthLabel(month)}</option>)}
          </NativeSelect>
        </Field>
        <div className="space-y-1">
          <Field label="Prior loan for renewal" required={filed?.applicationType === "RENEWAL"} error={errors?.priorLoanId}>
            <NativeSelect className="w-full" value={fields.priorLoanId} disabled={!employeeId || !agencyId || !choices?.supported}
              required={filed?.applicationType === "RENEWAL"} onChange={event => change("priorLoanId", event.target.value)}>
              <option value="">{filed?.applicationType === "RENEWAL" ? "Choose prior loan" : "No prior loan"}</option>
              {fields.priorLoanId && !choices?.items?.some(item => String(item.id) === fields.priorLoanId) &&
                <option value={fields.priorLoanId}>Payroll loan {fields.priorLoanId} · verify eligibility</option>}
              {choices?.items?.map(item => <option key={item.id} value={item.id}>{item.reference || "Payroll loan " + item.id}{item.program ? " · " + item.program : ""}</option>)}
            </NativeSelect>
          </Field>
          {choices?.supported === false && <p className="text-xs text-muted-foreground">The prior-loan source for this agency is pending verification.</p>}
          {choices?.error && <div role="alert" className="text-sm">
            {choices.error} <Button variant="outline" size="sm" type="button" onClick={() => retryPrior(value => value + 1)}>Retry</Button>
          </div>}
        </div>
        {!record && <label className="flex items-center gap-2 self-end py-2 text-sm">
          <input type="checkbox" checked={transfer} onChange={event => setTransfer(event.target.checked)} /> Transferred from a previous employer
        </label>}
      </fieldset>
      {!record && <ol className="flex flex-wrap gap-1.5 text-xs" aria-label="Enrollment steps">
        {["Enter terms", "Check Payroll match", "Save enrollment"].map((label, index) =>
          <li key={label} className={"rounded-full border px-2 py-0.5 " + (index + 1 < step ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
            : index + 1 === step ? "border-primary bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{index + 1}. {label}</li>)}
      </ol>}
      {!months.length && <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
        Set the Government Loans open month before saving an enrollment.
        {canOpenSetup && <Link className="underline" href="/fm/government-loans/month-end-close?tab=setup">Open Period setup</Link>}
        <Button type="button" variant="outline" size="sm" onClick={refreshMonth}>Reload months</Button>
      </div>}
      {!record && reviewed && <section aria-label="Payroll match review" className="space-y-1 rounded-lg border p-3 text-sm">
        <p className="font-medium">{reviewed.payrollLoanId ? "Verified Payroll loan " + reviewed.payrollLoanId :
          reviewed.warnings.length ? "Payroll reference check" : "Ready for verification"}</p>
        {reviewed.warnings.length > 0 && <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          {reviewed.warnings.map(warning => <li key={warning}>{warning}</li>)}
        </ul>}
      </section>}
      <RequestSection title="Required for verification">
        <p className="text-sm text-muted-foreground">Attach these after saving, then submit the enrollment for verification. Verification cannot proceed without the required evidence.</p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {requiredEvidence.map(kind => <li key={kind}>{enrollmentEvidenceKinds[kind]}
            <span aria-hidden="true" className="text-destructive"> *</span></li>)}
        </ul>
      </RequestSection>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3">
        <p className="text-sm text-muted-foreground">{missingRequired.length
          ? `${missingRequired.length} required field${missingRequired.length === 1 ? "" : "s"} still empty.`
          : "A second person verifies the enrollment before deductions start."}</p>
        <Button type="submit" disabled={Boolean(pending) || !months.length || Boolean(unusual && !fields.referenceConfirmed) || missingRequired.length > 0}>
          {pending === "enroll" ? "Saving…" : pending === "review" ? "Checking…" :
            correcting ? "Resubmit for verification" : "Save enrollment"}
        </Button>
      </div>
    </form>}
  </div>;
}
