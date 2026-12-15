"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Check, RefreshCcw, Save } from "lucide-react";
import { normalizeReviewEvidence, reviewItems, type ReviewEvent } from "./annual-review";
import { submitLedger } from "./ledger-api";
import { mutationError, mutationToast } from "./mutation-toast";
import { actorLabel } from "./actor-label";

export function AnnualReviewForm({ fiscalStart, record, mode, canPrepare, canApprove, actor, actorName = "", actorNames = {}, history = [], generatedEvidence = [] }: {
  mode: "prepare" | "approve";
  fiscalStart: string; record?: ReviewEvent; canPrepare: boolean; canApprove: boolean; actor: number; actorName?: string;
  history?: readonly ReviewEvent[]; generatedEvidence?: readonly string[]; actorNames?: Record<string, string>;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [sendBack, setSendBack] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>();
  const signed = record?.action === "sign";
  const complete = record?.checks.length === reviewItems.length && record.checks.every(Boolean);
  const evidence = normalizeReviewEvidence(record?.evidence);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const intent = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ?? "draft";
     if (intent === "draft" ? mode !== "prepare" || !canPrepare : mode !== "approve" || !canApprove) return;
     const data = new FormData(event.currentTarget);
     if (intent === "sign" && (!complete || !record || record.stale || Number(record.prepared_by) === actor || fiscalStart === "")) { mutationError("Approval requires a complete saved checklist and a different approver."); return; }
     if (intent === "reopen" && String(data.get("reason") ?? "").trim().length < 10) { mutationError("Enter a meaningful reason of at least 10 characters."); return; }
    setSaving(true);
    try {
      const result = await submitLedger("annual-review", { type: intent, fiscalStart, revision: record?.revision ?? 0,
        checks: intent === "draft" ? reviewItems.map((_, index) => data.has(`check-${index}`)) : undefined,
        evidence: intent === "draft" ? reviewItems.map((_, index) => ({
          note: data.get(`evidence-${index}-note`)?.toString() ?? "",
          reference: data.get(`evidence-${index}-reference`)?.toString() ?? "",
          snapshot: generatedEvidence[index] ?? "",
        })) : undefined,
        reason: intent === "reopen" ? data.get("reason") : undefined });
      mutationToast(result.ok, result.ok ? "Annual review updated." : result.message); setFeedback(undefined);
      if (result.ok) router.refresh();
    } catch { mutationError("Review save could not be confirmed. Refresh before retrying."); setFeedback(undefined); }
    finally { setSaving(false); }
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3"><div><span className={`inline-flex rounded border px-2 py-1 text-xs font-medium ${signed ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-800"}`}>{signed ? "Approved" : record?.action === "reopen" ? "Reopened" : "Draft"}</span><p className="mt-2 text-sm">{mode === "approve" ? record && !signed ? `Awaiting your approval: prepared by ${actorLabel(record.prepared_by, actor, actorName, undefined, actorNames)} on ${record.occurred_at.slice(0, 10)}` : "No review awaiting approval" : "Review all five SOP items and save your checklist for independent approval."}</p></div><div className="flex flex-wrap gap-2">{mode === "prepare" && !signed && <Button type="submit" form="annual-review-checklist" value="draft" disabled={saving || !canPrepare}><Save aria-hidden="true" />Save draft</Button>}{mode === "approve" && !signed && <><Button type="submit" form="annual-review-approval" value="sign" disabled={saving || !canApprove || !complete || !record || record.stale || Number(record.prepared_by) === actor}><Check aria-hidden="true" />Approve</Button><Button type="button" variant="outline" disabled={!record || !canApprove || saving} onClick={() => setSendBack(value => !value)}>Send back to preparer</Button></>}</div></div>
    {record && <p className="text-sm">{signed ? `Signed by ${actorLabel(record.actor, actor, actorName, undefined, actorNames)} on ${record.occurred_at.slice(0, 10)}` :
      `Prepared by ${actorLabel(record.prepared_by, actor, actorName, undefined, actorNames)} on ${record.occurred_at.slice(0, 10)}`} · Revision {record.revision}</p>}
    {record?.stale && <p role="alert" className="text-sm text-destructive">Stale review: ledger evidence has changed or its saved fingerprint is missing. {signed ? "Reopen and prepare a fresh checklist; the prior signature does not attest to current evidence." : "Save a fresh checklist before approval."}</p>}
    <form id="annual-review-checklist" key={record?.revision ?? 0} onSubmit={submit} className="space-y-2">
      <fieldset disabled={mode !== "prepare" || signed || !canPrepare || saving} className="space-y-1">
        <legend className="font-medium">Review checklist</legend>
         {reviewItems.map((item, index) => <div key={item} className="space-y-1 rounded border p-2">
           <label className="flex items-center gap-2">
             <input type="checkbox" name={`check-${index}`} defaultChecked={record?.checks[index] ?? false} />{item}
           </label>
           <p className="text-sm text-muted-foreground">Ledger evidence: {record?.evidence?.[index]?.snapshot || generatedEvidence[index] || "Unavailable"}</p>
           {!signed && generatedEvidence[index] && <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-900">{generatedEvidence[index]}</span>}
           <div className="grid gap-1 sm:grid-cols-2">
             <label className="text-sm">Evidence note<Input name={`evidence-${index}-note`} defaultValue={evidence[index].note} maxLength={500} readOnly={mode !== "prepare" || signed || !canPrepare || saving} /></label>
             <label className="text-sm">Evidence reference<Input name={`evidence-${index}-reference`} defaultValue={evidence[index].reference} maxLength={200} readOnly={mode !== "prepare" || signed || !canPrepare || saving} /></label>
           </div>
         </div>)}
      </fieldset>
    </form>
    {mode === "approve" && !signed && <form id="annual-review-approval" onSubmit={submit} />}
    {!signed && !complete && <p className="text-sm text-muted-foreground">All five reviewed items must be saved in the preparer workspace before sign-off.</p>}
    {mode === "approve" && canApprove && (signed || sendBack) && <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <label>{signed ? "Reopen reason" : "What needs to be fixed"}<Input name="reason" minLength={10} maxLength={500} required /></label>
      <Button type="submit" value="reopen" variant="outline" disabled={saving}><RefreshCcw aria-hidden="true" />{signed ? "Reopen review" : "Send back to preparer"}</Button>
    </form>}
    {feedback && <p role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}
    {history.length > 0 && <details open><summary className="cursor-pointer font-medium">Review history</summary><label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={showAll} onChange={event => setShowAll(event.target.checked)} />Show all changes</label>
      <div className="overflow-x-auto"><table className="mt-2 w-full text-sm"><thead><tr className="border-b text-left"><th className="p-2">Revision</th><th className="p-2">Action</th><th className="p-2">User</th><th className="p-2">When</th><th className="p-2">Reason</th></tr></thead>
          <tbody>{history.filter(row => showAll || row.action !== "draft").map(row => <tr key={`${row.fiscal_start}:${row.revision}`} className="border-b"><td className="p-2">{row.revision}</td><td className="p-2">{row.action === "sign" ? "Approved" : row.action === "reopen" ? "Reopened" : "Draft saved"}</td><td className="p-2">{actorLabel(row.actor, actor, actorName, undefined, actorNames)}</td><td className="p-2 whitespace-nowrap">{row.occurred_at.slice(0, 10)}</td><td className="p-2">{row.reason ?? "—"}</td></tr>)}</tbody></table></div>
    </details>}
  </div>;
}
