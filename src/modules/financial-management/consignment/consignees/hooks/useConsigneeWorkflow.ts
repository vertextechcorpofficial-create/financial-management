"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConsigneeSaveError, consigneeCommand } from "../providers/consignees.api";
import type { ConsigneeDetail } from "../types";
import { consignmentRequestId } from "../utils/request-id";

export type ConsigneeWorkflowIntent = "submit" | "withdraw";

function successMessage(intent: ConsigneeWorkflowIntent, code: string) {
  switch (intent) {
    case "submit": return `${code} submitted for review.`;
    case "withdraw": return `${code} withdrawn to Draft for editing.`;
  }
}

function failureTitle(intent: ConsigneeWorkflowIntent) {
  switch (intent) {
    case "submit": return "Submission failed";
    case "withdraw": return "Withdrawal failed";
  }
}

export function useConsigneeWorkflow({ detail, reason, setReason, onChanged }: {
  detail: ConsigneeDetail | null;reason: string;
  setReason: (value: string) => void; onChanged: (detail: ConsigneeDetail) => void;
}) {
  const [intent, setIntent] = useState<ConsigneeWorkflowIntent | null>(null);
  const [failure, setFailure] = useState<ConsigneeSaveError | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(consignmentRequestId);

  useEffect(() => {
    setIntent(null);
    setFailure(null);
    setBusy(false);
    setRequestId(consignmentRequestId());
  }, [detail?.summary.id, detail?.version]);

  const mustReload = !!failure && (failure.status === 409 || failure.status === 401 || failure.status === 403 || ((failure.status === 0 || failure.status >= 500)));
  const confirmDisabled = busy || mustReload || !intent || reason.length > 1000;

  function request(nextIntent: ConsigneeWorkflowIntent) {
    setFailure(null);
    setReason("");
    setIntent(nextIntent);
  }

  function cancel() {
    if (busy || mustReload) return;
    setIntent(null);
    setFailure(null);
  }

  async function confirm() {
    if (!detail || !intent || busy || mustReload) return;
    const action = intent;
    setBusy(true);
    setFailure(null);
    try {
      const result = await consigneeCommand(detail.summary.id, action, detail.version, reason, requestId);
      setReason("");
      setIntent(null);
      toast.success(successMessage(action, result.summary.code));
      onChanged(result);
    } catch (cause) {
      const failure = cause instanceof ConsigneeSaveError ? cause : new ConsigneeSaveError("The action could not be confirmed. Reload the preview to check its saved status.", 0);
      setFailure(failure);
      toast.error(failureTitle(action), { description: failure.message });
    } finally {
      setBusy(false);
    }
  }

  return { intent, failure, busy, mustReload, confirmDisabled, request, cancel, confirm };
}
