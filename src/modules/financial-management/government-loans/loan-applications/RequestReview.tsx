"use client";

import { useRef, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { consignmentRequestId } from "@/modules/financial-management/consignment/utils/request-id";
import { date, dateTime, peso } from "@/modules/financial-management/cooperative/members/format";
import { RequestCapacity } from "./RequestCapacity";
import { EvidencePreview } from "./EvidencePreviewDialog";
import { documentMeta } from "./document-format";
import { RequestApiError, staffRequestApi } from "./request-api";
import { canCancelRequest } from "./request-rules";
import {
  applicationTypes, documentKinds, requestDecisionLabels, requestStatusLabels, requestStatusTone,
  type DocumentKind, type LoanRequest, type RequestStatus,
} from "./types-requests";

export function RequestSection({ title, step, children }: { title: string; step?: number; children: ReactNode }) {
  return <section className="space-y-4 rounded-lg border bg-card p-4" aria-label={title}>
    <h3 className="text-sm font-semibold">{step ? `${step} · ` : ""}{title}</h3>
    {children}
  </section>;
}

const requestStages: { status: RequestStatus; label: string }[] = [
  { status: "DRAFT", label: "Draft" },
  { status: "REQUESTED", label: "Requested" },
  { status: "APPROVED", label: "Approved" },
  { status: "ENROLLED", label: "For verification" },
  { status: "VERIFIED", label: "Verified" },
  { status: "ACTIVE", label: "Active" },
];
const requestStage: Partial<Record<RequestStatus, number>> = {
  DRAFT: 0, REQUESTED: 1, APPROVED: 2, ENROLLED: 3, RETURNED: 3, VERIFIED: 4, ACTIVATING: 4, ACTIVE: 5,
};
const terminalStatuses: RequestStatus[] = ["REJECTED", "CANCELLED", "AGENCY_DECLINED"];
const nextStep: Record<RequestStatus, string> = {
  DRAFT: "Complete the required request fields and submit for approval.",
  REQUESTED: "Waiting for company approval.",
  APPROVED: "Approved. Start or continue enrollment when the agency terms are available.",
  REJECTED: "The request was rejected. Review the decision history below.",
  CANCELLED: "The request was cancelled.",
  ENROLLED: "Waiting for enrollment verification.",
  RETURNED: "Correct the returned enrollment and resubmit it for verification.",
  VERIFIED: "Verified. Ready for activation.",
  ACTIVATING: "Activation is in progress.",
  ACTIVE: "The loan is active and deductions are scheduled.",
  AGENCY_DECLINED: "The agency did not approve the loan.",
};

export function CancelDraftDialog({ draft, api, onClose }: {
  draft: Pick<LoanRequest, "id" | "reference" | "revision">;
  api: typeof staffRequestApi;
  onClose: (cancelled: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ reason: string; key: string } | null>(null);

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const text = reason.trim();
      if (attempt.current?.reason !== text) attempt.current = { reason: text, key: consignmentRequestId() };
      await api.cancelRequest(draft, text, attempt.current.key);
      onClose(true);
    } catch (cause) {
      setError(cause instanceof RequestApiError ? cause.message : "Could not cancel the draft. Try again.");
      setBusy(false);
    }
  }

  return <AlertDialog open onOpenChange={open => { if (!open && !busy) onClose(false); }}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Cancel draft {draft.reference}?</AlertDialogTitle>
        <AlertDialogDescription>This draft will be cancelled and removed from your active drafts. You will no longer be able to edit or submit it.</AlertDialogDescription>
      </AlertDialogHeader>
      <label className="space-y-1.5 text-sm">Reason for cancellation (optional)
        <Textarea value={reason} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy}>Keep draft</AlertDialogCancel>
        <Button type="button" variant="destructive" disabled={busy} onClick={cancel}>{busy ? "Cancelling..." : "Cancel draft"}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}

