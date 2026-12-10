"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FundingAccountChoice } from "./components/FundingAccountChoice";
import { DecisionConfirm } from "./components/DecisionConfirm";
import { ReviewActions } from "./components/ReviewActions";
import { ErrorBox, Field, OnboardingFeedback } from "./components/OnboardingCommon";
import { ReviewSkeleton, PreviewSkeleton } from "../components/PettyCashSkeletons";
import { useFundDecision, useFundRead } from "./hooks/useFunds";
import { OnboardingError } from "./providers/onboarding.api";
import type { Choice } from "./onboarding-types";
import type { FundDetails } from "./fund-types";
import { onboardingFieldError } from "./utils/onboardingFeedback";
import { FundStatusBadge } from "./components/FundStatusBadge";
import PettyCashApprovalQueue from "./PettyCashApprovalQueue";
import { dateOnly } from "../utils/dateTime";

const root = "onboarding-approval";
const PESO = "\u20B1";
function money(value: string) {
  const negative = value.startsWith("-");
  const [whole, cents = "00"] = value.replace(/^-/, "").split(".");
  return `${negative ? "-" : ""}${PESO}${BigInt(whole).toLocaleString("en-PH")}.${cents.padEnd(2, "0")}`;
}
export default function PettyCashOnboardingApprovalModule() {
  return <PettyCashApprovalQueue renderFund={(id, close, changed) => <FundApprovalReview key={id} id={id} onClose={close} onChanged={result => changed(result.fund.status === "ACTIVE"
    ? `${result.fund.docNo} approved and funded.${result.journal ? ` Establishment entry ${result.journal.number} was posted.` : ""}`
    : `${result.fund.docNo} rejected. The requester can review the reason and resubmit.`)} />} />;
}

