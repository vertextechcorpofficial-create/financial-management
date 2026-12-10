"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { consignmentRequestId } from "@/modules/financial-management/consignment/utils/request-id";
import { enrollmentEvidenceKinds } from "./components/types-requests";
import { EnrollmentApiError, enrollmentEvidenceUrl, uploadEnrollmentEvidence } from "./api";
import { EnrollmentEvidenceList } from "./EnrollmentDetails";
import type { EnrollmentDetail } from "./types";

export function EnrollmentEvidenceEditor({ record, onChanged }: { record: EnrollmentDetail; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ send: () => Promise<unknown> } | null>(null);
  const editable = record.status === "RETURNED" || record.status === "ENROLLED";

  async function change(send: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    attempt.current = { send };
    try {
      await send();
      onChanged();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The evidence could not be saved.";
      toast.error(message, {
        action: cause instanceof EnrollmentApiError && cause.status === 409
          ? { label: "Reload enrollment", onClick: onChanged }
          : { label: "Retry", onClick: () => { if (attempt.current) void change(attempt.current.send); } },
      });
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-2">
    <EnrollmentEvidenceList record={record} href={kind => enrollmentEvidenceUrl(record.id, kind)}
      controls={editable ? kind => <Input type="file" accept=".pdf,.png,.jpg,.jpeg" className="max-w-72" disabled={busy}
        aria-label={(record.evidence.some(item => item.kind === kind) ? "Replace " : "Attach ") + enrollmentEvidenceKinds[kind]}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const key = consignmentRequestId();
          void change(() => uploadEnrollmentEvidence(record, kind, file, key));
        }} /> : undefined} />
    {editable && <p className="text-xs text-muted-foreground">PDF, PNG or JPEG. Up to 5 MB per file.</p>}
    {busy && <p role="status" className="text-sm text-muted-foreground">Saving evidence…</p>}
  </div>;
}