export function RequestStatusSummary({ record, reason }: { record: LoanRequest; reason?: string | null }) {
  const current = requestStage[record.status] ?? -1;
  const terminal = terminalStatuses.includes(record.status);
  const latestReason = reason ?? [...record.decisionHistory].reverse()
    .find(event => event.reason || event.remarks)?.reason ??
    [...record.decisionHistory].reverse().find(event => event.remarks)?.remarks;
  return <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Request status">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Current status</p>
        <p className="text-base font-semibold">{requestStatusLabels[record.status]}</p>
      </div>
      <Badge variant="outline" className={requestStatusTone[record.status]}>{requestStatusLabels[record.status]}</Badge>
    </div>
    {!terminal && current >= 0 && <ol className="flex flex-wrap gap-1.5 text-xs" aria-label="Request progress">
      {requestStages.map((stage, index) => <li key={stage.status}
        className={"rounded-full border px-2 py-0.5 " + (index < current ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
          : index === current ? "border-primary bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
        {stage.label}
      </li>)}
    </ol>}
    <p className="text-sm text-muted-foreground">{nextStep[record.status]}</p>
    {latestReason && (terminal || record.status === "RETURNED") && <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
      <p className="font-medium">{record.status === "RETURNED" ? "Return reason" : "Decision reason"}</p>
      <p className="whitespace-pre-wrap break-words">{latestReason}</p>
    </div>}
  </section>;
}

export function RequestDetails({ record, documentHref }: { record: LoanRequest; documentHref: (kind: DocumentKind) => string }) {
  const { form, filedAssessment } = record;
  return <>
    <RequestSection title={record.reference + " · " + requestStatusLabels[record.status]}>
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <p>{record.employeeName} · {form.employeeId}</p><p>{record.agencyName} · {form.program}</p>
        <p>{form.applicationType && applicationTypes[form.applicationType]} · {peso(form.amount)} · {form.term} months</p>
        {form.renewalLoanId && <p>Renewal loan {form.renewalLoanId}</p>}
        {form.coMakerName && <p>Co-maker {form.coMakerName}{form.coMakerRelationship && " · " + form.coMakerRelationship}</p>}
        {form.purpose && <p>{form.purpose}</p>}{form.payout && <p>{form.payout}</p>}
        {form.agencyReference && <p>Agency application {form.agencyReference}</p>}
        {form.agencyFiledOn && <p>Filed with agency {date(form.agencyFiledOn)}</p>}
      </div>
      {form.remarks && <p className="whitespace-pre-wrap break-words text-sm">{form.remarks}</p>}
      <p className="text-sm">Authority to deduct and data-sharing consent recorded.</p>
    </RequestSection>
    <RequestSection title="At submission">
      {filedAssessment ? <RequestCapacity capacity={filedAssessment.capacity} checks={filedAssessment.checks} /> :
        <p className="text-sm text-muted-foreground">Assessment unavailable.</p>}
    </RequestSection>
    {record.documents.length > 0 && <RequestSection title="Documents">
      <ul className="divide-y text-sm">{record.documents.map(document => <li key={document.id} className="space-y-0.5 py-2 first:pt-0 last:pb-0">
        <p className="font-medium">{documentKinds[document.kind]}</p>
        <EvidencePreview name={document.name} url={documentHref(document.kind)}
          kindLabel={documentKinds[document.kind]} meta={documentMeta(document.name, document.size)} />
      </li>)}</ul>
    </RequestSection>}
    <RequestDecisionHistory items={record.decisionHistory} />
  </>;
}

export function RequestDecisionHistory({ items }: { items: LoanRequest["decisionHistory"] }) {
  return <RequestSection title="Decision history">
      {items.length > 0 ? <ol className="divide-y text-sm">
        {items.map(event => <li key={event.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <p className="font-medium">{requestDecisionLabels[event.action]}</p>
            <time className="text-xs text-muted-foreground" dateTime={event.occurredAt}>{dateTime(event.occurredAt)} PHT</time>
          </div>
          <p className="text-xs text-muted-foreground">
            {event.actorName} · {event.fromStatus && requestStatusLabels[event.fromStatus] + " → "}{requestStatusLabels[event.toStatus]}
          </p>
          {event.action === "REQUEST_CANCELLED" && event.reason && event.remarks && <p className="break-words">{event.remarks}</p>}
          {(event.reason || event.remarks) && <p className="whitespace-pre-wrap break-words">{event.reason || event.remarks}</p>}
        </li>)}
      </ol> : <p className="text-sm text-muted-foreground">No decisions recorded.</p>}
    </RequestSection>;
}

export function RequestReview({ record, onBack, onCancelled, onReload, onEnroll, api = staffRequestApi }: {
  onEnroll?: (id: number) => void;
  record: LoanRequest; onBack: () => void; onCancelled: () => void; onReload: () => void;
  api?: typeof staffRequestApi;
}) {
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button type="button" variant="ghost" onClick={onBack}><ArrowLeft /> Back to requests</Button>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {onEnroll && record.status === "APPROVED" && <Button type="button" onClick={() => onEnroll(record.id)}>
          {record.hasEnrollment ? "Continue enrollment" : "Start enrollment"}
        </Button>}
        <RequestCancellation record={record} api={api} onCancelled={onCancelled} onReload={onReload} />
      </div>
    </div>
    <RequestStatusSummary record={record} />
    <RequestDetails record={record} documentHref={kind => api.requestDocumentUrl(record.id, kind)} />
  </div>;
}

export function RequestCancellation({ record, onCancelled, onReload, api = staffRequestApi }: {
  record: LoanRequest; onCancelled: () => void; onReload: () => void; api?: typeof staffRequestApi;
}) {
  const [stopReference, setStopReference] = useState("");
  const [stopConfirmed, setStopConfirmed] = useState(false);
  const [renewalConfirmed, setRenewalConfirmed] = useState(false);
  const policy = record.cancellation;
  const needsStop = policy?.requiresStop;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const attempt = useRef<{ reason: string; key: string } | null>(null);

  async function cancel() {
    if (busy) return;
    setBusy(true);
    try {
      const text = reason.trim();
      const confirmation = needsStop ? { stopReference: stopReference.trim(), stopConfirmed, renewalConfirmed } : undefined;
      const fingerprint = JSON.stringify([text, confirmation]);
      if (attempt.current?.reason !== fingerprint) attempt.current = { reason: fingerprint, key: consignmentRequestId() };
      await api.cancelRequest(record, text, attempt.current.key, confirmation);
      setOpen(false);
      onCancelled();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The request could not be cancelled.";
      const conflict = cause instanceof RequestApiError && cause.status === 409;
      if (conflict) setOpen(false);
      toast.error(message, conflict ? { action: { label: "Reload request", onClick: onReload } } : undefined);
    } finally {
      setBusy(false);
    }
  }

  if (policy?.blocker) return <p className="text-sm text-muted-foreground">{policy.blocker}</p>;
  if (!policy && !canCancelRequest(record.status)) return null;
  return <AlertDialog open={open} onOpenChange={next => {
        if (busy) return;
        if (next) { setReason(""); setStopReference(""); setStopConfirmed(false); setRenewalConfirmed(false); }
        setOpen(next);
      }}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="outline" className="text-destructive">Cancel request</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel {record.reference}?</AlertDialogTitle>
            <AlertDialogDescription>The cancelled request will appear under Decided &amp; enrolled. Any pending Payroll instructions will be cancelled in FM.</AlertDialogDescription>
          </AlertDialogHeader>
          <label className="block space-y-1.5 text-sm">
            <span className="block font-medium">Reason{!needsStop && " (optional)"}</span>
            <Textarea value={reason} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} />
          </label>
          {needsStop && <>
            <label className="block space-y-1.5 text-sm">
              Payroll stop confirmation reference
              <input className="w-full rounded-md border p-2" value={stopReference} maxLength={120}
                disabled={busy} onChange={event => setStopReference(event.target.value)} />
            </label>
            <label className="text-sm"><input type="checkbox" disabled={busy} checked={stopConfirmed}
              onChange={event => setStopConfirmed(event.target.checked)} /> Payroll confirmed deductions have stopped and no payment was made.</label>
            {policy.renewal && <label className="text-sm"><input type="checkbox" disabled={busy} checked={renewalConfirmed}
              onChange={event => setRenewalConfirmed(event.target.checked)} /> I reconciled the prior loan with Payroll.</label>}
          </>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep request</AlertDialogCancel>
            <Button type="button" variant="destructive" disabled={busy || (needsStop &&
              (!reason.trim() || !stopReference.trim() || !stopConfirmed || (policy.renewal && !renewalConfirmed)))} onClick={() => void cancel()}>
              {busy ? "Cancelling…" : "Confirm cancellation"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>;
}
