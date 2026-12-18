"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { accounts, balance, peso, type Entry } from "./ledger";
import { submitLedger } from "./ledger-api";
import { executeLedgerCommand } from "./ledger-api";
import { mutationError, mutationToast } from "./mutation-toast";
import type { LedgerRegisters } from "./server/registers";
import { certificateActiveAt } from "./certificates";
import { MasterData } from "./MasterData";

export type CapitalOperation = "shareTransfer" | "voidTransfer" | "declareDividend" | "payDividend" |
  "subscribe" | "subcollect" | "issueCertificate" | "callSubscription" | "capitalIncrease" | "contribution";
  const selectClass = "min-h-10 w-full min-w-0 rounded-md border bg-background px-2 py-2 text-sm";
const cashOptions = ["1000", "1010", "1020"].map(code => <option key={code} value={code}>{accounts[code]}</option>);

export function CapitalActions({ registers, defaultDate, entries, revision = 0, hideLauncher = false, initialType, initialTarget, onClose, canSubmit = true, canApprove = true }: {
  registers: LedgerRegisters; defaultDate: string; entries?: readonly Entry[]; revision?: number;
  hideLauncher?: boolean; initialType?: CapitalOperation; initialTarget?: string; onClose?: () => void; canSubmit?: boolean; canApprove?: boolean;
}) {
  const router = useRouter();
  const [type, setType] = useState<CapitalOperation | null>(initialType ?? null);
  const [date, setDate] = useState(defaultDate);
  const [source, setSource] = useState("deposit");
  const [kind, setKind] = useState("unissued");
  const [seller, setSeller] = useState(registers.certs.find(row => row.id === initialTarget && certificateActiveAt(row, defaultDate))?.holderId ??
    registers.certs.find(row => certificateActiveAt(row, defaultDate))?.holderId ?? "");
  const [buyer, setBuyer] = useState("");
  const [newHolderOpen, setNewHolderOpen] = useState(false);
  const [callTarget, setCallTarget] = useState(initialTarget ?? "");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>();
  const active = registers.certs.filter(row => certificateActiveAt(row, date));
  const sellers = registers.holders.filter(row => row.active !== false && !row.inactive && active.some(cert => cert.holderId === row.id));
  const reversible = registers.transfers.filter(row => row.date <= date && !row.voidedAt);
  const payable = registers.dividends.filter(row => row.date <= date && !row.paidAt && !row.cancelled);
  const subscriptions = registers.subs.filter(row => !("cancelled" in row && row.cancelled) && row.date <= date);
  const outstanding = subscriptions.filter(row => !entries || balance(entries, "3020", row.id, date) > 0.004);
  const ready = subscriptions.filter(row => !row.issuedAt && (!entries || balance(entries, "3020", row.id, date) <= 0.004));
  const holder = (id: string) => registers.holders.find(row => row.id === id)?.name ?? id;
  const increases = registers.corp.increases as { id: string; date: string; secRef: string }[];
  const calledSub = registers.subs.find(row => row.id === callTarget);
  const options: [CapitalOperation, string, boolean][] = [
    ["contribution", "Deposit / advance / opening balance", true],
    ["subscribe", "Record subscription", registers.holders.length > 0],
    ["subcollect", "Subscription payment", outstanding.length > 0],
    ["callSubscription", "Call subscription payment", outstanding.length > 0],
    ["issueCertificate", "Issue stock certificate", ready.length > 0],
    ["capitalIncrease", "Record capital increase", canApprove],
    ["shareTransfer", "Transfer shares", canApprove && active.length > 0 && registers.holders.length > 1],
    ["voidTransfer", "Void a transfer", canApprove && reversible.length > 0],
    ["declareDividend", "Declare dividend", canApprove],
    ["payDividend", "Pay dividend", canApprove && payable.length > 0],
  ];
  const close = () => { setType(null); onClose?.(); };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!type || saving) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const number = (key: string) => Number(form.get(key));
    if (type === "shareTransfer" && !form.getAll("targets").length) { mutationError("Please select at least one surrendered certificate."); return; }
    setSaving(true);
    try {
      let result;
      if (type === "callSubscription" || type === "capitalIncrease") {
        const entity = type === "callSubscription" ? "calls" : "capitalIncreases";
        const revisions = (registers as LedgerRegisters & { masterRevisions?: Record<string, number> }).masterRevisions;
        result = await executeLedgerCommand({ type: "master", entity,
          operation: "upsert", revision: revisions?.[entity] ?? revision, value: type === "callSubscription" ? {
            subId: text("target"), date, dueDate: text("dueDate"), boardRef: text("boardRef"),
          } : { date, to: number("to"), secRef: text("secRef") } });
      } else if (type === "subscribe") {
        result = await submitLedger("subscribe", { date, holderId: text("holderId"), shares: number("shares"), price: number("price"),
          paid: number("paid"), account: text("account"), kind, incId: kind === "increase" ? text("incId") : "",
          fromDeposits: number("fromDeposits"), callDue: text("callDue") || undefined });
      } else if (type === "issueCertificate") {
        result = await submitLedger("issue-certificate", { date, target: text("target"), certNo: text("certNo") });
      } else if (type === "subcollect" || type === "contribution") {
        const target = text("target");
        result = await submitLedger("cash", { type, date, account: text("account"), target,
          amount: text("amount") ? number("amount") : entries && target ? balance(entries, "3020", target, date) : 0,
           memo: text("memo"), source: type === "contribution" ? source : undefined,
           secCriteriaMet: type === "contribution" && form.has("secCriteriaMet"),
           secApplicationRef: type === "contribution" && source === "deposit" ? text("secApplicationRef") : undefined,
           requestedShares: type === "contribution" && source === "deposit" ? number("requestedShares") : undefined });
      } else {
        const input = type === "shareTransfer" ? {
          targets: form.getAll("targets"), toId: text("toId"), shares: number("shares"), price: text("price") ? number("price") : undefined,
          carRef: text("carRef"), deedRef: text("deedRef") || undefined, buyerNo: text("buyerNo"), balanceNo: text("balanceNo") || undefined,
        } : type === "voidTransfer" ? { target: text("target"), reason: text("reason"),
          evidenceRef: text("evidenceRef") || undefined, confirmHistorical: form.has("confirmHistorical") }
          : type === "declareDividend" ? { perShare: number("perShare"), payDate: text("payDate"), recordDate: text("recordDate"),
            boardRef: text("boardRef"), confirmUnrestricted: form.has("confirmUnrestricted") }
          : { target: text("target"), account: text("account") };
        result = await submitLedger("capital", { ...input, type, date });
      }
      mutationToast(result.ok, result.ok ? "number" in result && result.number ? `JE-${result.number} posted.` : "Capital register updated." : result.message); setFeedback(undefined);
      if (result.ok) { close(); router.refresh(); }
    } catch { mutationError("Save could not be confirmed. Refresh before retrying."); setFeedback(undefined); }
    finally { setSaving(false); }
  }
  if (hideLauncher && !type && !feedback) return null;
  return <Card className={hideLauncher ? "contents" : undefined}>
    {!hideLauncher && <CardHeader><CardTitle>{type ? options.find(row => row[0] === type)?.[1] : "Capital actions"}</CardTitle></CardHeader>}
    <CardContent className={hideLauncher ? "space-y-3 p-0" : "space-y-3"}>
       {!type && !hideLauncher && <div className="flex flex-wrap gap-2">{options.map(([value, label, enabled]) =>
         <Button key={value} variant="outline" disabled={!enabled || !canSubmit} title={!canSubmit ? "Transactional posting service is unavailable." : !enabled ? "Approval permission or prerequisite records are missing." : undefined} onClick={() => { setType(value); setFeedback(undefined); }}>{label}</Button>)}</div>}
      {newHolderOpen && <MasterData registers={registers} kind="holder" hideLauncher initialOpen formOnly
        onClose={() => setNewHolderOpen(false)} onSaved={id => setBuyer(id)} />}
      {type && <form data-transfer-form={type === "shareTransfer" ? "" : undefined} hidden={newHolderOpen} onSubmit={submit} className={newHolderOpen ? "hidden" : type === "shareTransfer" ? "grid gap-3 sm:grid-cols-3" : "grid gap-3"}>
        {type === "shareTransfer" && <div className="flex flex-wrap justify-between gap-2 sm:col-span-3"><Button type="button" variant="ghost" onClick={close}>← Back</Button><span className="text-xs text-muted-foreground">RCC Secs. 62–63, 73 · NIRC Sec. 175</span></div>}
        <label>{type === "declareDividend" ? "Declaration date" : "Date"}<Input type="date" required value={date} onChange={event => setDate(event.target.value)} /></label>
        {type === "contribution" && <>
          <label className="grid gap-1">Nature<select className={selectClass} value={source} onChange={event => setSource(event.target.value)}>
            <option value="deposit">Deposit for future stock subscription</option><option value="advance">Advance from stockholder</option><option value="opening">Opening balance</option>
          </select></label>
          <label>Amount<Input name="amount" type="number" min="0.01" step="0.01" required /></label>
           <label className="grid gap-1">Deposit to<select name="account" required className={selectClass}>{cashOptions}</select></label>
           <label className="sm:col-span-2">{source === "opening" ? "Opening balance source / reference" : source === "advance" ? "Stockholder name / advance reference" : "Stockholder name / SEC deposit reference"}<Input name="memo" required maxLength={250}
             placeholder={source === "opening" ? "e.g. Opening trial balance FY2026" : source === "advance" ? "e.g. Juan Dela Cruz — agreement 2026-001" : "e.g. Juan Dela Cruz — SEC application DEMO-001"} /></label>
           {source === "deposit" && <fieldset className="grid items-end gap-3 sm:col-span-2 sm:grid-cols-2"><legend>SEC equity classification criteria</legend>
            <label>Shares requested<Input name="requestedShares" type="number" min="1" step="1" required /></label>
            <label>Filed / approved SEC increase application reference<Input name="secApplicationRef" required maxLength={200} /></label>
            <label className="flex items-center gap-2 sm:col-span-2"><input name="secCriteriaMet" type="checkbox" required />Unissued authorized shares are insufficient and an application for increase is filed or approved.</label>
            <p className="text-sm text-muted-foreground sm:col-span-2">The server verifies these criteria. Otherwise record a stockholder advance, a liability, not equity.</p>
          </fieldset>}
        </>}
        {type === "subscribe" && <>
          <label className="grid gap-1">Subscriber<select name="holderId" required className={selectClass}><option value="">Choose stockholder</option>{registers.holders.map(row => <option key={row.id} value={row.id} disabled={row.active === false || row.inactive}>{row.name}{row.active === false || row.inactive ? " (inactive)" : ""}</option>)}</select></label>
          <label>Number of shares<Input name="shares" type="number" min="1" step="1" required /></label>
          <label>Price per share<Input name="price" type="number" min={registers.corp.par} step="0.000001" defaultValue={registers.corp.par} required /></label>
          <label className="grid gap-1">Source of shares<select className={selectClass} value={kind} onChange={event => setKind(event.target.value)}>
            <option value="unissued">Unissued authorized shares</option><option value="increase">Approved capital increase</option><option value="incorporation">At incorporation</option>
          </select></label>
          {kind === "increase" && <label className="grid gap-1">Approved capital increase<select name="incId" required className={selectClass}>
            <option value="">Choose SEC approval</option>{increases.map(row => <option key={row.id} value={row.id}>{row.date} · {row.secRef}</option>)}</select></label>}
          <label>Cash paid now<Input name="paid" type="number" min="0" step="0.01" defaultValue="0" required /></label>
          <label className="grid gap-1">Deposit to<select name="account" required className={selectClass}>{cashOptions}</select></label>
          <label>Applied from deposits for future subscription<Input name="fromDeposits" type="number" min="0" step="0.01" defaultValue="0" required /></label>
          <label>Contract balance due date<Input name="callDue" type="date" /></label>
          <p className="text-sm text-muted-foreground sm:col-span-2">Par {peso(registers.corp.par)}; any premium is additional paid-in capital. Original-issue DST attaches to all subscribed shares, including unpaid shares. At incorporation the Form 2000 deadline follows the SEC registration month.</p>
        </>}
        {(type === "subcollect" || type === "callSubscription" || type === "issueCertificate") && <>
          <label className="grid gap-1">{type === "issueCertificate" ? "Fully paid subscription" : "Unpaid subscription"}<select name="target" required className={selectClass} defaultValue={initialTarget ?? ""} onChange={event => setCallTarget(event.target.value)}>
            <option value="">Choose subscription</option>{(type === "issueCertificate" ? ready : outstanding).map(row => <option key={row.id} value={row.id}>
              {holder(row.holderId)} · {row.date} · {row.shares.toLocaleString()} shares{entries ? ` · balance ${peso(balance(entries, "3020", row.id, date))}` : ""}</option>)}
          </select></label>
          {type === "subcollect" && <><label>Amount (blank = full balance)<Input name="amount" type="number" min="0.01" step="0.01" required={!entries} /></label>
            <label className="grid gap-1">Deposit to<select name="account" required className={selectClass}>{cashOptions}</select></label><label>Memo<Input name="memo" maxLength={250} /></label></>}
          {type === "issueCertificate" && <label>Certificate number<Input name="certNo" required maxLength={40} pattern="[A-Za-z0-9-]+" /></label>}
          {type === "callSubscription" && <><label>Payment due date<Input key={`${callTarget}:due`} name="dueDate" type="date" min={date} defaultValue={calledSub?.callDue} required /></label>
            <label>Board resolution reference<Input key={`${callTarget}:ref`} name="boardRef" required maxLength={200} defaultValue={calledSub && "callRef" in calledSub ? String(calledSub.callRef) : ""} /></label>
            <p className="text-sm text-muted-foreground sm:col-span-2">Unpaid subscriptions become delinquent 30 days after the due date. The server retains the call history.</p></>}
        </>}
        {type === "capitalIncrease" && <>
          <label>New total authorized shares<Input name="to" type="number" min={registers.corp.authorized + 1} step="1" defaultValue={registers.corp.authorized * 2} required /></label>
          <label>SEC approval reference<Input name="secRef" required maxLength={200} /></label>
          <p className="text-sm text-muted-foreground sm:col-span-2">Record only after SEC approval of amended articles. The 25% subscribed / 25% paid tests are shown in the capital workpapers; this does not file an SEC application.</p>
        </>}
        {type === "shareTransfer" && <>
          <label className="grid gap-1">Transferor (seller)<select className={selectClass} value={seller} onChange={event => setSeller(event.target.value)} required>
            <option value="">Choose seller</option>{sellers.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          <label className="order-none grid gap-1">Transferee (buyer)<select name="toId" required className={selectClass} value={buyer}
            onChange={event => { if (event.target.value === "__new") setNewHolderOpen(true); else setBuyer(event.target.value); }}>
            <option value="">Choose transferee</option>{registers.holders.filter(row => row.id !== seller).map(row => <option key={row.id} value={row.id} disabled={row.active === false || row.inactive}>{row.name}{row.active === false || row.inactive ? " (inactive)" : ""}</option>)}
            <option value="__new">New stockholder...</option>
          </select></label>
          <fieldset key={`${seller}:${date}`} className="space-y-2 rounded-md border p-3 sm:col-span-3"><legend>Certificates surrendered <span className="text-red-600">*</span></legend>
            {active.filter(row => row.holderId === seller).map(row => <label key={row.id} className="flex items-center gap-2"><input name="targets" type="checkbox" value={row.id} defaultChecked={row.id === initialTarget || active.filter(cert => cert.holderId === seller).length === 1} />Certificate {row.no} · {row.shares.toLocaleString()} shares · issued {row.date}</label>)}
          </fieldset>
          <label>Shares transferred<Input name="shares" type="number" min="1" step="1" required /></label>
          <label>Price per share (optional)<Input name="price" type="number" min="0" step="0.01" /></label>
          <label>BIR eCAR number<Input name="carRef" maxLength={120} required /></label>
          <label>Deed of sale or assignment<Input name="deedRef" maxLength={200} /></label>
          <label>New certificate no. (transferee)<Input name="buyerNo" maxLength={40} required defaultValue={String(Math.max(0, ...registers.certs.map(row => Number(row.no) || 0)) + 1).padStart(3, "0")} /></label>
          <label>Balance certificate no. (seller)<Input name="balanceNo" maxLength={40} defaultValue={String(Math.max(0, ...registers.certs.map(row => Number(row.no) || 0)) + 2).padStart(3, "0")} /></label>
          <p className="text-sm text-muted-foreground sm:col-span-3">Only fully paid, certificated shares may be transferred. Record the surrender of the original certificates and issue replacement certificates to the transferee and, where applicable, the seller. Verify the deed and BIR eCAR before registration in the stock and transfer book. Seller&apos;s DST under NIRC Sec. 175 is a reference amount, not an expense of the corporation.</p>
        </>}
        {type === "voidTransfer" && <>
          <label className="grid gap-1">Transfer<select name="target" required className={selectClass} defaultValue={initialTarget}>{reversible.map(row => <option key={row.id} value={row.id}>{row.date} · {row.carRef}</option>)}</select></label>
          <label>Reason<Input name="reason" maxLength={500} required /></label>
          <label>Historical correction evidence reference<Input name="evidenceRef" maxLength={200} /></label>
          <label className="flex items-center gap-2 sm:col-span-2"><input name="confirmHistorical" type="checkbox" />For an imported transfer, I verified source documents and the certificate chain. Subsequent transfers and dividend dependencies still block correction.</label>
        </>}
        {type === "declareDividend" && <>
          <label>Record date<Input name="recordDate" type="date" min={date} required defaultValue={defaultDate} /></label>
          <label>Cash dividend per share<Input name="perShare" type="number" min="0.000001" step="0.000001" required /></label>
          <label>Scheduled payment date<Input name="payDate" type="date" min={date} required defaultValue={defaultDate} /></label>
          <label>Board resolution reference<Input name="boardRef" maxLength={200} required /></label>
          <label className="flex items-center gap-2 sm:col-span-2"><input name="confirmUnrestricted" type="checkbox" required />I confirmed earnings available for this dividend are unrestricted.</label>
        </>}
        {type === "payDividend" && <>
          <label className="grid gap-1">Declaration<select name="target" required className={selectClass} defaultValue={initialTarget}>{payable.map(row => <option value={row.id} key={row.id}>{row.date} · {peso(row.gross)}</option>)}</select></label>
          <label className="grid gap-1">Paying cash account<select name="account" required className={selectClass}>{cashOptions}</select></label>
          <p className="text-sm text-muted-foreground sm:col-span-2">Withholding follows stockholder type. Cash dividends on delinquent subscriptions first settle the unpaid subscription balance.</p>
        </>}
        <div className={`flex justify-end gap-2 ${type === "shareTransfer" ? "sm:col-span-3" : ""}`}><Button type="submit" disabled={saving || !canSubmit} title={!canSubmit ? "Transactional posting service is unavailable." : undefined}>{saving ? "Saving..." : type === "subcollect" ? "Record payment" : type === "shareTransfer" ? "Record transfer" : options.find(row => row[0] === type)?.[1]}</Button>
          <Button type="button" variant="outline" className={type === "shareTransfer" ? "order-first" : undefined} disabled={saving} onClick={close}>Cancel</Button></div>
      </form>}
      {feedback && <p role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}
    </CardContent>
  </Card>;
}