function FundApprovalReview({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: (result: FundDetails) => void }) {
  const [funding, setFunding] = useState<Choice | null>(null), [remarks, setRemarks] = useState(""), [confirmed, setConfirmed] = useState(false), [confirming, setConfirming] = useState(false), [decision, setDecision] = useState<"approve" | "reject" | null>(null);
  const read = useFundRead<FundDetails>(`${root}/funds/${id}`);
  const selectedPreview = useFundRead<FundDetails>(funding ? `${root}/funds/${id}?fundingAccountId=${funding.id}` : null);
  const command = useFundDecision(), data = selectedPreview.data ?? read.data, fund = data?.fund;
  const preview = funding ? selectedPreview.data?.preview : read.data?.preview;
  const locked = command.busy || command.uncertain, pending = fund?.status === "PENDING";
  const conflict = command.error instanceof OnboardingError && command.error.status === 409;
  const reviewErrorTitle = decision === "reject" ? "Could not reject fund request" : decision === "approve" ? "Could not approve fund request" : "Could not complete fund decision";
  const fundingError = onboardingFieldError(command.error, "fundingAccountId") || onboardingFieldError(command.error, "fundingAccount");
  const remarksError = onboardingFieldError(command.error, "remarks") || onboardingFieldError(command.error, "reason");
  const departmentError = onboardingFieldError(command.error, "departmentId");
  const cashError = onboardingFieldError(command.error, "cashConfirmed");
  function reload() { setConfirmed(false); setConfirming(false); setDecision(null); command.clearError(); read.refresh(); selectedPreview.refresh(); }
  async function decide(action: "approve" | "reject") {
    if (!fund) return;
    setDecision(action);
    const payload = action === "approve" ? { version: fund.version, previewDigest: preview?.digest, fundingAccountId: funding?.id, cashConfirmed: confirmed, remarks } : { version: fund.version, reason: remarks };
    const result = await command.run(`${root}/funds/${id}/${action}`, payload); if (result) onChanged(result);
  }
  return <Dialog open onOpenChange={open => { if (!open && !locked) onClose(); }}><DialogContent showCloseButton={!locked} className="flex max-h-[88dvh] flex-col overflow-hidden sm:max-w-[900px]" onEscapeKeyDown={event => { if (locked) event.preventDefault(); }} onInteractOutside={event => { if (locked) event.preventDefault(); }}><DialogHeader><DialogTitle>{fund ? `${fund.docNo} · New fund request` : "New fund request"}</DialogTitle><DialogDescription>Review the request and entry before approving and funding.</DialogDescription></DialogHeader>
    <div className="min-h-0 flex-1 overflow-y-auto space-y-4 pb-4">
    {read.loading && <ReviewSkeleton />}<ErrorBox error={read.error || null} retry={reload} title="Could not load fund request" /><ErrorBox error={selectedPreview.error || null} retry={reload} title="Could not refresh the funding entry" /><ErrorBox error={command.error} title={reviewErrorTitle} showFields={false} action={conflict ? { label: "Reload review", onClick: reload } : undefined} />
    {departmentError && <OnboardingFeedback tone="error" title="Department already has a fund"><p>{departmentError}</p></OnboardingFeedback>}
    {data && fund && <><div><FundStatusBadge status={fund.status === "REJECTED" ? "Rejected" : pending ? "Pending" : "Approved"} /></div><div className="grid gap-4 rounded-lg bg-muted/40 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {[["Fund name", fund.name], ["Company", fund.company?.name || "Unassigned"], ["Department", fund.department?.name || "Not set"], ["Custodian", fund.custodian?.name || "Not set"], ["Requested by", `${fund.requestedBy?.name || "Not set"} · ${dateOnly(fund.createdAt)}`]].map(([label, value]) => <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 font-medium">{value}</p></div>)}
    </div><dl className="divide-y text-sm">{[["Imprest amount", money(fund.imprestAmount)], ["Maximum per voucher", money(fund.perVoucherLimit)], ["Approval required above", money(fund.approvalThreshold)], ["Fund account (GL)", fund.fundAccount ? `${fund.fundAccount.code} · ${fund.fundAccount.name}` : "Not set"], ["Custodian already holds", data.custodianActiveFunds?.length ? data.custodianActiveFunds.map(held => held.docNo).join(", ") : "No other active fund"]].map(([label, value]) => <div key={label} className="grid gap-1 py-3 sm:grid-cols-2"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}</dl>
      {pending && <><FundingAccountChoice selected={funding} disabled={locked} onSelect={choice => { setFunding(choice); setConfirmed(false); command.clearError(); }} error={fundingError} />
        <section className="space-y-3"><h2 className="font-medium">Entry on approval{preview ? ` · ${preview.accountingDate}` : ""}</h2>
          {funding && selectedPreview.loading && <PreviewSkeleton label="Updating journal preview" />}
          {preview && <>{preview.blockers.length > 0 && <OnboardingFeedback tone="warning" title="Approval is blocked">{preview.blockers.map((blocker, index) => <p key={`${blocker.code}:${blocker.field}:${index}`}>{blocker.message}</p>)}</OnboardingFeedback>}{preview.lines.length > 0 && <div className="overflow-x-auto"><table aria-label="Entry on approval" className="w-full text-sm"><thead><tr className="border-b"><th className="p-2 text-left">Account</th><th className="p-2 text-right">Debit</th><th className="p-2 text-right">Credit</th></tr></thead><tbody>{preview.lines.map((line, index) => <tr key={index} className="border-b"><td className="p-2">{line.account.code} · {line.account.name}</td><td className="whitespace-nowrap p-2 text-right">{line.debit === "0.00" ? "—" : money(line.debit)}</td><td className="whitespace-nowrap p-2 text-right">{line.credit === "0.00" ? "—" : money(line.credit)}</td></tr>)}</tbody></table></div>}</>}
        </section>
        {!data.canDecide && data.decisionBlocker && <OnboardingFeedback tone="warning" title="This request cannot be decided yet"><p>{data.decisionBlocker}</p></OnboardingFeedback>}
        <Field label="Remarks (required to reject)" id="fund-approval-remarks" value={remarks} onChange={value => { setRemarks(value); command.clearError(); }} maxLength={1000} disabled={locked} error={remarksError} />
      </>}
      {!pending && <p className="text-sm text-muted-foreground">This request has already been decided. Close the review to see its decision in the register.</p>}
    </>}
    {command.uncertain && <OnboardingFeedback tone="warning" title="Decision outcome is unconfirmed"><p>Retry the same decision to check its status and safely complete it.</p></OnboardingFeedback>}
    {confirming && pending && fund && preview && !command.uncertain && <DecisionConfirm title={`Approve and fund ${fund.docNo}?`} description="This activates the fund and posts the funding entry. It cannot be undone." items={[["Fund", `${fund.docNo} · ${fund.name}`], ["Department", fund.department?.name || "Not set"], ["Custodian", fund.custodian?.name || "Not set"], ["Imprest", money(fund.imprestAmount)], ["Funding account", funding ? `${funding.code} · ${funding.name}` : "Not selected"], ["Posting date", preview.accountingDate || "-"]]} confirmLabel="Approve and fund" busy={command.busy} onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); void decide("approve"); }} />}
    </div>
    <div className="shrink-0 [&>div]:static [&>div]:mt-0">
    <ReviewActions>{pending && data && !command.uncertain && <>
      <label className="flex w-full basis-full items-start gap-2 text-sm"><input aria-invalid={Boolean(cashError)} aria-describedby={cashError ? "fund-cash-confirmation-error" : undefined} type="checkbox" className="mt-1" checked={confirmed} disabled={locked || !data.canDecide || !preview?.ready} onChange={event => { setConfirmed(event.target.checked); command.clearError(); }} />I confirm the funding cash was transferred to the custodian.</label>
          {cashError && <p id="fund-cash-confirmation-error" className="w-full basis-full text-xs font-medium text-destructive">{cashError}</p>}
    </>}{command.uncertain ? <Button disabled={command.busy} onClick={async () => { const result = await command.retry(); if (result) onChanged(result); }}>{command.busy ? "Checking decision..." : "Retry decision"}</Button> : pending && !confirming && <>
      <Button disabled={locked || !data?.canDecide || !funding || !preview?.ready || !confirmed || Boolean(departmentError)} onClick={() => setConfirming(true)}>{command.busy ? "Submitting decision..." : "Approve and fund"}</Button>
      <Button variant="destructive" disabled={locked || !data?.canDecide || !remarks.trim()} onClick={() => void decide("reject")}>Reject</Button>
    </>}<Button variant="outline" disabled={locked} onClick={onClose}>Cancel</Button>{command.error && !locked && <Button variant="outline" onClick={reload}>Reload review</Button>}</ReviewActions>
    </div>
  </DialogContent></Dialog>;
}
