"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { consignmentRequestId } from "@/modules/financial-management/consignment/utils/request-id";
import { enrollmentEvidenceKinds, type EnrollmentEvidenceKind } from "./components/types-requests";
import { EnrollmentApiError, enrollmentEvidenceUrl, uploadEnrollmentEvidence } from "./api";
import { EnrollmentEvidenceList } from "./EnrollmentDetails";
import type { EnrollmentDetail } from "./types";

export function EnrollmentEvidenceEditor({ record, onChanged }: { record: EnrollmentDetail; onChanged: () => void }) {
  const [busyKind, setBusyKind] = useState<EnrollmentEvidenceKind | null>(null);
  const [revision, setRevision] = useState(record.request.revision);
  const [replaced, setReplaced] = useState<Partial<Record<EnrollmentEvidenceKind, string>>>({});
  const attempt = useRef<{ kind: EnrollmentEvidenceKind; file: File } | null>(null);
  const editable = record.status === "RETURNED" || record.status === "ENROLLED" || (record.status === "APPROVED" && Boolean(record.enrollment));

  useEffect(() => { setRevision(record.request.revision); }, [record.request.revision]);

  async function upload(kind: EnrollmentEvidenceKind, file: File) {
    if (busyKind) return;
    setBusyKind(kind);
    attempt.current = { kind, file };
    try {
      const result = await uploadEnrollmentEvidence(record.id, revision, kind, file, consignmentRequestId());
      setRevision(result.revision);
      setReplaced(current => ({ ...current, [kind]: file.name }));
      onChanged();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The evidence could not be saved.";
      toast.error(message, {
        action: cause instanceof EnrollmentApiError && cause.status === 409
          ? { label: "Reload enrollment", onClick: onChanged }
          : { label: "Retry", onClick: () => { if (attempt.current) void upload(attempt.current.kind, attempt.current.file); } },
      });
    } finally {
      setBusyKind(null);
    }
  }

  const evidence = record.evidence.map(item => replaced[item.kind] ? { ...item, name: replaced[item.kind]! } : item);
  for (const [kind, name] of Object.entries(replaced) as [EnrollmentEvidenceKind, string][]) {
    if (!evidence.some(item => item.kind === kind)) evidence.push({ kind, name });
  }

  return <div className="space-y-2">
    <EnrollmentEvidenceList record={{ ...record, evidence }} href={kind => enrollmentEvidenceUrl(record.id, kind)}
      controls={editable ? kind => <div className="flex items-center gap-2">
        <Input type="file" accept=".pdf,.png,.jpg,.jpeg" className="max-w-72" disabled={busyKind !== null}
          aria-label={(record.evidence.some(item => item.kind === kind) ? "Replace " : "Attach ") + enrollmentEvidenceKinds[kind]}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            void upload(kind, file);
          }} />
        {busyKind === kind && <span role="status" className="flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" /> Uploading…
        </span>}
      </div> : undefined} />
    {editable && <p className="text-xs text-muted-foreground">PDF, PNG or JPEG. Up to 5 MB per file.</p>}
  </div>;
}
