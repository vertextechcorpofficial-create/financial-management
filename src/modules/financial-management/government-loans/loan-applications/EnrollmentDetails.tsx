import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { dateTime, peso } from "@/modules/financial-management/cooperative/members/format";
import { PayrollInstructionDetails } from "./components/PayrollInstructionDetails";
import { RequestDecisionHistory, RequestDetails, RequestSection, RequestStatusSummary } from "./components/RequestReview";
import { enrollmentEvidenceKinds, requestStatusLabels, type DocumentKind, type EnrollmentEvidenceKind } from "./components/types-requests";
import { EvidencePreview } from "./EvidencePreviewDialog";
import { deductionMonthLabel } from "./rules";
import type { EnrollmentDetail } from "./types";
import { requiredEnrollmentEvidence } from "./verification-rules";

export function EnrollmentDetails({ record, documentHref, payrollEvidenceHref, children }: {
  record: EnrollmentDetail; documentHref: (kind: DocumentKind) => string; payrollEvidenceHref?: (revision: number) => string; children?: ReactNode;
}) {
  const { enrollment, request, payrollHandoff, successor } = record;
  const values = enrollment ? [
    ["Agency reference", enrollment.agencyReference],
    ["Original principal", peso(enrollment.originalPrincipal)],
    ["Exact monthly amortization", peso(enrollment.monthlyAmortization)],
    ["Number of installments", enrollment.installmentCount],
    ["Installments already paid", enrollment.installmentsPaid],
    ["First deduction month", deductionMonthLabel(enrollment.firstDeductionMonth)],
    ["Prior Payroll loan", enrollment.priorLoanId ?? "—"],
    ["Enrollment source", { REQUEST: "Approved request", EXISTING: "Existing loan", TRANSFER: "Transfer", IMPORT: "CSV import" }[enrollment.origin]],
    ["Encoded by", enrollment.encodedBy.name],
    ["Encoded at", dateTime(enrollment.encodedAt) + " PHT"],
    ...(enrollment.resubmittedBy && enrollment.resubmittedAt ? [
      ["Resubmitted by", enrollment.resubmittedBy.name], ["Resubmitted at", dateTime(enrollment.resubmittedAt) + " PHT"],
    ] : []),
    ...(enrollment.verifiedBy && enrollment.verifiedAt ? [
      ["Verified by", enrollment.verifiedBy.name], ["Verified at", dateTime(enrollment.verifiedAt) + " PHT"],
    ] : []),
  ] : [];

  return <>
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{record.reference}</h2>
        <Badge variant="secondary">{successor ? "Renewed from " + deductionMonthLabel(successor.effectiveMonth) : requestStatusLabels[record.status]}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">{[record.employeeName, record.agencyName, record.program].filter(Boolean).join(" · ")}</p>
      {successor && <p className="text-sm text-muted-foreground">
        Replaced by enrollment {successor.enrollmentId} · {successor.state === "ACCEPTED" ? "Renewal acknowledged by Payroll" : "Payroll acknowledgement pending"}
      </p>}
    </div>
    <RequestStatusSummary record={record.request} reason={enrollment?.returnReason ?? undefined}
      nextStepOverride={record.status === "APPROVED" && record.enrollment
        ? "Enrollment saved. Submit it for verification once the required evidence is on file." : undefined} />
    {enrollment && <RequestSection title="Saved loan terms">
      <div className="flex flex-wrap gap-2">
        {enrollment.referenceConfirmed && <Badge variant="outline">Reference confirmed as printed</Badge>}
        {enrollment.externalReferenceCheck === "NEEDS_SOURCE" && <Badge variant="outline">External reference check pending</Badge>}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {values.map(([label, value]) => <div key={label}>
          <dt className="text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value}</dd>
        </div>)}
      </dl>
    </RequestSection>}
    {payrollHandoff && <RequestSection title="Payroll handoff">
      <PayrollInstructionDetails {...payrollHandoff} evidenceHref={payrollEvidenceHref} />
    </RequestSection>}
    {children}
    {request.requestedAt ? <RequestDetails record={request} documentHref={documentHref} /> :
      <RequestDecisionHistory items={request.decisionHistory} />}
  </>;
}

export function EnrollmentEvidenceList({ record, href, controls, transferControl }: {
  record: EnrollmentDetail; href: (kind: EnrollmentEvidenceKind) => string;
  controls?: (kind: EnrollmentEvidenceKind) => ReactNode; transferControl?: ReactNode;
}) {
  if (!record.enrollment) return null;
  const required = requiredEnrollmentEvidence(record.enrollment, record.request.form.applicationType === "RENEWAL");
  const kinds = Object.keys(enrollmentEvidenceKinds) as EnrollmentEvidenceKind[];
  return <RequestSection title="Verification evidence">
    {transferControl}
    <ul className="divide-y text-sm">
      {kinds.map(kind => {
        const document = record.evidence.find(item => item.kind === kind);
        if (!document && !required.includes(kind) && !controls) return null;
        return <li key={kind} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
          <div className="min-w-0 space-y-1">
            <p className="font-medium">{enrollmentEvidenceKinds[kind]}
              {required.includes(kind) && <span aria-hidden="true" className="text-destructive"> *</span>}</p>
            {document ? <EvidencePreview name={document.name} url={href(kind)} kindLabel={enrollmentEvidenceKinds[kind]} /> :
              <p className="text-muted-foreground">{required.includes(kind) ? "Required for verification" : "Optional"}</p>}
          </div>
          {controls?.(kind)}
        </li>;
      })}
    </ul>
  </RequestSection>;
}
