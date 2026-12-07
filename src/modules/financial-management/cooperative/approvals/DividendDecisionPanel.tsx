"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { Panel } from "../console/components/ui";
import type { DividendApproval } from "../console/dividends/types";
import { fieldErrorsFrom, MemberApiError, memberFetch, newRequestKey } from "../members/client";

type Action = "approve" | "reject" | "revise";

const actionDescriptions: Record<Action, string> = {
  approve: "Approve the allocation and allow posting.",
  reject: "Reject and clear the allocation so it can be entered again.",
  revise: "Return for revision. The saved values stay editable.",
};

const actions: Array<{ value: Action; label: string; icon: typeof CheckCircle2; tone: string }> = [
  { value: "approve", label: "Approve", icon: CheckCircle2, tone: "hover:border-emerald-300 dark:hover:border-emerald-900" },
  { value: "reject", label: "Reject", icon: XCircle, tone: "hover:border-rose-300 dark:hover:border-rose-900" },
  { value: "revise", label: "For revision", icon: RotateCcw, tone: "hover:border-amber-300 dark:hover:border-amber-900" },
];

export function DividendDecisionPanel({ endpoint, approval, onChanged, onStale }: {
  endpoint: string;
  approval: DividendApproval;
  onChanged: () => void;
  onStale: () => void;
}) {
  const [action, setAction] = useState<Action>();
  const [reason, setReason] = useState("");
  const [requestKey, setRequestKey] = useState(() => newRequestKey());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});

  if (approval.status !== "PENDING") return null;
  const needsReason = action === "reject" || action === "revise";
  const canSubmit = Boolean(action) && !saving && (!needsReason || Boolean(reason.trim()));

  function choose(next: Action) {
    setAction(next);
    setReason("");
    setError("");
    setFields({});
    setRequestKey(newRequestKey());
  }

  async function submit() {
    if (!action || !canSubmit) return;
    setSaving(true);
    setError("");
    setFields({});
    try {
      await memberFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, requestKey, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
      });
      onChanged();
    } catch (cause) {
      setFields(fieldErrorsFrom(cause));
      setError(cause instanceof Error ? cause.message : "Unable to save the dividend decision.");
      if (cause instanceof MemberApiError && cause.payload?.code === "DIVIDEND_DECIDED") {
        setAction(undefined);
        onStale();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="Dividend decision" description="Approve, reject, or return the year-end allocation before it can be posted.">
      <div className="space-y-4">
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <p>{error}</p>
          </div>
        )}
        {!action && (
          <div className="grid gap-2 sm:grid-cols-3">
            {actions.map(({ value, label, icon: Icon, tone }) => (
              <button
                key={value}
                type="button"
                onClick={() => choose(value)}
                className={cn(
                  "rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40",
                  tone,
                )}
              >
                <span className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-4" /> {label}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{actionDescriptions[value]}</span>
              </button>
            ))}
          </div>
        )}

        {action && (
          <div className="space-y-3 rounded-xl border bg-muted/20 p-3 text-sm">
            <h3 className="font-semibold">
              {action === "approve" ? "Approve dividend" : action === "reject" ? "Reject and reset" : "Return for revision"}
            </h3>
            <label className="block space-y-1">
              <span>{needsReason ? "Reason" : "Note (optional)"}</span>
              <Textarea
                value={reason}
                maxLength={500}
                disabled={saving}
                required={needsReason}
                aria-invalid={Boolean(fields.reason)}
                onChange={event => { setReason(event.target.value); setFields({}); setError(""); }}
              />
            </label>
            {fields.reason && <p className="text-xs text-destructive">{fields.reason}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant={action === "reject" ? "destructive" : "default"} disabled={!canSubmit} onClick={() => void submit()}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                {saving ? "Saving..." : action === "approve" ? "Approve dividend" : action === "reject" ? "Reject and reset" : "Send for revision"}
              </Button>
              <Button type="button" variant="outline" disabled={saving} onClick={() => { setAction(undefined); setError(""); }}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
