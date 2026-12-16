"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { consignmentRequestId } from "@/modules/financial-management/consignment/utils/request-id";
import { enrollmentEvidenceKinds } from "./components/types-requests";
import { submitEnrollment } from "./api";
import { requiredEnrollmentEvidence } from "./verification-rules";
import type { EnrollmentDetail } from "./types";

export function EnrollmentSubmitPanel({ record, onSubmitted, onEdit }: {
  record: EnrollmentDetail; onSubmitted: () => void; onEdit: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const required = record.enrollment
    ? requiredEnrollmentEvidence(record.enrollment, record.request.form.applicationType === "RENEWAL") : [];
  const onFile = new Set(record.evidence.map(item => item.kind));
  const missing = required.filter(kind => !onFile.has(kind));
  const covered = required.filter(kind => onFile.has(kind)).length;

  async function submit() {
    if (busy || missing.length) return;
    setBusy(true);
    try {
      await submitEnrollment(record, consignmentRequestId());
      toast.success("Enrollment submitted for verification.");
      onSubmitted();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "The enrollment could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Submit enrollment" className="space-y-3 rounded-lg border bg-card p-4">
    <div className="space-y-1">
      <h3 className="text-sm font-semibold">Submit for approval</h3>
      <p className="text-sm text-muted-foreground">
        {covered} of {required.length} required documents on file. Submitting sends the enrollment to Loan Approval for verification.
      </p>
      {missing.length > 0 && <ul className="list-disc pl-5 text-sm text-muted-foreground">
        {missing.map(kind => <li key={kind}>{enrollmentEvidenceKinds[kind]}</li>)}
      </ul>}
    </div>
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={onEdit}>Edit terms</Button>
      <Button type="button" disabled={busy || missing.length > 0} onClick={() => void submit()}>
        {busy ? "Submitting…" : "Submit for approval"}
      </Button>
    </div>
  </section>;
}
