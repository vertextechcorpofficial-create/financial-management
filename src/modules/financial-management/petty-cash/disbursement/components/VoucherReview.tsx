"use client";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useFundDecision, useFundRead } from "../hooks/useFunds";
import { OnboardingError } from "../providers/onboarding.api";
import { ErrorBox, Field, OnboardingFeedback } from "./OnboardingCommon";
import { ReviewActions } from "./ReviewActions";
import { VoucherReviewSkeleton } from "../../components/PettyCashSkeletons";
import { VoucherSupportingDocuments } from "./VoucherSupportingDocuments";
import { onboardingFieldError } from "../utils/onboardingFeedback";
import { voucherCents, voucherMoney } from "../utils/voucherMoney";
import type { VoucherOperations, VoucherRevision } from "../voucher-types";
import { dateTime } from "../../utils/dateTime";

export const voucherStatus = (state: string) => ({ FOR_APPROVAL: "For approval", UNREPLENISHED: "Unreplenished", DRAFT: "Draft · Unpaid", VOID: "Void", REJECTED: "Rejected", SUBMITTED: "Submitted", REPLENISHED: "Replenished" }[state] || state);
export { voucherMoney } from "../utils/voucherMoney";
const statusTone: Record<string, string> = {
  DRAFT: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  FOR_APPROVAL: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  UNREPLENISHED: "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  SUBMITTED: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  REPLENISHED: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  REJECTED: "border-destructive/30 bg-destructive/10 text-destructive",
  VOID: "border-muted-foreground/30 bg-muted text-muted-foreground",
};
function StatusBadge({ state }: { state: string }) { return <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${statusTone[state] || "border-border bg-muted"}`}>{voucherStatus(state)}</span>; }

export function ReceiptTable({ revision }: { revision: VoucherRevision }) {
  const p = revision.saved;
  return <div className="overflow-x-auto"><table className="w-full text-left text-sm [&_th]:p-2 [&_th]:font-medium [&_td]:p-2"><thead className="border-y bg-muted/30"><tr>{["Document", "Receipt no.", "Expense account", "Amount", "VAT", "EWT"].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{p.lines.map(line => <tr key={line.key} className="border-b align-top"><td>{line.documentType.replaceAll("_", " ")}</td><td>{line.receiptNo}</td><td>{line.account.code} · {line.account.name}</td><td className="whitespace-nowrap">{voucherMoney(line.amounts.gross)}</td><td className="whitespace-nowrap">{voucherMoney(line.amounts.inputVat)}</td><td className="whitespace-nowrap">{voucherMoney(line.amounts.ewt)}{line.taxSnapshot.ewt.code && <small className="block text-muted-foreground">{line.taxSnapshot.ewt.code} · {line.taxSnapshot.ewt.rate}%</small>}</td></tr>)}</tbody><tfoot><tr className="border-b"><th colSpan={3}>Total</th><td>{voucherMoney(p.totals.gross)}</td><td>{voucherMoney(p.totals.inputVat)}</td><td>{voucherMoney(p.totals.ewt)}</td></tr><tr><th colSpan={5}>Net cash payable</th><td className="whitespace-nowrap font-semibold">{voucherMoney(p.totals.netCash)}</td></tr></tfoot></table></div>;
}

export function VoucherReview({ id, review, onClose, onEdit, onChanged }: { id: number; review: boolean; onClose: () => void; onEdit?: (record: VoucherOperations) => void; onChanged: (record: VoucherOperations) => void }) {
  const resource = review ? `disbursement-approval/requests/${id}` : `disbursement/vouchers/${id}`;
  const read = useFundRead<VoucherOperations>(review ? resource : `${resource}/workflow`), command = useFundDecision<VoucherOperations>();
  const [reason, setReason] = useState(""), [remarks, setRemarks] = useState(""), [confirmed, setConfirmed] = useState(false), [voiding, setVoiding] = useState(false), [confirming, setConfirming] = useState(false), [pendingAction, setPendingAction] = useState<"approve" | "reject" | "void" | null>(null), [reasonAttempted, setReasonAttempted] = useState(false);
  const data = read.data, target = data ? review && data.proposed ? data.proposed : data.effective : null;
  const locked = command.busy || command.uncertain;
  const canApprove = !locked && data?.actions.approve && (confirmed || voucherCents(data.cashDelta) === 0n);
  const approvalInFlight = useRef(false);
  const retryDecision = useRef<HTMLButtonElement>(null);
  const conflict = command.error instanceof OnboardingError && command.error.status === 409;
  const remarksError = onboardingFieldError(command.error, "remarks") || onboardingFieldError(command.error, "reason");
  const reasonError = reasonAttempted && !reason ? "Select a rejection reason." : undefined;
  const cashError = onboardingFieldError(command.error, "cashConfirmed");
  const errorTitle = pendingAction === "approve" ? "Could not approve voucher" : pendingAction === "reject" ? "Could not reject voucher" : pendingAction === "void" ? "Could not void voucher" : "Could not complete voucher action";
  const print = <Button type="button" variant="outline" asChild><a href={`/api/fm/petty-cash/${resource}/print`} target="_blank" rel="noreferrer">Print</a></Button>;
  function notify(result: VoucherOperations, action: "approve" | "reject" | "void", originalCash = "0.00") {
    if (action === "reject") toast.success(`${result.voucher.docNo} rejected. The custodian can correct and resubmit.`);
    else if (action === "void") toast.success(`${result.voucher.docNo} voided.${voucherCents(originalCash) > 0n ? ` ${voucherMoney(originalCash)} was returned to the cash box.` : ""}`);
    else { const delta = voucherCents(data?.cashDelta || "0.00"); toast.success(`${result.voucher.docNo} approved.${delta === 0n ? " No cash movement was required." : delta > 0n ? ` ${voucherMoney(data!.cashDelta)} paid.` : ` ${voucherMoney(data!.cashDelta.replace("-", ""))} returned to the cash box.`}`); }
  }
  async function decide(action: "approve" | "reject" | "void") {
    if (!data) return; setPendingAction(action); command.clearError();
    const originalCash = data.paidNetCash;
    const payload = action === "approve" ? { version: data.voucher.version, previewToken: data.reviewToken, reason: remarks.trim(), cashConfirmed: confirmed || voucherCents(data.cashDelta) === 0n } : { version: data.voucher.version, previewToken: data.reviewToken, reason: action === "void" ? `${reason}${remarks.trim() ? `: ${remarks.trim()}` : ""}` : `${reason}${remarks.trim() ? `: ${remarks.trim()}` : ""}`, cashConfirmed: action === "void" ? confirmed : confirmed || voucherCents(data.cashDelta) === 0n };
    const result = await command.run(`${resource}/${action}`, payload);
    if (result) { notify(result, action, originalCash); onChanged(result); }
    return result;
  }
  async function confirmApproval() {
    if (!canApprove || approvalInFlight.current) return;
    approvalInFlight.current = true;
    try {
      if (!await decide("approve")) setConfirming(false);
    } finally {
      approvalInFlight.current = false;
    }
  }
  function startReject() {
    if (!data?.actions.reject) return;
    if (!reason) { setReasonAttempted(true); command.clearError(); return; }
    void decide("reject");
  }
  async function retry() { if (!pendingAction) return; const result = await command.retry(); if (result) { notify(result, pendingAction, data?.paidNetCash || "0.00"); onChanged(result); } }
  return <Dialog open onOpenChange={open => { if (!open && !locked) onClose(); }}><DialogContent showCloseButton={false} className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-[1000px]" onEscapeKeyDown={event => { if (locked) event.preventDefault(); }} onInteractOutside={event => { if (locked) event.preventDefault(); }}><DialogHeader><DialogTitle>{data ? `${data.voucher.docNo} · ${review ? data.proposed ? "Changes after approval" : "Voucher approval" : "Petty cash voucher"}` : "Voucher details"}</DialogTitle><DialogDescription className="flex flex-wrap items-center gap-2">{data && <StatusBadge state={data.voucher.state} />}{data?.proposed ? <span>Changes proposed</span> : null}</DialogDescription></DialogHeader>
    <div role="region" aria-label="Voucher review details" className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-4">
    {read.loading && <VoucherReviewSkeleton />}<ErrorBox error={read.error || null} retry={read.refresh} title="Could not load voucher" /><ErrorBox error={command.error} title={errorTitle} showFields={false} action={conflict ? { label: "Reload review", onClick: () => { setConfirmed(false); setConfirming(false); command.clearError(); read.refresh(); } } : undefined} />
    {data && target && <><div className="grid gap-4 rounded-lg bg-muted/30 p-4 text-sm sm:grid-cols-4">{[["Fund", `${data.fundDocNo} · ${data.fundName}`], ["Payee", target.saved.payee.name], ["Payee TIN", String(target.saved.payee.details.tin || "Not set")], ["Voucher date", target.saved.date], ["Prepared by", target.preparedBy], ["Approved by", data.decidedBy || "Not yet decided"], ["Actual cash paid", voucherMoney(data.paidNetCash)]].map(([label, value]) => <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 font-medium">{value}</p></div>)}</div><p className="text-sm"><span className="block text-xs text-muted-foreground">Particulars</span>{target.saved.particulars}</p>
      {data.reason && <p className="rounded-lg border p-3 text-sm">{voucherStatus(data.voucher.state)}: {data.reason}</p>}<ReceiptTable revision={target} />
      {(review || target.attachments.length > 0) && <VoucherSupportingDocuments key={target.id} revision={target} resource={`/api/fm/petty-cash/${resource}`} />}
      {review && data.proposed && <section className="space-y-2"><h2 className="font-medium">What changed</h2><div className="overflow-x-auto"><table className="w-full text-left text-sm [&_th]:p-2 [&_td]:p-2"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>{[["Date", data.effective.saved.date, target.saved.date], ["Payee", data.effective.saved.payee.name, target.saved.payee.name], ["Particulars", data.effective.saved.particulars, target.saved.particulars], ["Receipts", data.effective.saved.lines.map(line => line.receiptNo).join(", "), target.saved.lines.map(line => line.receiptNo).join(", ")], ["Gross", voucherMoney(data.effective.saved.totals.gross), voucherMoney(target.saved.totals.gross)], ["Input VAT", voucherMoney(data.effective.saved.totals.inputVat), voucherMoney(target.saved.totals.inputVat)], ["EWT", voucherMoney(data.effective.saved.totals.ewt), voucherMoney(target.saved.totals.ewt)], ["Cash difference", "—", voucherMoney(data.cashDelta)]].map(([label, before, after]) => <tr key={label} className="border-t"><th>{label}</th><td>{before}</td><td className={before === after ? "" : "font-semibold"}>{after}</td></tr>)}</tbody></table></div><p className="text-sm text-muted-foreground">Approved values and cash remain effective until these changes are accepted. Rejecting changes keeps the previous version.</p></section>}
      {data.revisions.length > 1 && <details className="rounded-lg border p-3 text-sm"><summary className="cursor-pointer font-medium">Revision history</summary><div className="mt-2 space-y-2">{data.revisions.map(revision => <div key={revision.id} className="border-t py-2"><strong>Revision {revision.number} · {revision.state}</strong><p>{revision.preparedBy} · {dateTime(revision.preparedAt)}</p><p>{revision.decidedBy} {revision.reason}</p><p>Gross {voucherMoney(revision.saved.totals.gross)} · Net {voucherMoney(revision.saved.totals.netCash)}</p></div>)}</div></details>}
      {review && data.blockers.length > 0 && <OnboardingFeedback tone="warning" title="Approval is blocked">{data.blockers.map((blocker, index) => <p key={index}>{blocker}</p>)}</OnboardingFeedback>}
      {review && <div className="space-y-3 rounded-lg border p-4"><div className="grid gap-3 sm:grid-cols-2"><div><label htmlFor="voucher-reason" className="text-sm">Reason, if rejecting</label><select id="voucher-reason" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={reason} disabled={locked} aria-invalid={Boolean(reasonError)} aria-describedby={reasonError ? "voucher-reason-error" : undefined} onChange={event => { setReason(event.target.value); setReasonAttempted(false); command.clearError(); }}><option value="">Select rejection reason</option>{["Not a petty cash expense", "Insufficient support", "Amount not reasonable", "Wrong expense account", "Other"].map(value => <option key={value}>{value}</option>)}</select>{reasonError && <p id="voucher-reason-error" className="mt-1 text-xs font-medium text-destructive">{reasonError}</p>}</div><Field label="Remarks" id="voucher-remarks" value={remarks} maxLength={800} disabled={locked} error={remarksError} onChange={value => { setRemarks(value); command.clearError(); }} /></div>
        {voucherCents(data.cashDelta) !== 0n && <><label className="flex items-start gap-2 text-sm"><input aria-invalid={Boolean(cashError)} aria-describedby={cashError ? "voucher-cash-error" : undefined} type="checkbox" checked={confirmed} disabled={locked} onChange={event => { setConfirmed(event.target.checked); command.clearError(); }} />{voucherCents(data.cashDelta) < 0n ? "I confirm the cash difference was returned to the cash box." : `I confirm ${voucherMoney(data.cashDelta)} was paid to the payee.`}</label>{cashError && <p id="voucher-cash-error" className="text-xs font-medium text-destructive">{cashError}</p>}</>}
      </div>}
      {voiding && <div className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4"><OnboardingFeedback tone="warning" title="Void this voucher?"><p>The voucher will be cancelled and cannot be used for replenishment. Confirm any cash return before continuing.</p></OnboardingFeedback><div className="grid gap-3 sm:grid-cols-2"><div><label htmlFor="voucher-void-reason" className="text-sm">Void reason</label><select id="voucher-void-reason" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={reason} disabled={locked} onChange={event => { setReason(event.target.value); command.clearError(); }}>{["Wrong amount", "Duplicate entry", "Wrong account", "Invalid receipt", "Purchase cancelled"].map(value => <option key={value}>{value}</option>)}</select></div><Field label="Remarks" id="voucher-void-remarks" value={remarks} maxLength={800} disabled={locked} error={remarksError} onChange={value => { setRemarks(value); command.clearError(); }} /></div>{voucherCents(data.paidNetCash) > 0n && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={locked} onChange={event => { setConfirmed(event.target.checked); command.clearError(); }} />I confirm {voucherMoney(data.paidNetCash)} was returned to the cash box.</label>}</div>}
      {!review && !voiding && <p className="text-sm text-muted-foreground">Review this voucher to see available actions, supporting details, and cash status.</p>}
    </>}
    {command.uncertain && <OnboardingFeedback tone="warning" title="Decision outcome is unconfirmed"><p>Retry the same action to check its status safely.</p></OnboardingFeedback>}
    </div>
    <AlertDialog open={confirming} onOpenChange={open => { if (locked || approvalInFlight.current) return; if (open) setReasonAttempted(false); setConfirming(open); }}>
    <div className="shrink-0 [&>div]:static [&>div]:mt-0">
    <ReviewActions>{command.uncertain ? <Button ref={retryDecision} type="button" disabled={command.busy} onClick={() => void retry()}>{command.busy ? "Checking decision..." : "Retry decision"}</Button> : data && <>{review ? <><AlertDialogTrigger asChild><Button type="button" disabled={!canApprove}>{data.proposed ? "Approve changes" : "Approve and pay"}</Button></AlertDialogTrigger><Button type="button" variant="destructive" disabled={locked || !data.actions.reject} onClick={startReject}>{data.proposed ? "Reject changes" : "Reject"}</Button></> : <>{!voiding && onEdit && data.actions.edit && <Button type="button" variant="outline" disabled={locked} onClick={() => onEdit(data)}>Edit</Button>}{data.actions.void && !voiding && <Button type="button" variant="destructive" disabled={locked} onClick={() => { setVoiding(true); setReason("Wrong amount"); setReasonAttempted(false); setConfirmed(false); }}>Void</Button>}</>}{voiding && <Button type="button" variant="destructive" disabled={locked || voucherCents(data.paidNetCash) > 0n && !confirmed} onClick={() => void decide("void")}>Confirm void</Button>}{!locked && print}</>}
      <Button type="button" variant="outline" disabled={locked} onClick={onClose}>{review ? "Cancel" : "Close"}</Button></ReviewActions>
    </div>
    {review && data && target && <AlertDialogContent
      className="flex max-h-[90dvh] min-w-0 flex-col gap-3 overflow-hidden p-4 sm:p-6"
      onEscapeKeyDown={event => { if (locked || approvalInFlight.current) event.preventDefault(); }}
      onCloseAutoFocus={event => {
        if (!retryDecision.current) return;
        event.preventDefault();
        retryDecision.current.focus({ preventScroll: true });
      }}
    >
      <AlertDialogHeader className="shrink-0">
        <AlertDialogTitle>{`${data.proposed ? "Approve changes to" : "Approve"} ${data.voucher.docNo}?`}</AlertDialogTitle>
        <AlertDialogDescription>{data.proposed ? "Accepting these changes makes the new values and cash difference effective." : "This records the confirmed cash payment. It cannot be undone."}</AlertDialogDescription>
      </AlertDialogHeader>
      <dl className="grid min-h-0 grid-cols-2 gap-3 overflow-y-auto overscroll-contain text-sm sm:grid-cols-3">
        {[["Fund", `${data.fundDocNo} · ${data.fundName}`], ["Payee", target.saved.payee.name], ["Cash to pay / (return)", voucherMoney(data.cashDelta)], ["Gross", voucherMoney(target.saved.totals.gross)], ["Net cash", voucherMoney(target.saved.totals.netCash)]].map(([label, value]) => <div key={label} className="min-w-0 break-words"><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 font-medium">{value}</dd></div>)}
      </dl>
      <AlertDialogFooter className="shrink-0">
        <AlertDialogCancel type="button" disabled={locked}>Cancel</AlertDialogCancel>
        <Button type="button" disabled={!canApprove} onClick={() => void confirmApproval()}>
          {command.busy ? "Saving..." : data.proposed ? "Confirm changes" : "Confirm and pay"}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>}
    </AlertDialog>
  </DialogContent></Dialog>;
}
