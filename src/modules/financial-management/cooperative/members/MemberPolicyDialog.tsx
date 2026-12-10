"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ConsoleDialog } from "./components/ui";
import { memberFetch } from "../shared/client";
import { dateTime } from "../shared/format";
import type { MemberPolicyVersion } from "./types";

export function MemberPolicyDialog({ userIds, currentVersionId, onClose, onAssigned }: {
  userIds: number[];
  currentVersionId: number | null;
  onClose: () => void;
  onAssigned: (message: string) => void;
}) {
  const single = userIds.length === 1;
  const [versions, setVersions] = useState<MemberPolicyVersion[]>();
  const [selected, setSelected] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    memberFetch<{ items: MemberPolicyVersion[] }>("/api/fm/cooperative/members/policy-versions", { signal: controller.signal })
      .then(payload => {
        if (controller.signal.aborted) return;
        setVersions(payload.items);
        const preferred = payload.items.find(version => version.status === "ACTIVE") ?? payload.items[0];
        setSelected(preferred ? String(preferred.id) : "");
      })
      .catch(cause => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Unable to load the policy versions.");
        }
      });
    return () => controller.abort();
  }, []);

  const chosen = versions?.find(version => String(version.id) === selected);

  async function save() {
    if (busy) return;
    const policyVersionId = Number(selected);
    if (!Number.isSafeInteger(policyVersionId) || policyVersionId < 1) {
      setError("Choose a policy version.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (single) {
        const result = await memberFetch<{ changed: boolean; version: MemberPolicyVersion }>(
          `/api/fm/cooperative/members/${userIds[0]}/policy-version`,
          {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ policyVersionId, expectedPolicyVersionId: currentVersionId, reason: reason.trim() || undefined }),
          },
        );
        onAssigned(result.changed ? `Assigned policy ${result.version.label}.` : `Already assigned to ${result.version.label}.`);
      } else {
        const result = await memberFetch<{ updated: unknown[]; skipped: unknown[]; version: MemberPolicyVersion }>(
          "/api/fm/cooperative/members/policy-version",
          {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ policyVersionId, userIds, reason: reason.trim() || undefined }),
          },
        );
        onAssigned(`Assigned ${result.version.label} to ${result.updated.length} member${result.updated.length === 1 ? "" : "s"}`
          + (result.skipped.length ? `; ${result.skipped.length} skipped.` : "."));
      }
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The policy assignment could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return <ConsoleDialog
    open
    onOpenChange={next => { if (!next) onClose(); }}
    title={single ? "Change policy version" : `Change policy version for ${userIds.length} members`}
    description={<span className="text-xs">The assigned version controls the membership document checklist. Existing loans and clearances keep the version they were created under.</span>}
    footer={<>
      <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button onClick={() => void save()} disabled={busy || !versions?.length}>{busy ? "Assigning…" : "Assign version"}</Button>
    </>}
  >
    <div className="space-y-4">
      {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <p>{error}</p>
      </div>}
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-muted-foreground">Policy version</span>
        <NativeSelect value={selected} onChange={event => setSelected(event.target.value)} disabled={!versions?.length || busy} className="w-full">
          {!versions?.length && <option value="">Loading versions…</option>}
          {versions?.map(version => <option key={version.id} value={version.id}>
            {version.label} · {version.status === "ACTIVE" ? "Active" : "Archived"} · {dateTime(version.effectiveAt)}
          </option>)}
        </NativeSelect>
      </label>
      {chosen && <div className="rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
        <p>Effective {dateTime(chosen.effectiveAt)} · Modified by {chosen.createdByName ?? "System migration"}</p>
        {chosen.summary && <p className="mt-1 line-clamp-3 whitespace-pre-line">{chosen.summary}</p>}
        {chosen.status === "ARCHIVED" && <p className="mt-2 text-amber-700 dark:text-amber-300">
          Archived versions remain valid for grandfathered members. They cannot be edited.
        </p>}
      </div>}
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-muted-foreground">Reason (optional)</span>
        <Input value={reason} maxLength={500} onChange={event => setReason(event.target.value)}
          placeholder="Recorded in the member audit log" disabled={busy} />
      </label>
    </div>
  </ConsoleDialog>;
}
