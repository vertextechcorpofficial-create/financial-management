"use client";
// Source-sync marker: keep this module entrypoint in promotion deltas.

import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BarChart3, Check, Download, HeartHandshake, Landmark, LockKeyhole, RefreshCcw, ReceiptText, Save, ShieldCheck, WalletCards } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { accounts, balance, fiscalDates, journalCsv, journalDebitTotal, peso, type Entry } from "./ledger";
import type { LedgerRegisters } from "./server/registers";
import { INVESTMENT_DONATIONS_WORKSPACES, type WorkspaceKey } from "./workspaces";
import { type CashAction } from "./cash-commands";
import { submitLedger } from "./ledger-api";
import type { ReconciliationRecord } from "./server/reconciliation-access";
import type { DonationDocument } from "./server/donation-documents";
import { TradeForm, DonationPreview } from "./TradeForm";
import { lotsAtDate } from "./trades";
import { CapitalActions, type CapitalOperation } from "./CapitalActions";
import { EntryLauncher, type EntryOption } from "./EntryLauncher";
import { MasterData } from "./MasterData";
import { Price } from "./Price";
import { Policy } from "./Policy";
import { DataTools } from "./DataTools";
import { PendingCommands } from "./PendingCommands";
import { TaxFilingForm } from "./TaxFilingForm";
import { TaxRegister } from "./TaxRegister";
import { LedgerDialog } from "./LedgerDialog";
import { mutationError, mutationToast } from "./mutation-toast";

function donationDeductionBasis(data: Entry["data"]) {
  if (Number.isFinite(Number(data.deductBasis))) return Number(data.deductBasis);
  if (Array.isArray(data.consumed)) return data.consumed.reduce((sum: number, item: { cost?: number }) => sum + Number(item.cost ?? 0), 0);
  return Number(data.amount ?? 0);
}
import { executeLedgerCommand } from "./ledger-api";
import { stockReports, taxReports, filingReviewPack } from "./reporting";
import { pooledBalance } from "./donations";
import { rateEffectiveOn } from "./rates";
import { AnnualReviewForm } from "./AnnualReviewForm";
import { actorLabel } from "./actor-label";
import type { ReviewEvent } from "./annual-review";
import { planDeployment } from "./deployment";
import { reconciliationLines, reconciliationApprovalError } from "./reconciliation";
import { capitalSummary, charitableDeduction, donorYear, fiscalActivity, giftCandidates, givingTarget as calculateGivingTarget, periodChecklist, requiredDonationDocs } from "./analytics";
import { certificateActiveAt } from "./certificates";
import { loanInterest } from "./loans";
import { cgtBalance } from "./trades";
import { documentsAtDate, registersAtDate } from "./as-of";
import type { AuditEvent, MasterEvent } from "./server/registers";

const cashCodes = ["1000", "1010", "1020"];
const lineLabels: Record<string, string> = {
  subscribe: "Share subscription", transfer: "Cash transfer", debt: "Borrowing", buy: "Purchase",
  issue: "Certificate issued", accrual: "Month-end interest accrual", taxpay: "Record BIR Tax Payment",
  debtpay: "Loan payment", accrue: "Income accrued", receive: "Income received",
  subcollect: "Subscription payment", donation: "Donation", sell: "Sale", expaccrue: "Fee accrued",
  exppay: "Accrued fee paid", closing: "Year-end closing", fee: "Fee paid", reversal: "Reversal",
  contribution: "Deposit / stockholder advance", divdeclare: "Dividend declared", divpay: "Dividend paid", taxadj: "Tax true-up",
};

const workspaceTabs: Partial<Record<WorkspaceKey, string[]>> = {
  "inflows-investing": ["Capital raised", "Income receivable", "Pre-investment checks", "Deployment planner"],
  "capital-stock": ["Summary", "Stockholders", "Stock & transfer book", "Subscriptions", "Dividends"],
  "portfolio-rebalancing": ["Allocation", "Holdings", "Gift or sell", "Securities"],
  "charitable-giving": ["Budget & donations", "Organizations"],
  "tax-compliance": ["To do", "History", "Donations", "Investments & capital"],
};

const friendlyActions: Record<string, string> = {
  accrue: "Interest posted", close: "Month closed", reopen: "Month reopened",
  draft: "Draft saved", sign: "Reconciliation signed", buy: "Purchase", sell: "Sale",
  donation: "Donation", reversal: "Reversal", taxpay: "Record BIR Tax Payment",
};

function StatusBadge({ status, tone }: { status: string; tone?: "success" | "warning" | "danger" | "info" | "neutral" }) {
  const colors = {
    success: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300",
    warning: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300",
    danger: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300",
    info: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300",
    neutral: "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300",
  };
  return <Badge variant="outline" className={colors[tone ?? "neutral"]}>{status}</Badge>;
}

const allocationStyles = {
  within: { label: "Within range", tone: "success", bar: "bg-emerald-600 dark:bg-emerald-400" },
  near: { label: "Near edge", tone: "warning", bar: "bg-amber-600 dark:bg-amber-400" },
  outside: { label: "Outside range", tone: "danger", bar: "bg-red-600 dark:bg-red-400" },
} as const;

function friendlyDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function friendlyTaxClass(value: string) {
  return ({ listed: "Listed security", fund: "Investment fund", govsec: "Government security" } as Record<string, string>)[value] ?? value;
}

function tabIcon(label: string) {
  if (label.includes("Capital") || label.includes("Stockholders") || label.includes("Subscriptions") || label.includes("Dividends")) return <WalletCards aria-hidden="true" />;
  if (label.includes("Portfolio") || label.includes("Allocation") || label.includes("Holdings") || label.includes("Securities")) return <BarChart3 aria-hidden="true" />;
  if (label.includes("donation") || label.includes("Organizations")) return <HeartHandshake aria-hidden="true" />;
  if (label.includes("Tax") || label.includes("BIR")) return <ReceiptText aria-hidden="true" />;
  return <ShieldCheck aria-hidden="true" />;
}

function Panel({ active, children }: { active: boolean; children: ReactNode }) {
  return <div hidden={!active} className="space-y-4" role="tabpanel">{children}</div>;
}

export function IncomeEntryFields({ securities }: { securities: LedgerRegisters["securities"][string][] }) {
  return <>
    <label className="grid gap-1">Income security (optional)<select name="sym" defaultValue="" className="h-9 rounded-md border bg-background px-2">
      <option value="">Bank income / other</option>{securities.map(row => <option key={row.sym} value={row.sym}>{row.sym} · {row.name}</option>)}
    </select></label>
    <label>Final tax withheld (%)<Input name="fwtRate" type="number" min="0" max="100" step="0.000001" placeholder="Blank uses the policy default" /></label>
  </>;
}

function MonthNavigation({ value, first, onChange }: { value: string; first: string; onChange: (value: string) => void }) {
  const year = Number(value.slice(0, 4));
  return <div className="flex flex-wrap items-end gap-2 text-sm">
     <label>Year<select className="ml-2 h-9 rounded-md border bg-background px-2" aria-label="Year" value={year} onChange={event => onChange(`${event.target.value}-${value.slice(5)}`)}>
      {Array.from({ length: Math.max(3, year + 2 - Number(first.slice(0, 4))) }, (_, i) => Number(first.slice(0, 4)) + i).map(item => <option key={item}>{item}</option>)}
    </select></label>
    <label>Month<select className="ml-2 h-9 rounded-md border bg-background px-2" aria-label="Month" value={value.slice(5)} onChange={event => onChange(`${year}-${event.target.value}`)}>
       {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).map(item => <option key={item} value={item}>{new Intl.DateTimeFormat("en-US", { month: "long" }).format(new Date(Date.UTC(2020, Number(item) - 1, 1)))}</option>)}
     </select></label>
   </div>;
}

function Grid({ headers, rows }: { headers: string[]; rows: ReactNode[][] }) {
  return <Table><TableHeader><TableRow>{headers.map(title => <TableHead key={title}>{title}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{rows.length ? rows.map((row, i) => <TableRow key={i}>{row.map((cell, j) =>
      <TableCell key={j}>{cell}</TableCell>)}</TableRow>) :
      <TableRow><TableCell colSpan={headers.length} className="text-muted-foreground">No records in this view.</TableCell></TableRow>}</TableBody></Table>;
}

function Journal({ rows, onReverse, reverseAllowed = true, showActions = true, showRegisterTag = true }: {
  rows: Entry[]; onReverse?: (entry: Entry) => void; reverseAllowed?: boolean; showActions?: boolean; showRegisterTag?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const headers = ["Journal", "Date", "Type", "Description", "Debit total", ...(showActions ? ["Actions"] : [])];
  return <Table><TableHeader><TableRow>{headers.map(label =>
    <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>
    {rows.map(entry => { const alreadyReversed = Boolean(entry.reversedBy) || rows.some(candidate => candidate.type === "reversal" && candidate.data?.reverses === entry.id); return <Fragment key={entry.id}><TableRow>
      <TableCell><Button variant="ghost" size="sm" disabled={!entry.lines.length} title={!entry.lines.length ? "Transaction detail is restricted to its authorized workspace." : undefined} aria-expanded={open === entry.id}
        onClick={() => setOpen(open === entry.id ? null : entry.id)}>JE-{String(entry.no).padStart(4, "0")}</Button></TableCell>
      <TableCell>{entry.date}</TableCell><TableCell>{lineLabels[entry.type] ?? entry.type}</TableCell>
      <TableCell className="whitespace-normal">{entry.memo}</TableCell>
      <TableCell>{journalDebitTotal(entry) === null ? "Restricted" : peso(journalDebitTotal(entry)!)}</TableCell>
       {showActions && <TableCell>{!["reversal", "closing", "taxadj", "summary"].includes(entry.type) &&
         <Button variant="outline" size="sm" disabled={alreadyReversed || !reverseAllowed || !onReverse}
           title={alreadyReversed ? "This journal entry has already been reversed." : !reverseAllowed ? "Transactions approval and the posting source are required." : undefined}
           onClick={() => onReverse?.(entry)}>{alreadyReversed ? "Already reversed" : "Reverse"}</Button>}</TableCell>}
     </TableRow>{open === entry.id && <TableRow><TableCell colSpan={headers.length}>
       <Grid headers={["Account", "Debit", "Credit", ...(showRegisterTag ? ["Register tag"] : [])]}
         rows={entry.lines.map(line => [`${line.acct} · ${accounts[line.acct]}`, peso(line.dr), peso(line.cr), ...(showRegisterTag ? [line.tag || "—"] : [])])} />
      {entry.reversedBy && <p className="text-sm text-muted-foreground">Reversed</p>}
     </TableCell></TableRow>}</Fragment>; })}
     {!rows.length && <TableRow><TableCell colSpan={headers.length}>No entries match the filters.</TableCell></TableRow>}
  </TableBody></Table>;
}

function downloadJournal(rows: Entry[]) {
  downloadCsv("capital-and-giving-journal.csv", journalCsv(rows));
}

function downloadCsv(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const varianceReasons = ["Deposit in transit", "Outstanding check", "Bank charges not yet booked", "Interest not yet booked", "Timing (trade not settled)", "Error to correct", "Other"];
function VarianceReason({ index, note, required }: { index: number; note: string; required: boolean }) {
  const storedReason = varianceReasons.find(reason => note.startsWith(`${reason}:`)) ?? "";
  const [reason, setReason] = useState(storedReason);
  const [text, setText] = useState(storedReason ? note.slice(storedReason.length + 1).trim() : note);
  const setReasonAndFitNote = (nextReason: string) => {
    setReason(nextReason);
    const maxText = Math.max(0, 500 - (nextReason ? nextReason.length + 2 : 0));
    setText(current => current.slice(0, Math.min(250, maxText)));
  };
  return <div className="min-w-56 space-y-2"><label className="grid gap-1 text-xs">Reason<select required={required} className="min-h-9 w-full rounded-md border bg-background px-2" value={reason} onChange={event => setReasonAndFitNote(event.target.value)}><option value="">Select reason</option>{varianceReasons.map(value => <option key={value}>{value}</option>)}</select></label><label className="grid gap-1 text-xs">Note ({text.length}/250)<Input value={text} maxLength={250} required={required && ["Other", "Error to correct"].includes(reason)} onChange={event => setText(event.target.value)} /></label><input type="hidden" name={`note-${index}`} value={reason ? `${reason}: ${text}` : text} /></div>;
}

export default function InvestmentDonationsModule({ workspace, canPost, canReverse, journal, registers, reconciliations, reconciliationRole, actor, actorName = "", actorNames = {}, donationDocuments, annualReviews, annualHistory, recentEntries, projectionNotice, annualEvidence, attention, evaluatedAt, masterEvents = [], auditEvents = [] }: {
  workspace: WorkspaceKey; canPost: boolean; canReverse: boolean; journal: Entry[]; registers: LedgerRegisters;
  reconciliations: ReconciliationRecord[] | null; reconciliationRole: "none" | "view" | "prepare" | "approve"; actor: number; actorName?: string; actorNames?: Record<string, string>;
  donationDocuments: Record<string, DonationDocument> | null;
  annualReviews: ReviewEvent[] | null;
  annualHistory?: ReviewEvent[] | null;
  recentEntries?: Entry[]; projectionNotice?: string;
  annualEvidence?: Record<string, string[]>;
  attention?: import("./attention").AttentionPayload; evaluatedAt?: string;
  masterEvents?: MasterEvent[]; auditEvents?: AuditEvent[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const section = INVESTMENT_DONATIONS_WORKSPACES.find(item => item.key === workspace)!.title;
  const [selectedTab, setSelectedTab] = useState({ workspace, index: Math.max(0, Math.min((workspaceTabs[workspace]?.length ?? 1) - 1, Number(searchParams.get("tab")) || 0)) });
  const activeTab = selectedTab.workspace === workspace ? selectedTab.index : 0;
  const tabs = workspaceTabs[workspace];
  const fallbackAsOf = (evaluatedAt ?? new Date().toISOString()).slice(0, 10);
  const requestedAsOf = searchParams.get("asOf");
  const [asOf, setAsOf] = useState(/^\d{4}-\d{2}-\d{2}$/.test(requestedAsOf ?? "") ? requestedAsOf! : fallbackAsOf);
  useEffect(() => {
    setAsOf(/^\d{4}-\d{2}-\d{2}$/.test(requestedAsOf ?? "") ? requestedAsOf! : fallbackAsOf);
  }, [requestedAsOf, fallbackAsOf]);
  const entries = [...journal].filter(row => row.date <= asOf).sort((a, b) => b.date.localeCompare(a.date) || b.no - a.no);
  const asOfRegisters = { ...registersAtDate(registers, asOf, journal, masterEvents, auditEvents), lots: lotsAtDate(registers.lots, entries, asOf) };
  const { policy } = asOfRegisters;
  const asOfDocuments = documentsAtDate(donationDocuments, auditEvents, journal, asOf);
  const fy = fiscalDates(asOf, policy.fyStart);
  const securities = Object.values(asOfRegisters.securities);
  const holdings = asOfRegisters.lots.filter(lot => lot.openQty > 0).flatMap(lot => {
    const security = securities.find(item => item.sym === lot.sym);
    const price = security ? (asOfRegisters.priceHist[security.sym] ?? []).filter(row => row.date <= asOf).sort((a, b) => b.date.localeCompare(a.date))[0]?.price ?? (security.priceDate <= asOf ? security.price : 0) : 0;
    return security ? [{ ...lot, security: { ...security, price }, cost: lot.openCost ?? lot.cost * lot.openQty / lot.qty, market: price * lot.openQty }] : [];
  });
  const market = holdings.reduce((sum, lot) => sum + lot.market, 0);
  const cost = ["1100", "1110", "1120", "1130", "1140"].reduce((sum, code) => sum + balance(entries, code), 0);
  const gifts = entries.filter(entry => entry.type === "donation" && !entry.reversedBy);
  const giving = balance(fiscalActivity(entries, asOf, policy.fyStart), "5000");
  const givingTarget = calculateGivingTarget(policy, entries, fy.from, fy.to);
  const capital = capitalSummary(entries, asOfRegisters, asOf);
  const candidates = giftCandidates(asOfRegisters, asOf);
  const deduction = charitableDeduction(entries, asOfRegisters, fy.from, fy.to);
  const allocation = asOfRegisters.classes.map(group => {
    const value = holdings.filter(lot => lot.security.cls === group.id).reduce((sum, lot) => sum + lot.market, 0);
    return { ...group, value, actual: market ? value * 100 / market : 0 };
  });
  const [attentionExpanded, setAttentionExpanded] = useState(false);
  const [deploymentAmount, setDeploymentAmount] = useState("");
  const [deploymentThreshold, setDeploymentThreshold] = useState(policy.lumpThreshold);
  const [deploymentTranches, setDeploymentTranches] = useState(Math.min(6, policy.tranches));
  useEffect(() => {
    setDeploymentThreshold(policy.lumpThreshold);
    setDeploymentTranches(Math.min(6, policy.tranches));
  }, [policy.lumpThreshold, policy.tranches]);
  const plan = planDeployment(Number(deploymentAmount), deploymentThreshold, deploymentTranches, allocation);
  const reserveNeed = policy.reserveMonths * policy.monthlyExpenses;
  const highInterest = asOfRegisters.debts.filter(debt => debt.rate > policy.debtThreshold &&
    !debt.scheduled && balance(entries, "2000", debt.id) < 0);
  const checks = [
    { name: "Emergency and operating reserve", ok: balance(entries, "1010") >= reserveNeed,
      detail: `${peso(balance(entries, "1010"))} held; ${peso(reserveNeed)} required` },
    { name: "High-interest debt", ok: highInterest.length === 0,
      detail: highInterest.length ? highInterest.map(debt => debt.name).join(", ") : "No outstanding high-interest debt without a scheduled payoff" },
    { name: "Short-term liquidity", ok: balance(entries, "1020") >= policy.liquidityNeed,
      detail: `${peso(balance(entries, "1020"))} held; ${peso(policy.liquidityNeed)} required` },
  ];
  const receivables = entries.flatMap(entry => entry.lines.flatMap(line => {
    if (entry.type !== "accrue" || !["1200", "1210"].includes(line.acct) || !line.tag || line.dr <= 0) return [];
    const outstanding = balance(entries, line.acct, line.tag);
    if (outstanding <= 0) return [];
    const due = typeof entry.data.payDate === "string" ? entry.data.payDate : "";
    return [{ id: line.tag, recognized: entry.date, memo: entry.memo === "accrueInterest" ? "Interest accrued" : entry.memo === "accrueDividend" ? "Dividend accrued" : entry.memo, due, outstanding,
     tax: outstanding * rateEffectiveOn(policy, line.acct === "1210" ? "intFwt" : "divFwt", entry.date) / 100 }];
  }));
  const fiscalEntries = fiscalActivity(entries, asOf, policy.fyStart);
  const [cgtStart, setCgtStart] = useState(fy.from);
  const cgtYear = fiscalDates(cgtStart, policy.fyStart);
  const cgtPreview = cgtBalance(entries, cgtYear.from, cgtYear.to, policy.cgtUnlisted, asOf);
  const cgtDifference = (cgtPreview.due - cgtPreview.booked) / 100;
  const sourceEntries = new Map(entries.map(entry => [entry.id, entry]));
  const raised = ["subcollect", "subscribe", "contribution"].map(type => cashCodes.reduce((sum, code) =>
    sum + balance(fiscalEntries.filter(entry => (entry.type === "reversal" ? sourceEntries.get(String(entry.data.reverses))?.type ?? entry.data.sourceType : entry.type) === type), code), 0));
  const organization = (id: unknown) => asOfRegisters.charities.find(row => row.id === id)?.name ?? "—";
  const holder = (id: string) => asOfRegisters.holders.find(row => row.id === id)?.name ?? "—";
  const unpaidSubscriptions = asOfRegisters.subs.filter(row => row.date <= asOf && !row.issuedAt)
    .map(row => ({ ...row, unpaid: balance(entries, "3020", row.id) })).filter(row => row.unpaid > 0);
  const issuableSubscriptions = asOfRegisters.subs.filter(row => row.date <= asOf && !row.issuedAt &&
    balance(entries, "3020", row.id) === 0 && !asOfRegisters.certs.some(cert => "subId" in cert && cert.subId === row.id));
  const cash = cashCodes.reduce((sum, code) => sum + balance(entries, code), 0);
  const liabilities = -Object.keys(accounts).filter(code => code.startsWith("2")).reduce((sum, code) => sum + balance(entries, code), 0);
  const assets = Object.keys(accounts).filter(code => code.startsWith("1")).reduce((sum, code) => sum + balance(entries, code), 0);
  const taxItems = entries.flatMap(entry => entry.lines.filter(line => line.acct === "2200" && line.cr > 0).map(line => ({
    tag: line.tag, entryId: entry.id, label: `${String(entry.data.taxForm ?? "BIR item")} · JE-${entry.no}`,
    outstanding: -balance(entries, "2200", line.tag),
  }))).filter(item => item.outstanding > 0);
  const fees = entries.flatMap(entry => entry.lines.filter(line => line.acct === "2110" && line.cr > 0 && line.tag)
    .map(line => ({ tag: line.tag, label: entry.memo, outstanding: -balance(entries, "2110", line.tag) })))
    .filter((row, index, all) => row.outstanding > 0 && all.findIndex(item => item.tag === row.tag) === index);
  const [showForm, setShowForm] = useState(false);
  const [entrySelection, setEntrySelection] = useState<string | null>(workspace === "charitable-giving" && searchParams.get("giftLot") ? "trade:gift" : null);
  const [giftLot, setGiftLot] = useState<string | undefined>(searchParams.get("giftLot") ?? undefined);
  const [rowTarget, setRowTarget] = useState<string>();
  const [masterEdit, setMasterEdit] = useState<{ kind: "holder" | "organization" | "security"; id: string }>();
  const [priceHistory, setPriceHistory] = useState<string>();
  const [grantFund, setGrantFund] = useState(asOfRegisters.charities.find(row => row.isDAF)?.id ?? "");
  const [cashPreview, setCashPreview] = useState({ date: asOf, amount: 0, target: "" });
  const [saving, setSaving] = useState(false);
  const [reversal, setReversal] = useState<Entry | null>(null);
  const [action, setAction] = useState<CashAction | "cashDonation" | "borrow" | "repay">(workspace === "portfolio-rebalancing" ? "fee" :
    workspace === "tax-compliance" ? "taxpay" : workspace === "charitable-giving" ? "cashDonation" : "transfer");
  const [documentGift, setDocumentGift] = useState<Entry | null>(null);
  const [filingEntry, setFilingEntry] = useState<Entry | null>(null);
  const [downloadingReconEvidence, setDownloadingReconEvidence] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const availableActions = workspace === "inflows-investing" ? [["transfer", "Cash transfer"], ["interest", "Receive bank interest"], ["dividend", "Receive domestic dividend"],
    ["accrueDividend", "Accrue investment dividend"], ["accrueInterest", "Accrue investment interest"],
    ["borrow", "Record loan proceeds"], ...(asOfRegisters.debts.length ? [["repay", "Repay loan"]] : []),
    ...(unpaidSubscriptions.length ? [["subcollect", "Record subscription installment"]] : []),
    ...(receivables.length ? [["collectIncome", "Collect accrued income"]] : [])]
    : workspace === "portfolio-rebalancing" ? [["fee", "Pay investment fee"], ["expaccrue", "Accrue investment fee"],
      ...(fees.length ? [["exppay", "Settle accrued fee"]] : [])]
      : workspace === "tax-compliance" ? [["taxpay", "Record BIR Tax Payment"]]
        : workspace === "charitable-giving" ? [["cashDonation", "Record cash donation"]] : [];
  const approved = reconciliationRole === "approve";
  const restriction = ["prepare", "approve"].includes(reconciliationRole) ?
    "The transactional posting service is unavailable. Entry controls remain disabled until the Directus extension is ready." :
    "View-only access. Prepare or Approve permission is required to record entries.";
  const eligibleOrganization = (row: LedgerRegisters["charities"][number]) => {
    if (row.inactive || row.active === false || !["government", "accredited", "nonaccredited"].includes(row.donee)) return false;
    if (!("reg" in row.checks && "gov" in row.checks && "pay" in row.checks) ||
      ![row.checks.reg, row.checks.gov, row.checks.pay].every(value => typeof value === "string" && value.length > 0 && value <= asOf)) return false;
    return row.donee !== "accredited" || Boolean(row.accredUntil && row.accredUntil >= asOf);
  };
  const eligibleOrganizations = asOfRegisters.charities.filter(eligibleOrganization);
  const grantRecipients = eligibleOrganizations.filter(row => !row.isDAF);
  const taxableGiftLots = asOfRegisters.lots.filter(row => row.acctType === "Taxable" && row.openQty > 0 && asOfRegisters.securities[row.sym]);
  const prerequisite = (id: string, label: string, reason?: string): EntryOption => ({ id, label, disabled: Boolean(reason), description: reason });
  const approveOnly = approved ? undefined : "Approve permission is required.";
  const entryOptions: EntryOption[] = workspace === "inflows-investing" ? [
    prerequisite("capital:subcollect", "Subscription payment", unpaidSubscriptions.length ? undefined : "No unpaid subscriptions."),
    prerequisite("capital:contribution", "Deposit / stockholder advance"),
    prerequisite("cash:accrueDividend", "Accrue dividend income"), prerequisite("cash:accrueInterest", "Accrue interest income"),
    prerequisite("cash:collectIncome", "Receive accrued income", receivables.length ? undefined : "No income awaiting collection."),
    prerequisite("cash:interest", "Receive bank interest"), prerequisite("cash:dividend", "Receive domestic dividend"),
    prerequisite("cash:transfer", "Transfer cash"), prerequisite("cash:borrow", "Record debt"),
    prerequisite("cash:repay", "Loan payment", asOfRegisters.debts.length ? undefined : "No loans recorded."),
          ] : workspace === "capital-stock" ? [
    prerequisite("capital:contribution", "Deposit / advance / opening balance"),
    prerequisite("capital:subscribe", "Share subscription", asOfRegisters.holders.length ? undefined : "Add a stockholder first."),
    prerequisite("capital:subcollect", "Subscription payment", unpaidSubscriptions.length ? undefined : "No unpaid subscriptions."),
    prerequisite("capital:callSubscription", "Call subscription payment", unpaidSubscriptions.length ? undefined : "No unpaid subscriptions."),
    prerequisite("capital:issueCertificate", "Issue certificate", approveOnly ?? (issuableSubscriptions.length ? undefined : "No fully paid subscriptions awaiting certificates.")),
    prerequisite("capital:shareTransfer", "Share transfer", approveOnly ?? (asOfRegisters.certs.some(row => certificateActiveAt(row, asOf)) ? undefined : "No active certificates.")),
    prerequisite("master:holder", "Add stockholder", approveOnly), prerequisite("capital:capitalIncrease", "Capital increase", approveOnly),
    prerequisite("capital:declareDividend", "Declare dividend", approveOnly),
    prerequisite("capital:payDividend", "Pay dividend", approveOnly ?? (asOfRegisters.dividends.some(row => !row.paidAt && !row.cancelled) ? undefined : "No dividends awaiting payment.")),
  ] : workspace === "portfolio-rebalancing" ? [
    prerequisite("trade:buy", "Purchase", securities.some(row => !row.inactive && row.active !== false) ? undefined : "Add an active security first."),
    prerequisite("trade:sell", "Sale", holdings.length ? undefined : "No holdings available to sell."),
    prerequisite("prices", "Update prices", securities.length ? undefined : "Add a security first."), prerequisite("cash:fee", "Investment fee"), prerequisite("cash:expaccrue", "Accrue investment fee"),
    prerequisite("cash:exppay", "Pay accrued expense", fees.length ? undefined : "No accrued expenses awaiting payment."),
    prerequisite("master:security", "Add security", approveOnly),
  ] : workspace === "charitable-giving" ? [
    prerequisite("cash:cashDonation", "Cash donation", eligibleOrganizations.length ? undefined : "Add and vet a recipient first."),
    prerequisite("trade:gift", "Donate securities", taxableGiftLots.length ? undefined : "No taxable-account lots are available to give."),
    prerequisite("master:organization", "Add organization", approveOnly),
    prerequisite("grant", "Pooled-fund grant", !asOfRegisters.charities.some(row => row.isDAF) ? "No pooled fund recorded." : grantRecipients.length ? undefined : "Add and vet a non-pooled-fund recipient first."),
  ] : [];
  function chooseEntry(id: string) {
    setFeedback(undefined); setEntrySelection(id); setGiftLot(undefined); setRowTarget(undefined);
    setShowForm(id.startsWith("cash:"));
    if (id.startsWith("cash:")) setAction(id.slice(5) as typeof action);
    if (id === "grant") setSelectedTab({ workspace, index: 1 });
  }
  const closeEntry = () => { setEntrySelection(null); setShowForm(false); };
  function rowEntry(type: string, target: string) { chooseEntry(type); setRowTarget(target); }
  async function postEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    try {
      let evidenceFileId: string | undefined;
      if (action === "taxpay") {
        const { uploadFilingEvidence } = await import("./server/filing-evidence");
        const upload = new FormData();
        upload.set("purpose", "payment");
        const file = fields.get("paymentEvidence");
        if (!(file instanceof File) || !file.size) { mutationError("Upload payment evidence before recording the payment."); return; }
        upload.set("file", file);
        const result = await uploadFilingEvidence(upload);
        if (!result.ok) { mutationError(result.message); return; }
        evidenceFileId = result.file.id;
      }
      const result = await submitLedger("cash", {
        type: action, date: String(fields.get("date")), amount: Number(fields.get("amount")),
        account: String(fields.get("account") ?? "1000"), target: String(fields.get("target") ?? ""), memo: String(fields.get("memo") ?? ""),
         payDate: String(fields.get("payDate") ?? "") || undefined,
         ...(action === "cashDonation" ? { receipt: { cert: fields.has("cert"), f1800: fields.has("f1800") }, documentReference: String(fields.get("documentReference") ?? "") } : {}),
        ...(action === "taxpay" ? { paymentChannel: String(fields.get("paymentChannel") ?? ""), transactionReference: String(fields.get("transactionReference") ?? ""), evidenceFileId } : {}),
         name: fields.has("name") ? String(fields.get("name")) : undefined,
         rate: fields.has("rate") ? Number(fields.get("rate")) : undefined,
         proceeds: fields.get("proceeds") ?? undefined, scheduled: fields.has("scheduled"),
         principal: String(fields.get("principal") ?? "").trim() ? Number(fields.get("principal")) : undefined,
         interest: String(fields.get("interest") ?? "").trim() ? Number(fields.get("interest")) : undefined,
         fwtRate: String(fields.get("fwtRate") ?? "").trim() ? Number(fields.get("fwtRate")) : undefined,
         sym: String(fields.get("sym") ?? "") || undefined,
      });
       if (!result.ok) {
         mutationError(result.message); setFeedback(undefined);
         return;
       }
      setShowForm(false);
      setEntrySelection(null);
       mutationToast(true, `JE-${result.number} posted.`); setFeedback(undefined);
      router.refresh();
     } catch {
        mutationError("The entry could not be saved."); setFeedback(undefined);
      } finally {
       setSaving(false);
     }
  }
  async function postDonationDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!documentGift || saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    try {
      const result = await submitLedger("donation-document", { id: documentGift.id, reference: fields.get("reference"),
        documents: Object.fromEntries(requiredDonationDocs(documentGift).map(row => [row.key, fields.has(row.key)])) });
      mutationToast(result.ok, result.ok ? "Document reference saved." : result.message); setFeedback(undefined);
      if (result.ok) {
        setDocumentGift(null);
        router.refresh();
      }
    } finally { setSaving(false); }
  }
  async function postReversal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reversal || saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    try {
      const result = await submitLedger("reverse", { id: reversal.id, date: fields.get("date"), reason: fields.get("reason") });
      mutationToast(result.ok, result.ok ? `Reversal JE-${result.number} posted.` : result.message); setFeedback(undefined);
      if (result.ok) {
        setReversal(null);
        router.refresh();
      }
     } catch {
       mutationError("The reversal could not be posted."); setFeedback(undefined);
     } finally {
       setSaving(false);
     }
  }
  const transactionYear = fiscalDates(asOf, policy.fyStart);
  const [reviewStart, setReviewStart] = useState(/^\d{4}-\d{2}-01$/.test(searchParams.get("fiscalStart") ?? "") ? searchParams.get("fiscalStart")! : fy.from);
  const reportYear = fiscalDates(reviewStart, policy.fyStart);
  const isAnnualReview = workspace === "annual-review-preparer" || workspace === "annual-review-approver";
  const reportEntries = isAnnualReview ? fiscalActivity(entries, reviewStart, policy.fyStart) : [];
  const reviewYears = isAnnualReview ? Array.from(new Set([fy.from,
    ...entries.map(row => fiscalDates(row.date, policy.fyStart).from),
    ...(annualReviews ?? []).map(row => row.fiscal_start),
  ])).sort().reverse() : [];
  const [from, setFrom] = useState(transactionYear.from);
  const [to, setTo] = useState(transactionYear.to);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [ticker, setTicker] = useState("");
  const [includeReversed, setIncludeReversed] = useState(false);
  const [month, setMonth] = useState(/^\d{4}-(0[1-9]|1[0-2])$/.test(searchParams.get("month") ?? "") ? searchParams.get("month")! : asOf.slice(0, 7));
  const [draftStatementAmounts, setDraftStatementAmounts] = useState<Record<string, string>>({});
  const snapshot = Object.entries(asOfRegisters.recons).find(([key]) => key === month)?.[1];
  const recon = reconciliations?.find(row => row.month_start.slice(0, 7) === month);
  const isReconciliation = workspace.startsWith("monthly-reconciliation-");
    const reconSigned = Boolean(recon?.signed_at || (!recon && snapshot?.at));
    const reconAttachment = recon?.payload.evidenceFile;
   const reconLines = isReconciliation ? reconciliationLines(month, entries, asOfRegisters.lots, recon?.payload ?? snapshot).map(line => {
     const raw = draftStatementAmounts[`${month}:${line.key}`];
     if (workspace === "monthly-reconciliation-approver" || reconSigned || raw === undefined) return line;
     const statement = raw.trim() && Number.isFinite(Number(raw)) ? Number(raw) : null;
     const difference = statement === null ? null : Number((statement - line.current).toFixed(line.isCash ? 2 : 6));
     return { ...line, statement, difference, material: difference !== null && Math.abs(difference) >= (line.isCash ? 0.01 : 0.000001) };
   }) : [];
   const reconChanged = reconLines.some(line => line.changed);
    const reconApprovalIssue = isReconciliation ? reconciliationApprovalError(month, entries, asOfRegisters.lots, recon?.payload) : null;
    const monthClosed = Boolean(Object.entries(asOfRegisters.periods).find(([key]) => key === month)?.[1].closedAt);
   const calendarMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit" }).format(new Date());
   const reconEditable = reconciliations !== null && canPost && !reconSigned &&
     Boolean(month && month <= calendarMonth && !monthClosed) && ["prepare", "approve"].includes(reconciliationRole);
   const reconSignEditable = reconEditable && month < calendarMonth;
   const reconReview = workspace === "monthly-reconciliation-approver";
  function monthStatus(key: string) {
    if (key === calendarMonth) return "Now";
    if (key > calendarMonth) return "Future";
    const saved = reconciliations?.find(row => row.month_start.slice(0, 7) === key);
      const historical = Object.entries(asOfRegisters.recons).find(([monthKey]) => monthKey === key)?.[1];
    if (saved?.signed_at || (!saved && historical?.at)) {
       return reconciliationLines(key, entries, asOfRegisters.lots, saved?.payload ?? historical)
        .some(line => line.changed) ? "Changed" : "Signed";
    }
    return saved ? "Draft" : key === calendarMonth ? "Now" : "Open";
  }
  const firstMonth = entries.map(row => row.date.slice(0, 7)).sort()[0] ?? calendarMonth;
  const allMonths: string[] = [];
  for (let date = new Date(`${firstMonth}-01T00:00:00Z`); date.toISOString().slice(0, 7) <= calendarMonth; date.setUTCMonth(date.getUTCMonth() + 1)) {
    allMonths.push(date.toISOString().slice(0, 7));
  }
   const periodRows = Array.from(new Set([...allMonths, ...Object.keys(asOfRegisters.periods)])).sort().reverse()
     .map(key => [key, asOfRegisters.periods[key] ?? { closedAt: null }] as const);
    const periodAccrued = Boolean(asOfRegisters.periods[month]?.accruedAt);
    const periodEnd = month ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10) : asOf;
    const periodInterestDue = asOfRegisters.debts.some(row => loanInterest(entries, row, periodEnd, policy.dayCount) > 0);
    const periodAccrualComplete = periodAccrued && !periodInterestDue;
   const reconciledMonths = allMonths.filter(key => key < calendarMonth && monthStatus(key) === "Signed").length;
   const completedMonthTotal = allMonths.filter(key => key < calendarMonth).length;
   const priorMonthUnsigned = allMonths.some(key => key < month && monthStatus(key) !== "Signed");
   const unresolvedReasons = reconLines.filter(line => line.difference !== null && Math.abs(line.difference ?? 0) > (line.isCash ? 0.004 : 0.0000005) && !varianceReasons.some(reason => line.note?.startsWith(`${reason}:`))).length;
   const largeDifferences = reconLines.filter(line => Math.abs(line.difference ?? 0) >= (line.isCash ? 1000 : 0.000001)).length;
    const [statementsReviewed, setStatementsReviewed] = useState(false);
    useEffect(() => { setDraftStatementAmounts({}); setStatementsReviewed(false); }, [month, recon?.revision, workspace]);
  const statementDate = month ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) , 0)).toISOString().slice(0, 10) : asOf;
    const closeChecklist = periodChecklist(month, entries, asOfRegisters, fallbackAsOf, recon?.signed_at ? recon.payload : undefined, asOfDocuments);
   function selectMonth(key: string) {
     setMonth(key);
      setStatementsReviewed(false);
     setFeedback(undefined);
   }
   async function downloadReconEvidence(fileId: string, fallbackFilename: string) {
     if (downloadingReconEvidence) return;
     setDownloadingReconEvidence(true);
     try {
       const { downloadReconciliationEvidence } = await import("./server/filing-evidence");
       const result = await downloadReconciliationEvidence(fileId);
       if (!result.ok) { mutationError(result.message); return; }
       const bytes = Uint8Array.from(atob(result.content), value => value.charCodeAt(0));
       const url = URL.createObjectURL(new Blob([bytes], { type: result.type }));
       const link = document.createElement("a"); link.href = url; link.download = result.filename || fallbackFilename; link.click(); URL.revokeObjectURL(url);
     } catch { mutationError("Reconciliation evidence could not be downloaded. Please retry."); }
     finally { setDownloadingReconEvidence(false); }
   }
   async function submitReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const value = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    const kind = value === "sign" || value === "reopen" ? value : "draft";
    const fields = new FormData(event.currentTarget);
    const statement = { cash: {} as Record<string, number | null>, units: {} as Record<string, number | null>,
      notes: {} as Record<string, string>, adjustments: {} as Record<string, string> };
     let evidenceFileId: string | undefined;
     if (kind === "draft") for (const [index, line] of reconLines.entries()) {
      const value = String(fields.get(`statement-${index}`) ?? "").trim();
      statement[line.isCash ? "cash" : "units"][line.key] = value === "" ? null : Number(value);
       statement.notes[line.key] = String(fields.get(`note-${index}`) ?? "");
       statement.adjustments[line.key] = String(fields.get(`adjustment-${index}`) ?? "");
       const difference = statement[line.isCash ? "cash" : "units"][line.key];
       if (difference !== null && Math.abs(difference - line.current) > (line.isCash ? 0.004 : 0.0000005) && !varianceReasons.some(reason => statement.notes[line.key].startsWith(`${reason}:`))) { mutationError("Select a reason for every statement difference before saving."); return; }
       if (difference !== null && Math.abs(difference - line.current) > (line.isCash ? 0.004 : 0.0000005) && ["Other", "Error to correct"].some(reason => statement.notes[line.key].startsWith(`${reason}:`) && statement.notes[line.key].slice(reason.length + 1).trim().length < 5)) { mutationError("Add a meaningful note for Other or Error to correct before saving."); return; }
      }
     if (kind === "sign" && (priorMonthUnsigned || actor === recon?.prepared_by || !statementsReviewed || unresolvedReasons || month >= calendarMonth)) { mutationError("Approval requires a completed month, all prior months signed, structured variance reasons, statement confirmation and a different approver."); return; }
     setSaving(true);
     try {
       if (kind === "draft") {
         const file = fields.get("statementEvidence");
         if (file instanceof File && file.size > 0) {
           const { uploadFilingEvidence } = await import("./server/filing-evidence");
           const upload = new FormData(); upload.set("purpose", "reconciliation"); upload.set("file", file);
           const result = await uploadFilingEvidence(upload);
           if (!result.ok) { mutationError(result.message); return; }
           evidenceFileId = result.file.id;
         }
       }
       const result = await submitLedger("reconciliation", { month, revision: recon?.revision ?? 0,
         type: kind, ...(kind === "draft" ? { statement: { ...statement, ...(evidenceFileId ? { evidenceFileId } : {}) } } : kind === "reopen" ? { reason: fields.get("reason") } : {}) });
       mutationToast(result.ok, result.ok ? ({ sign: "Reconciliation signed.", draft: "Draft saved.", reopen: "Reconciliation reopened as a draft." })[kind] : result.message); setFeedback(undefined);
       if (result.ok) router.refresh();
      } finally {
      setSaving(false);
    }
  }
  const filtered = entries.filter(entry => (!from || entry.date >= from) && (!to || entry.date <= to) &&
    (!type || entry.type === type) && (!ticker || entry.data.sym === ticker) &&
    (includeReversed || !entry.reversedBy) &&
    `${entry.memo} JE-${String(entry.no).padStart(4, "0")}`.toLowerCase().includes(query.trim().toLowerCase()));

  return <main className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4 md:p-6">
    <header className="space-y-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><h1 className="flex items-center gap-2 text-2xl font-semibold"><Landmark size={24} /> Investment &amp; Donations</h1><label className="grid gap-1 text-sm sm:justify-items-end">As of <Input className="w-52" type="date" value={asOf} max={fallbackAsOf} onChange={event => setAsOf(event.target.value)} /></label></div>
       <p className="text-sm text-muted-foreground">{asOfRegisters.corp.name} · PHP · Accrual basis · As of {asOf}</p>
    </header>
      <section className="min-w-0 space-y-4" aria-label={section}>
         <PendingCommands key={actor} actor={actor} />
         {projectionNotice && <p className="text-sm text-muted-foreground">{projectionNotice}</p>}
          {workspace === "capital-stock" && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
             ["Authorized capital stock", `${capital.authorized.toLocaleString()} sh`, `${peso(capital.authorized * asOfRegisters.corp.par)} at ${peso(asOfRegisters.corp.par)} par`],
            ["Subscribed", `${capital.subscribed.toLocaleString()} sh`, `${(capital.authorized ? capital.subscribed / capital.authorized * 100 : 0).toFixed(1)}% of authorized · ${peso(capital.amount)}`],
            ["Paid-up", peso(capital.paid), `${(capital.amount ? capital.paid / capital.amount * 100 : 0).toFixed(1)}% of subscriptions · ${peso(capital.unpaid)} unpaid`],
             ["Issued & outstanding (certificates)", `${capital.issued.toLocaleString()} sh`, `${asOfRegisters.subs.filter(row => row.date <= asOf && balance(entries, "3020", row.id) > 0.004).reduce((sum, row) => sum + row.shares, 0).toLocaleString()} subscribed shares awaiting full payment`],
          ].map(([label, value, note]) => <Card key={label}><CardHeader><CardTitle className="text-sm">{label}</CardTitle></CardHeader><CardContent><p className="text-lg font-semibold">{value}</p><p className="text-xs text-muted-foreground">{note}</p></CardContent></Card>)}</div>}
          <h2 className="text-xl font-semibold">{isReconciliation ? "Monthly reconciliation" : isAnnualReview ? "Annual review" : section}</h2>
          {workspace === "inflows-investing" && <p className="text-sm text-muted-foreground">Section 2 · Capital inflows &amp; additional investments. Track capital raised, collect investment income, and plan deployment after completing the pre-investment checks.</p>}
          {tabs && <nav aria-label={`${section} views`} className="flex gap-2 overflow-x-auto border-b pb-2" role="tablist">
            {tabs.map((label, index) => <Button key={label} role="tab" aria-selected={activeTab === index} variant="ghost"
              className={activeTab === index ? "border-b-2 border-primary bg-muted font-semibold text-foreground shadow-none" : "text-muted-foreground"}
              onClick={() => setSelectedTab({ workspace, index })}>{tabIcon(label)} {label}</Button>)}
          </nav>}
           <div className="flex flex-wrap items-start justify-between gap-3">
            {entryOptions.length > 0 && !entrySelection && !(workspace === "inflows-investing" && activeTab !== 1) && !(workspace === "capital-stock" && activeTab === 0) && <EntryLauncher className="min-w-[12rem] flex-1" options={entryOptions} onSelect={chooseEntry} disabled={!canPost} disabledReason={!canPost ? restriction : undefined} />}
            {workspace === "capital-stock" && activeTab !== 0 && <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => downloadCsv("stock-and-transfer-book.csv", stockReports(entries, asOfRegisters, asOf).book)}><Download /> Stock and transfer book</Button><Button variant="outline" onClick={() => downloadCsv("gis-stockholders-workpaper.csv", stockReports(entries, asOfRegisters, asOf).gis)}><Download /> GIS stockholders workpaper</Button></div>}
           </div>
          {masterEdit && <MasterData key={`${masterEdit.kind}:${masterEdit.id}`} registers={registers} kind={masterEdit.kind} initialId={masterEdit.id} initialOpen hideLauncher formOnly canEdit={canPost && approved} onClose={() => setMasterEdit(undefined)} />}
           {priceHistory && <LedgerDialog open onOpenChange={open => { if (!open) setPriceHistory(undefined); }} title={`${priceHistory} price history`}><Grid headers={["Date", "Price", "Source"]} rows={[...(asOfRegisters.priceHist[priceHistory] ?? [])].sort((a, b) => b.date.localeCompare(a.date)).map(row => [row.date, peso(row.price), row.source ?? row.src])} /></LedgerDialog>}
          {entrySelection?.startsWith("master:") && <MasterData key={entrySelection} registers={registers} kind={entrySelection.slice(7) as "security" | "organization" | "holder"} hideLauncher initialOpen formOnly canEdit={canPost && approved} onClose={closeEntry} />}
          {entrySelection === "prices" && <Price registers={registers} defaultDate={asOf} hideLauncher initialOpen canEdit={canPost} onClose={closeEntry} />}
         {entrySelection?.startsWith("trade:") || entrySelection?.startsWith("capital:") ? <LedgerDialog open onOpenChange={open => { if (!open) closeEntry(); }}
           title={entrySelection === "prices" ? "Update security prices" : entrySelection?.startsWith("master:") ? `Add ${entrySelection.slice(7) === "holder" ? "stockholder" : entrySelection.slice(7)}` : ({ "capital:shareTransfer": "Record transfer of shares", "capital:subcollect": "Subscription payment", "capital:issueCertificate": "Issue stock certificate", "trade:buy": "Record purchase", "trade:sell": "Record sale", "trade:gift": "Securities gifts" } as Record<string, string>)[entrySelection ?? ""] ?? entryOptions.find(row => row.id === entrySelection)?.label ?? "New entry"} wide>
         {canPost && entrySelection?.startsWith("trade:") && <TradeForm key={`${entrySelection}:${giftLot ?? ""}`}
              securities={asOfRegisters.securities} lots={asOfRegisters.lots} defaultDate={asOf} charities={asOfRegisters.charities}
             policy={policy} registers={approved ? asOfRegisters : undefined} entries={entries} hideLauncher initialType={entrySelection.slice(6) as "buy" | "sell" | "gift"} initialLotId={giftLot} onClose={closeEntry} />}
          {entrySelection === "trade:gift" && !canPost && <Card><CardContent className="pt-6"><p className="text-sm text-muted-foreground">Gift shares is ready to open, but posting is locked until the transactional posting service is available and you have prepare permission.</p></CardContent></Card>}
          {canPost && entrySelection?.startsWith("capital:") && <CapitalActions key={`${entrySelection}:${rowTarget ?? ""}`} registers={asOfRegisters} defaultDate={asOf}
           entries={entries} hideLauncher initialType={entrySelection.slice(8) as CapitalOperation} initialTarget={rowTarget} onClose={closeEntry} />}
         </LedgerDialog> : null}
          {filingEntry && <LedgerDialog open onOpenChange={open => { if (!open) setFilingEntry(null); }} title={`Record filing for JE-${filingEntry.no}`}><TaxFilingForm entry={filingEntry} defaultDate={fallbackAsOf} historicalDate={asOf} existing={donationDocuments?.[filingEntry.id] ?? donationDocuments?.[`journal:${filingEntry.no}`]} onSaved={() => setFilingEntry(null)} /></LedgerDialog>}
         {canPost && showForm && <LedgerDialog open onOpenChange={open => { if (!open) closeEntry(); }} title={`New ledger entry · ${availableActions.find(([value]) => value === action)?.[1] ?? action}`} description="Once saved, this can only be reversed, not edited.">
           <form key={`${action}:${rowTarget ?? ""}`} onSubmit={postEntry} className="grid max-w-xl gap-3 text-sm sm:grid-cols-2">
             {action !== "cashDonation" && <label className="grid gap-1">Entry type
               <select required className="h-9 rounded-md border bg-background px-2" value={action} onChange={event => setAction(event.target.value as typeof action)}>
                {availableActions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
             </label>}
             <label>Date<Input type="date" required name="date" max={action === "taxpay" ? fallbackAsOf : undefined} defaultValue={asOf} onChange={event => setCashPreview({ ...cashPreview, date: event.target.value })} /></label>
            <label>Amount (PHP)<Input type="number" name="amount" required min="0.01" step="0.01"
              defaultValue={action === "taxpay" ? taxItems.find(row => row.tag === rowTarget)?.outstanding : action === "collectIncome" ? receivables.find(row => row.id === rowTarget)?.outstanding : undefined}
              onChange={event => setCashPreview({ ...cashPreview, amount: Number(event.target.value) })} /></label>
             {["accrueDividend", "accrueInterest"].includes(action) && <label>Expected payment date<Input type="date" name="payDate" /></label>}
             {!["accrueDividend", "accrueInterest", "expaccrue"].includes(action) &&
              <label className="grid gap-1">{["interest", "dividend", "collectIncome", "subcollect", "borrow"].includes(action) ? "Receiving cash account" : "Paying cash account"}
              <select name="account" required className="h-9 rounded-md border bg-background px-2">
                {cashCodes.map(code => <option key={code} value={code}>{accounts[code]}</option>)}
              </select>
             </label>}
             {action === "collectIncome" && <label className="grid gap-1">Income receivable
                <select name="target" required defaultValue={rowTarget} className="h-9 rounded-md border bg-background px-2">
                 {receivables.map(row => <option key={row.id} value={row.id}>{row.memo} · {peso(row.outstanding)}</option>)}
               </select>
             </label>}
             {action === "cashDonation" && <label className="grid gap-1">Organization
                <select name="target" required defaultValue="" className="h-9 rounded-md border bg-background px-2" onChange={event => setCashPreview({ ...cashPreview, target: event.target.value })}>
                 <option value="" disabled>Select an organization</option>
                  {eligibleOrganizations.map(row => <option key={row.id} value={row.id}>{row.name}{row.isDAF ? " · pooled fund" : ""}</option>)}
               </select>
               <span className="text-xs text-muted-foreground">Tax and eligibility are checked at posting.</span>
             </label>}
             {action === "subcollect" && <label className="grid gap-1">Subscription
               <select name="target" required className="h-9 rounded-md border bg-background px-2">
                 {unpaidSubscriptions.map(row => <option key={row.id} value={row.id}>{holder(row.holderId)} · {row.date} · {peso(row.unpaid)} unpaid</option>)}
               </select>
             </label>}
              {action === "borrow" && <>
                <label>Lender or loan name<Input name="name" required maxLength={120} /></label>
                <label>Annual interest (%)<Input name="rate" type="number" min="0" max="100" step="0.000001" required /></label>
                <label>Nature<select name="proceeds" className="h-9 w-full rounded-md border bg-background px-2"><option value="cash">New cash borrowing</option><option value="existing">Existing opening debt (no cash receipt)</option></select></label>
                <label className="flex items-center gap-2"><input name="scheduled" type="checkbox" />Payoff is scheduled</label>
             </>}
             {action === "repay" && <label className="grid gap-1">Loan
               <select name="target" required className="h-9 rounded-md border bg-background px-2">
                 {asOfRegisters.debts.map(row => <option key={row.id} value={row.id}>{row.name} · {peso(-balance(entries, "2000", row.id))} principal</option>)}
               </select>
              </label>}
              {action === "repay" && <>
                <label>Principal (optional split)<Input name="principal" type="number" min="0" step="0.01" /></label>
                <label>Interest (optional split)<Input name="interest" type="number" min="0" step="0.01" /></label>
                <p className="text-xs text-muted-foreground sm:col-span-2">Leave both blank to apply the server&apos;s daily-interest calculation. If entered, principal plus interest must equal the payment.</p>
              </>}
            {action === "transfer" && <label className="grid gap-1">Destination cash account
              <select name="target" defaultValue="1010" className="h-9 rounded-md border bg-background px-2">
                {cashCodes.map(code => <option key={code} value={code}>{accounts[code]}</option>)}
              </select>
            </label>}
             {action === "exppay" && <label className="grid gap-1">Outstanding fee
               <select name="target" required defaultValue={rowTarget} className="h-9 rounded-md border bg-background px-2">
                {fees.map(fee => <option key={fee.tag} value={fee.tag}>{fee.label} · {peso(fee.outstanding)}</option>)}
              </select>
            </label>}
              {action === "taxpay" && <label className="grid gap-1">Outstanding BIR item
               <select name="target" required defaultValue={rowTarget} className="h-9 rounded-md border bg-background px-2">
                 {taxItems.map(item => <option key={`${item.tag}:${item.entryId}`} value={item.tag}>{item.label} · {peso(item.outstanding)}</option>)}
              </select>
             </label>}
             {action === "taxpay" && <>
               <p className="text-xs text-muted-foreground sm:col-span-2">Record an authorized BIR payment already completed outside this application. This action does not send money or mark a return filed.</p>
               <label>Payment channel<Input name="paymentChannel" required maxLength={100} /></label>
               <label>Transaction reference<Input name="transactionReference" required maxLength={200} /></label>
               <label className="sm:col-span-2">Uploaded payment evidence (PDF, JPEG or PNG, up to 1 MB)<Input name="paymentEvidence" type="file" required accept="application/pdf,image/jpeg,image/png" /></label>
             </>}
             {["interest", "dividend", "accrueInterest", "accrueDividend", "collectIncome"].includes(action) && <IncomeEntryFields securities={securities} />}
              {action === "cashDonation" && <div className="sm:col-span-2"><DonationPreview {...cashPreview} charity={asOfRegisters.charities.find(row => row.id === cashPreview.target)} policy={policy} entries={entries} /></div>}
             {action === "cashDonation" && <fieldset className="space-y-2"><legend>Documents received</legend><label className="flex items-center gap-2"><input type="checkbox" name="cert" />Certificate of Donation (Form 2322)</label><label className="flex items-center gap-2"><input type="checkbox" name="f1800" />Form 1800 received</label><label>Reference number<Input name="documentReference" maxLength={200} /></label></fieldset>}
             <label>Memo<Input name="memo" maxLength={250} /></label>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => { closeEntry(); setFeedback(undefined); }}>Back</Button>
               <Button type="submit" disabled={saving}>{saving ? "Posting…" : action === "taxpay" ? "Record BIR Tax Payment" : "Post entry"}</Button>
            </div>
           </form>
          </LedgerDialog>}
         {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-sm text-destructive" : "text-sm"}>{feedback.text}</p>}
          {reversal && <LedgerDialog open onOpenChange={open => { if (!open) setReversal(null); }} title={`Reverse JE-${reversal.no}`} description="This creates a new reversing journal entry; the original entry remains immutable.">
             <form onSubmit={postReversal} className="flex flex-wrap items-end gap-3 text-sm">
               <label>Date<Input type="date" name="date" required defaultValue={asOf} /></label>
             <label>Reason<Input name="reason" required maxLength={200} /></label>
             <Button type="button" variant="outline" disabled={saving} onClick={() => setReversal(null)}>Cancel</Button>
              <Button type="submit" disabled={saving || !canReverse} title={!canReverse ? "Transactions approval permission or the posting source is unavailable." : undefined}>Post reversal</Button>
              {feedback && <p role={feedback.error ? "alert" : "status"} className="w-full text-sm">{feedback.text}</p>}
             </form></LedgerDialog>}
          {searchParams.get("record") && <Card><CardHeader><CardTitle>Linked record</CardTitle></CardHeader><CardContent>
            {entries.some(row => row.id === searchParams.get("record")) ? <Journal rows={entries.filter(row => row.id === searchParams.get("record"))} reverseAllowed={false} onReverse={() => {}} /> :
               <p className="text-sm">{asOfRegisters.charities.find(row => row.id === searchParams.get("record"))?.name ??
                 (asOfRegisters.subs.some(row => row.id === searchParams.get("record")) ? `Subscription ${searchParams.get("record")}` : "This record is unavailable in this workspace.")}</p>}
          </CardContent></Card>}
          {section === "Overview" && <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[["Portfolio market value", peso(market), `Cost ${peso(cost)} · unrealized ${peso(market - cost)}`],
              ["Cash across 3 accounts", peso(cash), "Operating and reserve accounts"],
              ["Giving this financial year", peso(giving), `Target ${peso(givingTarget)}`],
               ["Net worth at book value", peso(assets - liabilities), <>Liabilities {peso(liabilities)} · <StatusBadge status={balance(entries) === 0 ? "Books balanced" : "Check balances"} tone={balance(entries) === 0 ? "success" : "danger"} /></>]]
              .map(([label, value, note]) => <Card key={String(label)}><CardHeader><CardTitle className="text-sm">{label}</CardTitle></CardHeader>
                <CardContent><p className="text-lg font-semibold">{value}</p><p className="text-xs text-muted-foreground">{note}</p></CardContent></Card>)}
          </div>
            <div className="grid items-stretch gap-4 lg:grid-cols-2">
             <Card className="flex h-[680px] min-h-0 flex-col"><CardHeader><CardTitle>Needs Attention <span className="text-muted-foreground">({attention?.alerts.length ?? 0})</span></CardTitle></CardHeader>
                <CardContent className="flex min-h-0 flex-1 flex-col gap-3">
                 {!attention && <p role="status">Attention evaluation unavailable.</p>}
                 {attention?.unavailable.map(message => <p key={message} role="status" className="text-sm text-muted-foreground">{message}</p>)}
                 {attention && !attention.alerts.length && <p className="text-sm text-muted-foreground">No items need attention in your authorized workspaces.</p>}
                  <div id="overview-attention-alerts" className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-2">
                   {attention?.alerts.slice(0, attentionExpanded ? undefined : 5).map(alert => <article key={alert.id} className={`rounded-md border border-l-4 p-3 ${alert.severity === "critical" ? "border-l-red-600 dark:border-l-red-400" : alert.severity === "warning" ? "border-l-amber-600 dark:border-l-amber-400" : "border-l-sky-600 dark:border-l-sky-400"}`}>
                    <div className="flex items-start justify-between gap-3"><div className="min-w-0 space-y-1"><h3 className="break-words text-sm font-semibold">{alert.title}</h3><StatusBadge status={alert.severity} tone={alert.severity === "critical" ? "danger" : alert.severity === "warning" ? "warning" : "info"} /></div>
                    <a className="shrink-0 text-sm font-medium text-primary underline underline-offset-4" href={alert.link}>Open<span className="sr-only"> {alert.title}</span></a></div>
                   <p className="mt-1 text-sm text-muted-foreground">{alert.message}</p>
                   <details className="mt-2 text-xs"><summary className="cursor-pointer">Rule details</summary><dl className="mt-2 space-y-1">
                     {Object.entries({ rule: alert.policyReference, evaluatedAt: alert.evaluatedAt, ...alert.details }).map(([key, value]) => <div key={key}><dt className="inline font-medium">{key}: </dt><dd className="inline">{String(value)}</dd></div>)}
                   </dl></details>
                   </article>)}
                   </div>
                   {attention && attention.alerts.length > 5 && <Button type="button" variant="outline" size="sm" className="mt-auto self-start" aria-expanded={attentionExpanded} aria-controls="overview-attention-alerts" onClick={() => setAttentionExpanded(value => !value)}>
                     {attentionExpanded ? "Show less" : `Show more (${attention.alerts.length - 5} more)`}
                   </Button>}
               </CardContent></Card>
              <Card className="flex h-[680px] min-h-0 flex-col"><CardHeader><CardTitle>Allocation Against Target</CardTitle></CardHeader><CardContent className="min-h-0 flex-1 space-y-5 overflow-y-auto">
               {!attention?.allocation.length && <p className="text-sm text-muted-foreground">Allocation is unavailable without portfolio viewing access or configured asset classes.</p>}
                <div className="flex flex-wrap gap-2" aria-label="Allocation status legend">{Object.values(allocationStyles).map(style => <StatusBadge key={style.label} status={style.label} tone={style.tone} />)}</div>
                {attention?.allocation.map(group => <div key={group.id} className="space-y-2 text-sm">
                  <div className="flex flex-wrap justify-between gap-2"><span>{group.name}</span><span>{group.actual.toFixed(1)}% / {group.target}% target</span></div>
                  <StatusBadge status={allocationStyles[group.status].label} tone={allocationStyles[group.status].tone} />
                  <div className="relative h-4 overflow-hidden rounded bg-muted" role="img" aria-label={`${group.name}: ${allocationStyles[group.status].label}, actual ${group.actual.toFixed(1)}%, target ${group.target}%, permitted range ${group.minimum} to ${group.maximum}%`}>
                    <span className="absolute inset-y-0 bg-primary/20" style={{ left: `${group.minimum}%`, width: `${group.maximum - group.minimum}%` }} />
                    <span className={`absolute inset-y-1 left-0 ${allocationStyles[group.status].bar}`} style={{ width: `${Math.min(100, Math.max(0, group.actual))}%` }} />
                   <span className="absolute inset-y-0 border-l-2 border-foreground" style={{ left: `${group.target}%` }} />
                  </div><p className="text-xs text-muted-foreground">Allowed range {group.minimum}% to {group.maximum}%</p>
               </div>)}
                <p className="text-xs text-muted-foreground">Solid bar: actual · Shaded band: permitted range · Vertical line: target. Near edge: outer 20% of the permitted range on either side; exact bounds are permitted.</p>
             </CardContent></Card>
           </div>
           <Card><CardHeader><CardTitle>Latest six entries</CardTitle></CardHeader><CardContent>
                <Journal rows={(recentEntries ?? entries).slice(0, 6)} showActions={false} showRegisterTag={false} />
           </CardContent></Card>
        </>}
        {section === "Transactions" && <Card><CardContent className="space-y-4">
           <div className="flex flex-wrap items-end gap-3 text-sm">
             <label>Search<Input placeholder="Description or JE number" value={query} onChange={e => setQuery(e.target.value)} /></label>
             <label>From<Input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
             <label>To<Input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
            <label className="grid gap-1">Entry type<select className="h-9 rounded-md border bg-background px-2" value={type} onChange={e => setType(e.target.value)}>
              <option value="">All types</option>{Object.entries(lineLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
            </select></label>
            <label className="grid gap-1">Security<select className="h-9 rounded-md border bg-background px-2" value={ticker} onChange={e => setTicker(e.target.value)}>
              <option value="">All securities</option>{securities.map(row => <option key={row.sym}>{row.sym}</option>)}
            </select></label>
            <label className="flex h-9 items-center gap-2"><input type="checkbox" checked={includeReversed} onChange={e => setIncludeReversed(e.target.checked)} /> Include reversed</label>
            <Button variant="outline" onClick={() => downloadJournal(filtered)} disabled={!filtered.length}><Download /> Export filtered CSV</Button>
          </div>
          <p className="text-sm text-muted-foreground">Showing {Math.min(250, filtered.length)} of {filtered.length} entries</p>
           <Journal rows={filtered.slice(0, 250)} reverseAllowed={canReverse} onReverse={entry => { setReversal(entry); setFeedback(undefined); }} />
        </CardContent></Card>}
         {section === "Portfolio & rebalancing" && <>
            <Panel active={activeTab === 1 && fees.length > 0}>
            <Card><CardHeader><CardTitle>Outstanding accrued fees</CardTitle></CardHeader><CardContent>
             <Grid headers={["Fee", "Outstanding"]} rows={fees.map(fee => [fee.label, peso(fee.outstanding)])} />
           </CardContent></Card>
           </Panel><Panel active={activeTab === 0}>
           <Card><CardHeader><CardTitle>Allocation</CardTitle></CardHeader><CardContent>
            <Grid headers={["Asset class", "Market value", "Current weight", "Target (range)", "Drift", "Status", "Rebalance amount"]}
              rows={allocation.map(row => {
                const drift = row.actual - row.target;
                const status = drift > row.band ? "Overweight" : drift < -row.band ? "Underweight" : Math.abs(drift) >= row.band * 0.6 ? "Near edge" : "Within band";
                const amount = market * row.target / 100 - row.value;
                return [<span id={`allocation-${row.id}`} key={row.id}>{row.name}</span>, peso(row.value), `${row.actual.toFixed(1)}%`, `${row.target}% (${Math.max(0, row.target - row.band)}-${Math.min(100, row.target + row.band)}%)`, <span key="drift" title="Difference from target">{drift > 0 ? "+" : ""}{drift.toFixed(1)} pts</span>, <StatusBadge key="status" status={status} tone={status === "Within band" ? "success" : "warning"} />, `${amount < 0 ? "Reduce" : "Add"} ${peso(Math.abs(amount))}`];
              })} />
          </CardContent></Card>
           </Panel><Panel active={activeTab === 1}>
           <Card><CardHeader><CardTitle>Holdings</CardTitle></CardHeader><CardContent>
            <Grid headers={["Security", "Class · Tax class", "Account", "Units", "Avg cost", "Cost basis", "Price", "Market value", "Unrealized"]}
              rows={holdings.filter((row, index, all) => all.findIndex(item => item.sym === row.sym && item.acctType === row.acctType) === index).map(row => {
                const lots = holdings.filter(item => item.sym === row.sym && item.acctType === row.acctType);
                const units = lots.reduce((sum, item) => sum + item.openQty, 0), basis = lots.reduce((sum, item) => sum + item.cost, 0), value = lots.reduce((sum, item) => sum + item.market, 0);
                 return [<div key="security"><strong>{row.sym}</strong><p className="text-xs text-muted-foreground">{row.security.name}</p></div>, <div key="class">{asOfRegisters.classes.find(group => group.id === row.security.cls)?.name}<p className="text-xs text-muted-foreground">{friendlyTaxClass(row.security.taxClass)}</p></div>, row.acctType, units.toLocaleString(undefined, { maximumFractionDigits: 6 }), peso(basis / units), peso(basis), <div key="price">{peso(row.security.price)}<p className="text-xs text-muted-foreground">{row.security.priceDate}</p></div>, peso(value), <div key="gain" className={value >= basis ? "text-emerald-700" : "text-red-700"}>{peso(value - basis)}<p className="text-xs">{(basis ? (value - basis) / basis * 100 : 0).toFixed(1)}%</p></div>];
              })} />
           </CardContent></Card>
           </Panel><Panel active={activeTab === 2}>
             <Card><CardHeader><CardTitle>Gift or sell appreciated securities</CardTitle></CardHeader><CardContent className="space-y-3">
               <p className="text-sm text-muted-foreground">Sec. 34(H): property deductions use acquisition cost, not market value. Figures exclude broker costs and are estimates for review.</p>
              <Grid headers={["Lot", "Acquired", "Units", "Market value", "Gain", "Tax if sold", "Deduction if gifted", "Deduction if sold & cash given", "Action"]}
                 rows={[...candidates].sort((a, b) => { const overweight = (id: string) => allocation.some(group => group.id === id && group.actual > group.target + group.band); return Number(overweight(b.security.cls)) - Number(overweight(a.security.cls)) || a.lot.date.localeCompare(b.lot.date); }).map(row => [<div key={row.lot.id}>{row.lot.sym}<p className="text-xs text-muted-foreground">{friendlyTaxClass(row.security.taxClass)}</p>{allocation.some(group => group.id === row.security.cls && group.actual > group.target + group.band) && <StatusBadge status="Overweight" tone="warning" />}</div>, row.lot.date, row.lot.openQty.toLocaleString(), peso(row.fairValue), <div key="gain">{peso(row.gain)}<p className="text-xs">{(row.cost ? row.gain / row.cost * 100 : 0).toFixed(1)}%</p></div>, peso(row.tax), peso(row.cost), peso(row.cashDeduction),
                    <div key={row.lot.id} className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={!canPost} onClick={() => { chooseEntry("trade:sell"); setGiftLot(row.lot.id); }}>Sell</Button><Button size="sm" variant="outline" disabled={!canPost || !eligibleOrganizations.length} onClick={() => { chooseEntry("trade:gift"); setGiftLot(row.lot.id); }}>Gift shares</Button></div>])} />
             </CardContent></Card>
           </Panel><Panel active={activeTab === 3}>
             <Card><CardHeader><CardTitle>Securities and price history</CardTitle></CardHeader><CardContent>
               <Grid headers={["Ticker", "Name", "Class", "Tax class", "Latest price", "Date", "Status", "Actions"]} rows={securities.map(row => [row.sym, row.name,
                   asOfRegisters.classes.find(group => group.id === row.cls)?.name ?? row.cls, friendlyTaxClass(row.taxClass), peso(row.price), friendlyDate(row.priceDate),
                  "inactive" in row && row.inactive ? <StatusBadge status="Inactive" tone="neutral" /> : <StatusBadge status="Active" tone="success" />, <div key={row.sym} className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setPriceHistory(row.sym)}>Price history</Button><Button size="sm" variant="outline" disabled={!canPost || !approved} onClick={() => setMasterEdit({ kind: "security", id: row.sym })}>Edit</Button></div>])} />
             </CardContent></Card>
           </Panel>
         </>}
         {section === "Charitable giving" && <>
            {documentGift && <LedgerDialog open onOpenChange={open => { if (!open) setDocumentGift(null); }} title={`Update documents for JE-${documentGift.no}`}>
             <form onSubmit={postDonationDocument} className="flex flex-wrap items-end gap-3">
               <label>Form {documentGift.data.exempt ? "2322" : "1800"} reference for JE-{documentGift.no}
                  <Input key={documentGift.id} name="reference" required maxLength={200} defaultValue={asOfDocuments?.[documentGift.id]?.reference} />
                </label>
                 {requiredDonationDocs(documentGift, asOfDocuments?.[documentGift.id]).map(row => <label key={`${documentGift.id}:${row.key}`} className="flex items-center gap-2">
                  <input type="checkbox" name={row.key} defaultChecked={row.ok} />{row.label}
                </label>)}
                <div className="flex w-full justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setDocumentGift(null)}>Cancel</Button>
                  <Button type="submit" disabled={saving}>Save reference</Button>
                </div>
             </form>
            </LedgerDialog>}
            <Panel active={activeTab === 0}><Card id="budget"><CardHeader><CardTitle>Budget &amp; donations</CardTitle></CardHeader><CardContent>
            <p className="mb-3 text-sm">{peso(giving)} given · {giving > givingTarget ? `Over target by ${peso(giving - givingTarget)}` : `${peso(givingTarget - giving)} remaining`}</p>
             <Grid headers={["Date", "Donee", "Donation type", "Market value", "Deduction basis", "Donor’s tax", "Documents"]}
              rows={gifts.map(row => [<span id={`donation-${row.id}`} key={row.id}>{row.date}</span>, organization(row.data.charityId), row.data.vehicle === "DAF" ? "Pooled fund" : String(row.data.vehicle),
                  peso(Number(row.data.amount ?? row.data.fmv ?? 0)),
                  peso(donationDeductionBasis(row.data)),
                  row.data.exempt ? "Exempt" : peso(Number(row.data.donorTax ?? 0)),
                   <div className="space-y-1" key={row.id}>
                     {requiredDonationDocs(row, asOfDocuments?.[row.id]).map(doc => <div key={doc.key}>{doc.label}: <StatusBadge status={doc.ok ? "Recorded" : "Missing"} tone={doc.ok ? "success" : "warning"} /></div>)}
                     {asOfDocuments?.[row.id] && <div>Reference: {asOfDocuments[row.id].reference}</div>}
                    {<Button size="sm" variant="outline" disabled={!canPost || reconciliationRole !== "approve"}
                      title={!canPost ? "Transactional posting service is unavailable." : reconciliationRole !== "approve" ? "Charitable-giving approval permission is required." : undefined}
                      onClick={() => { setDocumentGift(row); setFeedback(undefined); }}>Update documents</Button>}
                 </div>])} />
          </CardContent></Card>
            </Panel><Panel active={activeTab === 1}>
            <Card><CardHeader><CardTitle>Organizations &amp; grants</CardTitle></CardHeader><CardContent>
             <Grid headers={["Pooled fund", "Available balance"]}
                rows={asOfRegisters.charities.filter(row => row.isDAF).map(row => [row.name, peso(pooledBalance(entries, asOfRegisters.grants, row.id, asOf))])} />
                {canPost && entrySelection === "grant" && asOfRegisters.charities.some(row => row.isDAF) && <LedgerDialog open onOpenChange={open => { if (!open) closeEntry(); }} title="Record pooled-fund grant">
                 <form className="grid gap-3" onSubmit={async event => {
               event.preventDefault();
               if (saving) return;
               const form = event.currentTarget;
               const fields = new FormData(form);
               setSaving(true);
               try {
                  if (Number(fields.get("amount")) > pooledBalance(entries, asOfRegisters.grants, String(fields.get("fund")), String(fields.get("date")))) { mutationError("Grant exceeds the selected fund's available balance."); return; }
                 const result = await submitLedger("giving", { type: "grant", date: fields.get("date"),
                   fund: fields.get("fund"), recipient: fields.get("recipient"), amount: Number(fields.get("amount")), memo: fields.get("memo") });
                  mutationToast(result.ok, result.ok ? "Pooled-fund grant recorded." : result.message); setFeedback(undefined);
                  if (result.ok) { form.reset(); closeEntry(); router.refresh(); }
               } finally { setSaving(false); }
             }}>
               <label>Date<Input type="date" name="date" defaultValue={asOf} required /></label>
               <label className="grid gap-1">Fund<select className="h-9 rounded-md border bg-background px-2" name="fund" required value={grantFund} onChange={event => setGrantFund(event.target.value)}>
                  {asOfRegisters.charities.filter(row => row.isDAF).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
               </select></label>
               <label className="grid gap-1">Recipient<select className="h-9 rounded-md border bg-background px-2" name="recipient" required>
                  {grantRecipients.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}
               </select></label>
                <p className="text-sm" role="status">Available balance: {peso(pooledBalance(entries, asOfRegisters.grants, grantFund, asOf))}</p>
                <label>Grant amount<Input name="amount" type="number" min="0.01" max={Math.max(0, pooledBalance(entries, asOfRegisters.grants, grantFund, asOf))} step="0.01" required /></label>
               <label>Purpose / memo<Input name="memo" maxLength={500} /></label>
                <div className="flex gap-2"><Button type="submit" disabled={saving}>Record grant</Button>
                <Button type="button" variant="outline" onClick={closeEntry}>Back</Button></div>
              </form>
              </LedgerDialog>}
            <Grid headers={["Organization", "SEC registration", "TIN", "Jurisdiction", "Focus area", "Donee status", "Accreditation until", "Admin expenses", "Pooled fund", "Status", "Vetting", "Notes", "Actions"]}
               rows={asOfRegisters.charities.map(row => [<span id={`organization-${row.id}`} key={row.id}>{row.name}</span>, row.reg, String(row.tin ?? "—"), row.jurisdiction, row.focus, row.donee, row.accredUntil || "—", row.expenseRatio === null ? "Not verified" : `${row.expenseRatio}%`, row.isDAF ? "Yes" : "No", row.active === false || row.inactive ? "Inactive" : "Active",
                Object.values(row.checks).every(Boolean) ? "Complete" : "Incomplete", row.notes || "—", <Button key={row.id} size="sm" variant="outline" disabled={!canPost || !approved} onClick={() => setMasterEdit({ kind: "organization", id: row.id })}>Edit</Button>])} />
            <Grid headers={["Date", "Pooled fund", "Recipient", "Amount"]}
                rows={asOfRegisters.grants.filter(row => row.date <= asOf).map(row => [row.date, organization(row.dafId), organization(row.toId), peso(row.amount)])} />
           </CardContent></Card>
           </Panel>
        </>}
         {section === "Inflows & investing" && <>
           <Panel active={activeTab === 0}>
           <Card><CardHeader><CardTitle>Capital raised</CardTitle></CardHeader><CardContent>
            <Grid headers={["Financial-year metric", "Amount"]} rows={[
              ["Subscription collections", peso(raised[0])], ["Cash from new subscriptions", peso(raised[1])],
              ["Deposits and advances", peso(raised[2])], ["Total raised", peso(raised.reduce((sum, amount) => sum + amount, 0))],
               ["Capital-raising target", peso(policy.savingsTarget)],
               ["Income earned, gross", peso(-balance(fiscalEntries.filter(row => row.type !== "closing"), "4000") - balance(fiscalEntries.filter(row => row.type !== "closing"), "4010"))],
               ["Final tax on investment income", peso(balance(fiscalEntries.filter(row => row.type !== "closing"), "5300"))],
             ]} />
             <progress className="mt-3 w-full" aria-label="Capital raising progress" max={Math.max(1, policy.savingsTarget)} value={raised.reduce((sum, amount) => sum + amount, 0)} />
           </CardContent></Card>
           </Panel><Panel active={activeTab === 1}>
           <Card><CardHeader><CardTitle>Income receivable</CardTitle></CardHeader><CardContent>
             <Grid headers={["Recognized", "Item", "Payable", "Gross", "Final tax on receipt", "Action"]}
              rows={receivables.map(row => [row.recognized, <span key={row.id} id={`receivable-${row.id}`}>{row.memo}</span>,
                 row.due || "—", peso(row.outstanding), peso(row.tax), canPost ? <Button size="sm" variant="outline" key={row.id}
                   onClick={() => rowEntry("cash:collectIncome", row.id)}>Receive</Button> : "View only"])} />
          </CardContent></Card>
           </Panel><Panel active={activeTab === 2}>
           <Card id="pre-investment"><CardHeader><CardTitle>Pre-investment checks</CardTitle></CardHeader><CardContent>
            <Grid headers={["Requirement", "Status", "Evidence"]}
                rows={checks.map(check => [check.name, <StatusBadge key={check.name} status={check.ok ? "Ready" : "Needs attention"} tone={check.ok ? "success" : "warning"} />, check.detail])} />
          </CardContent></Card>
           </Panel><Panel active={activeTab === 3}>
           <Card><CardHeader><CardTitle>Deployment planner</CardTitle></CardHeader><CardContent className="space-y-3">
            <p className="text-sm font-medium">§2.3 · cash-flow rebalancing</p>
            <div className="grid gap-3 sm:grid-cols-3"><label className="block text-sm">Amount to invest (PHP)
              <Input type="number" min="0.01" step="0.01" value={deploymentAmount} onChange={event => setDeploymentAmount(event.target.value)} />
            </label><label className="text-sm">Lump-sum threshold<Input type="number" min="0" step="0.01" value={deploymentThreshold} onChange={event => setDeploymentThreshold(Number(event.target.value))} /></label><label className="text-sm">Monthly tranches<Input type="number" min="1" max="6" step="1" value={deploymentTranches} onChange={event => setDeploymentTranches(Math.max(1, Math.min(6, Number(event.target.value))))} /></label></div>
            <p role="status">{peso(Number(deploymentAmount) || 0)} across {plan.length} {plan.length === 1 ? "tranche" : "monthly tranches"}. Preview only; no funds are committed.</p>
            {checks.some(row => !row.ok) && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">Deployment on hold: complete the pre-investment checklist before investing.</p>}
            <Grid headers={["Asset class", "Now", "Target", ...Array.from({ length: 6 }, (_, i) => `T${i + 1}`), "After"]} rows={[
              ...allocation.map((row, index) => [row.name, `${row.actual.toFixed(1)}%`, `${row.target}%`, ...Array.from({ length: 6 }, (_, i) => plan[i] ? peso(plan[i].split[index]) : "—"), `${(market + Number(deploymentAmount) > 0 ? (row.value + plan.reduce((sum, tranche) => sum + tranche.split[index], 0)) / (market + (Number(deploymentAmount) || 0)) * 100 : 0).toFixed(1)}%`]),
              ["Total", `${market > 0 ? 100 : 0}%`, `${allocation.reduce((sum, row) => sum + row.target, 0)}%`, ...Array.from({ length: 6 }, (_, i) => plan[i] ? peso(plan[i].amount) : "—"), `${market + Number(deploymentAmount) > 0 ? 100 : 0}%`],
            ]} />
            <details><summary className="cursor-pointer text-sm font-medium">How this works</summary><p className="mt-2 text-sm text-muted-foreground">Amounts at or below the threshold deploy in one tranche. Larger amounts are split over the selected months. Each tranche prioritizes underweight classes, recalculating weights after each allocation. Values are rounded to centavos and totals reconcile to the amount invested.</p></details>
          </CardContent></Card>
           </Panel><Panel active={activeTab === 2}>
           <Card><CardHeader><CardTitle>Cash reserves</CardTitle></CardHeader><CardContent>
            <Grid headers={["Account", "Balance", "Minimum"]}
              rows={cashCodes.map((code, i) => [accounts[code], peso(balance(entries, code)),
                i === 1 ? peso(policy.reserveMonths * policy.monthlyExpenses) : i === 2 ? peso(policy.liquidityNeed) : "—"])} />
          </CardContent></Card>
          <Card><CardHeader><CardTitle>Loan balances</CardTitle></CardHeader><CardContent>
             <Grid headers={["Loan", "Rate", "Principal", "Accrued interest", "Current month interest", "Payoff scheduled"]}
               rows={asOfRegisters.debts.map(row => [row.name, `${row.rate}%`, peso(-balance(entries, "2000", row.id)),
                 peso(-balance(entries, "2100", row.id)), peso(loanInterest(entries, row, asOf, policy.dayCount)), approved && canPost ?
                   <input key={row.id} type="checkbox" aria-label={`Payoff scheduled for ${row.name}`} checked={row.scheduled} disabled={saving} onChange={async event => {
                     const scheduled = event.currentTarget.checked; setSaving(true);
                     try {
                       const result = await executeLedgerCommand({ type: "master", entity: "debts", operation: "upsert", id: row.id,
                         revision: registers.masterRevisions?.debts ?? 0, value: { id: row.id, scheduled } });
                        mutationToast(result.ok, result.ok ? "Payoff schedule updated." : result.message); setFeedback(undefined);
                       if (result.ok) router.refresh();
                     } finally { setSaving(false); }
                   }} /> : row.scheduled ? "Yes" : "No"])} />
           </CardContent></Card>
           </Panel>
        </>}
         {section === "Capital stock" && <>
           <Panel active={activeTab === 0}>
             <Card><CardHeader><CardTitle>SEC capital requirements</CardTitle></CardHeader><CardContent>
                 <Grid headers={["Statutory requirement", "Supporting metrics", "Status"]} rows={capital.checks.map((row, index) => [row.label, index === 0 ? `${capital.subscribed.toLocaleString()} / ${capital.authorized.toLocaleString()} sh` : index === 1 ? `${peso(capital.paid)} / ${peso(capital.amount)}` : index === 2 ? `${capital.subscribed.toLocaleString()} subscribed; ${capital.authorized.toLocaleString()} authorized` : `${capital.issued.toLocaleString()} sh issued`, <StatusBadge key={row.label} status={row.ok ? "Ready" : "Needs attention"} tone={row.ok ? "success" : "warning"} />])} />
             </CardContent></Card><Card><CardHeader><CardTitle>Equity</CardTitle></CardHeader><CardContent>
               <Grid headers={["Equity account", "Balance"]} rows={Object.keys(accounts).filter(code => code.startsWith("3"))
                 .map(code => [accounts[code], peso(-balance(entries, code))]).concat([["Total contributed capital and retained earnings", peso(-Object.keys(accounts).filter(code => code.startsWith("3")).reduce((sum, code) => sum + balance(entries, code), 0))]])} />
               <details className="mt-3 text-sm"><summary className="cursor-pointer">How this works</summary>Equity includes issued and subscribed capital, subscriptions receivable, premiums, qualifying deposits and retained earnings. Amounts come from the ledger as of the selected date.</details>
             </CardContent></Card>
           </Panel><Panel active={activeTab === 1}>
             <Card><CardHeader><CardTitle>Stockholder register</CardTitle></CardHeader><CardContent>
                <Grid headers={["Name", "TIN", "Nationality", "Address", "Status / type", "Shares held", "Ownership", "Dividend withholding", "Actions"]} rows={[...asOfRegisters.holders].sort((a, b) => a.name.localeCompare(b.name)).map(row => {
                  const shares = asOfRegisters.certs.filter(cert => cert.holderId === row.id && certificateActiveAt(cert, asOf)).reduce((sum, cert) => sum + cert.shares, 0) +
                    asOfRegisters.subs.filter(sub => sub.holderId === row.id && !("cancelled" in sub && sub.cancelled) && (!sub.issuedAt || sub.issuedAt > asOf)).reduce((sum, sub) => sum + sub.shares, 0);
                 return [row.name, row.tin, row.nationality, row.address || "—", `${row.active === false || row.inactive ? "Inactive" : "Active"} · ${row.type}`, shares.toLocaleString(), `${(capital.outstanding ? shares / capital.outstanding * 100 : 0).toFixed(2)}%`,
                   `${row.type === "domestic" ? 0 : row.type === "individual" ? policy.divWhtInd : policy.divWhtNr}%`, <Button key={row.id} size="sm" variant="outline" disabled={!canPost || !approved} onClick={() => setMasterEdit({ kind: "holder", id: row.id })}>Edit</Button>];
               })} />
             </CardContent></Card>
           </Panel>
            <Panel active={activeTab === 4}><Card><CardHeader><CardTitle>Dividend register</CardTitle></CardHeader><CardContent>
                <Grid headers={["Declared", "Payment date", "Gross", "Status", "Action"]} rows={asOfRegisters.dividends.filter(row => row.date <= asOf).map(row =>
                 [row.date, row.payDate, peso(row.gross), row.cancelled ? <StatusBadge status="Cancelled" tone="neutral" /> : row.paidAt ? <StatusBadge status={`Paid · ${row.paidAt}`} tone="success" /> : <StatusBadge status="Awaiting payment" tone="warning" />,
                  canPost && approved && !row.cancelled && !row.paidAt ? <Button key={row.id} variant="outline" size="sm" onClick={() => rowEntry("capital:payDividend", row.id)}>Pay</Button> : !row.cancelled && !row.paidAt ? "Approve permission required" : ""])} />
           </CardContent></Card>
           </Panel><Panel active={activeTab === 3}><Card><CardHeader><CardTitle>Subscriptions</CardTitle></CardHeader><CardContent>
             <p className="mb-3 text-sm">Authorized: {asOfRegisters.corp.authorized.toLocaleString()} shares at {peso(asOfRegisters.corp.par)} par</p>
             <Grid headers={["Date", "Subscriber", "Type", "Shares", "Price", "Amount", "Paid", "Unpaid", "Payment due", "DST", "Certificate", "Actions"]}
                rows={asOfRegisters.subs.filter(row => row.date <= asOf).map(row => {
                const unpaid = balance(entries, "3020", row.id);
                const dst = entries.filter(entry => entry.type === "subscribe" && (entry.data.subId === row.id || entry.lines.some(line => line.tag === row.id))).reduce((sum, entry) => sum + entry.lines.filter(line => line.acct === "2200").reduce((total, line) => total + line.cr, 0), 0);
                return [row.date, holder(row.holderId), row.kind === "incorporation" ? "At incorporation" : row.kind === "increase" ? "Approved capital increase" : "Unissued authorized shares", row.shares.toLocaleString(), peso(row.price), peso(row.shares * row.price),
                   peso(row.shares * row.price - unpaid), unpaid > 0.004 ? peso(unpaid) : "—", <div key={`${row.id}:due`}>{row.callDue || "—"}{unpaid > 0.004 && row.callDue && new Date(`${row.callDue}T00:00:00Z`).getTime() + 30 * 86400000 <= new Date(`${asOf}T00:00:00Z`).getTime() && <StatusBadge status="Delinquent" tone="danger" />}</div>, <div key={`${row.id}:dst`}>{peso(dst)}<p className="text-xs text-muted-foreground">{row.shares * asOfRegisters.corp.par ? (dst / (row.shares * asOfRegisters.corp.par) * 100).toFixed(2) : "0"}% of par</p></div>, <div key={`${row.id}:certificate`}><StatusBadge status={row.certNo ? `No. ${row.certNo}` : unpaid > 0.004 ? "Awaiting payment" : "Awaiting issuance"} tone={row.certNo ? "success" : "warning"} />{row.issuedAt && <p className="text-xs">{row.issuedAt}</p>}</div>, canPost ? <div className="flex flex-wrap gap-2" key={row.id}>
                     {unpaid > 0.004 ? <>
                       <Button size="sm" variant="outline" onClick={() => rowEntry("capital:subcollect", row.id)}>Record payment</Button>
                       {approved && <Button size="sm" variant="outline" onClick={() => rowEntry("capital:callSubscription", row.id)}>Record or change call</Button>}
                     </> : !row.issuedAt && approved ? <Button size="sm" variant="outline" onClick={() => rowEntry("capital:issueCertificate", row.id)}>Issue certificate</Button> : null}
                   </div> : "View only"];
              })} />
          </CardContent></Card>
           </Panel><Panel active={activeTab === 2}><Card><CardHeader><CardTitle>Stock &amp; transfer book</CardTitle></CardHeader><CardContent>
             <Grid headers={["Date", "From", "To", "Shares", "eCAR", "Surrendered → New", "Action"]}
                 rows={asOfRegisters.transfers.filter(row => row.date <= asOf).map(row => [row.date, holder(row.fromId), holder(row.toId), row.shares.toLocaleString(), row.carRef, `${asOfRegisters.certs.filter(cert => (row.sourceCertIds ?? (row.sourceCertId ? [row.sourceCertId] : [])).includes(cert.id)).map(cert => cert.no).join(", ") || "Not recorded"} → ${row.newCerts.join(", ")}`,
                 row.voidedAt ? `Voided ${row.voidedAt}` : canPost && approved ? <Button size="sm" key={row.id} variant="outline" onClick={() => rowEntry("capital:voidTransfer", row.id)}>Void</Button> : ""])} />
              {[...asOfRegisters.holders].sort((a, b) => a.name.localeCompare(b.name)).map(person => {
                const subscriptions = asOfRegisters.subs.filter(sub => sub.holderId === person.id && sub.date <= asOf);
                const certificates = asOfRegisters.certs.filter(cert => cert.holderId === person.id && cert.date <= asOf);
               const shares = certificates.filter(cert => certificateActiveAt(cert, asOf)).reduce((sum, cert) => sum + cert.shares, 0) + subscriptions.filter(sub => !sub.issuedAt || sub.issuedAt > asOf).reduce((sum, sub) => sum + sub.shares, 0);
               const ledgerRows: ReactNode[][] = [
                 ...subscriptions.map(sub => [sub.date, `Subscription to ${sub.shares.toLocaleString()} shares @ ${peso(sub.price)}`, "—", `${sub.shares.toLocaleString()} sh`, "—", peso(sub.shares * sub.price)]),
                 ...entries.flatMap(entry => entry.lines.filter(line => line.acct === "3020" && line.cr > 0 && subscriptions.some(sub => sub.id === line.tag)).map(line => [entry.date, `Instalment paid on subscription of ${subscriptions.find(sub => sub.id === line.tag)?.date}`, "—", "—", "—", peso(line.cr)])),
                 ...certificates.map(cert => [cert.date, `Certificate issued for ${cert.shares.toLocaleString()} shares`, cert.no, "—", "—", "—"]),
                  ...asOfRegisters.transfers.filter(row => row.date <= asOf && !row.voidedAt && (row.fromId === person.id || row.toId === person.id)).map(row => [row.date, `Transfer ${row.fromId === person.id ? "to " + holder(row.toId) : "from " + holder(row.fromId)}`, row.newCerts.join(", "), row.toId === person.id ? `${row.shares.toLocaleString()} sh` : "—", row.fromId === person.id ? `${row.shares.toLocaleString()} sh` : "—", "—"]),
               ].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
               return <details key={person.id} className="my-3 rounded-md border p-3"><summary className="cursor-pointer"><span className="inline-flex w-[95%] flex-wrap items-center justify-between gap-3"><span><strong>{person.name}</strong><span className="ml-2 text-xs text-muted-foreground">{person.nationality} · TIN {person.tin} · {person.address || "Address not recorded"}</span></span><strong>{shares.toLocaleString()} sh</strong></span></summary><Grid headers={["Date", "Particulars", "Certificate", "Shares in", "Shares out", "Amount"]} rows={ledgerRows} /></details>;
             })}
           </CardContent></Card>
           </Panel>
        </>}
          {section === "Tax compliance" && <><details className="relative ml-auto w-fit"><summary className="cursor-pointer rounded-md border px-4 py-2 text-sm font-medium">Export</summary><div className="absolute right-0 z-10 mt-2 grid w-80 gap-2 rounded-md border bg-background p-3 shadow-lg">
           <p role="note" className="text-xs text-muted-foreground">Exports are workpapers, not BIR or SEC submissions.</p>
            <Button variant="outline" onClick={() => {
               const pack = filingReviewPack(entries, asOfRegisters, asOf, asOfDocuments);
              const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }));
              const link = document.createElement("a"); link.href = url; link.download = "accountant-review-workpapers.json"; link.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}><Download /> Accountant review pack</Button>
            {([["tax", "BIR liabilities"], ["giving", "Charitable contributions"], ["dividends", "Dividend withholding"]] as const).map(([key, label]) =>
               <Button key={key} variant="outline" onClick={() => downloadCsv(`${key}-workpaper.csv`, taxReports(entries, asOfRegisters, asOfDocuments)[key])}>
                <Download /> {label} CSV
              </Button>)}
           </div></details>
              <Panel active={activeTab === 0 || activeTab === 1}><Card><CardHeader><CardTitle>{activeTab === 1 ? "History" : "To do"}</CardTitle></CardHeader><CardContent><TaxRegister entries={entries} documents={asOfDocuments} currentDocuments={donationDocuments} today={asOf} secDate={asOfRegisters.corp.secRegDate} history={activeTab === 1} canPay={canPost} canFile={canPost && approved && asOfDocuments !== null} onPay={tag => rowEntry("cash:taxpay", tag)} onFile={setFilingEntry} /></CardContent></Card></Panel><Panel active={activeTab === 2}>
             <Card><CardHeader><CardTitle>Donor&apos;s tax: calendar year {asOf.slice(0, 4)}</CardTitle></CardHeader><CardContent>
               <Grid headers={["Date", "Journal", "Taxable gift", "Cumulative gifts", "Incremental donor's tax"]}
                   rows={donorYear(entries, asOf.slice(0, 4), policy.donorRate, policy.donorExempt).map(row =>
                   [row.entry.date, `JE-${row.entry.no}`, peso(Number(row.entry.data.amount)), peso(row.cumulative), peso(row.tax)])} />
             </CardContent></Card>
             <Card><CardHeader><CardTitle>Charitable deduction (not booked)</CardTitle></CardHeader><CardContent>
               <p className="mb-3 text-sm">{deduction.itemized ? "Itemized deduction; property gifts use acquisition cost." : "Optional standard deduction: no additional charitable deduction."}</p>
                <Grid headers={["Measure", "Amount"]} rows={[["Fully deductible gifts", peso(deduction.full)], ["Gifts subject to cap (shares at cost)", peso(deduction.limited)],
                  [`${policy.deductCap}% limit (${policy.deductCap}% of ${peso(policy.taxableIncome)} taxable income)`, peso(deduction.limit)], ["Allowed deduction", peso(deduction.deductible)], [`Estimated tax saving (${policy.marginalRate}%)`, peso(deduction.saving)]]} />
                {deduction.excluded > 0 && <p className="text-sm text-muted-foreground">{deduction.excluded} gift{deduction.excluded === 1 ? "" : "s"} excluded because the recorded deduction basis is outside the supported currency range.</p>}
             </CardContent></Card>
            </Panel><Panel active={activeTab === 3}><Card><CardHeader><CardTitle>Investment and capital taxes</CardTitle></CardHeader><CardContent className="space-y-4">
             <Grid headers={["Tax", "Financial-year amount"]} rows={[
               [`Final tax on interest (${policy.intFwt}%) · domestic corporate dividends are exempt and excluded`, peso(balance(fiscalEntries.filter(row => row.type !== "dividend"), "5300"))],
               [`Stock transaction tax · gross listed sales ${peso(fiscalEntries.filter(row => row.type === "sell" && row.data.taxClass === "listed").reduce((sum, row) => sum + Number(row.data.gross ?? row.data.amount ?? 0), 0))}`, peso(balance(fiscalEntries, "5310"))],
               ["Unlisted capital gains tax", peso(balance(fiscalEntries, "5320"))],
               ["DST on original issue of shares (Form 2000)", peso(fiscalEntries.filter(row => String(row.data.taxForm).includes("2000")).reduce((sum, row) => sum + row.lines.filter(line => line.acct === "2200").reduce((total, line) => total + line.cr - line.dr, 0), 0))],
               ["Final tax withheld on dividends paid to stockholders (Forms 0619-F / 1601-FQ)", peso(fiscalEntries.filter(row => /0619-F|1601-FQ/.test(String(row.data.taxForm))).reduce((sum, row) => sum + row.lines.filter(line => line.acct === "2200").reduce((total, line) => total + line.cr - line.dr, 0), 0))],
             ]} />
             <Grid headers={["1707-A adjustment preview", "Amount"]} rows={[["Net gain on unlisted shares for the year", peso(cgtPreview.gain / 100)], [`CGT due at ${policy.cgtUnlisted}%`, peso(cgtPreview.due / 100)], ["CGT already booked", peso(cgtPreview.booked / 100)], ["Difference", peso(cgtDifference)]]} />
          {canPost && reconciliationRole === "approve" && <form className="flex flex-wrap items-end gap-3" onSubmit={async event => {
            event.preventDefault();
            if (saving || cgtYear.to >= fallbackAsOf || Math.abs(cgtDifference) < 0.005) return;
            const fields = new FormData(event.currentTarget);
            setSaving(true);
            try {
              const result = await submitLedger("cgt-reconcile", { date: fields.get("date"), fiscalStart: fields.get("fiscalStart") });
              mutationToast(result.ok, result.ok ? `CGT adjustment posted as JE-${result.number}.` : result.message); setFeedback(undefined);
              if (result.ok) router.refresh();
            } finally { setSaving(false); }
          }}>
            <label className="grid gap-1">Financial year<select name="fiscalStart" className="h-9 rounded-md border bg-background px-2" value={cgtStart} onChange={event => setCgtStart(event.target.value)} required>{[...new Set([fy.from, ...entries.map(row => fiscalDates(row.date, policy.fyStart).from)])].sort().reverse().map(start => <option key={start} value={start}>{start.slice(0, 4)} ({start} to {fiscalDates(start, policy.fyStart).to})</option>)}</select></label>
            <label>Adjustment date<Input name="date" type="date" max={fallbackAsOf} min={cgtYear.to} defaultValue={asOf} required /></label>
            <Button type="submit" disabled={saving || cgtYear.to >= fallbackAsOf || Math.abs(cgtDifference) < 0.005}>{Math.abs(cgtDifference) < 0.005 ? "Nothing to adjust" : "Post 1707-A adjustment"}</Button>
          </form>}
          </CardContent></Card></Panel></>}
            {isReconciliation && <Card><CardHeader><div className="flex flex-wrap items-start justify-between gap-3"><div><CardTitle>Statement review</CardTitle>
             <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Each month, match the ledger to bank and broker statements. Every difference needs an explanation before the month can be signed off.</p></div>
              <StatusBadge status={`${reconciledMonths} of ${completedMonthTotal} months signed off`} tone={reconciledMonths === completedMonthTotal ? "success" : "warning"} /></div></CardHeader><CardContent className="space-y-3">
            <MonthNavigation value={month} first={firstMonth} onChange={selectMonth} />
           {month && <nav aria-label="Reconciliation month status" className="flex flex-wrap gap-2">
              {Array.from({ length: 12 }, (_, index) => `${month.slice(0, 4)}-${String(index + 1).padStart(2, "0")}`).map(key => {
                const status = monthStatus(key);
                return <Button key={key} size="sm" variant={key === month ? "default" : "outline"} aria-current={key === month ? "date" : undefined}
                  onClick={() => selectMonth(key)}><span>{key.slice(5)} ·</span><StatusBadge status={status === "Signed" ? "Done" : status} tone={status === "Signed" ? "success" : status === "Changed" ? "danger" : status === "Draft" ? "warning" : status === "Future" ? "neutral" : "info"} /></Button>;
              })}
            </nav>}
             <p className="text-sm text-muted-foreground">{reconReview ? "The preparer edits figures; you review and approve." : "Signed in as Preparer. Enter bank and broker statement figures, explain differences, and save a draft."}</p>
            {reconciliations === null && <p className="text-sm text-muted-foreground">Reconciliation is read-only: draft storage is unavailable.</p>}
              {recon ? <p className="text-sm">{recon.signed_at ? <>Signed by <strong>{actorLabel(recon.approved_by, actor, actorName, undefined, actorNames)}</strong> on {friendlyDate(recon.signed_at)}</> :
                <>Waiting for approval by Finance head</>}</p> : snapshot?.at ? <p className="text-sm">Signed by <strong>{actorLabel(snapshot.by, actor, actorName, undefined, actorNames)}</strong> on {friendlyDate(snapshot.at)}</p>
               : <p className="text-sm text-muted-foreground">No signed statement snapshot for this month.</p>}
              {reconAttachment && <div className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"><span>Statement attachment: <strong>{reconAttachment.filename}</strong> ({Math.ceil(reconAttachment.size / 1024)} KB)</span><Button type="button" size="sm" variant="outline" disabled={downloadingReconEvidence} onClick={() => downloadReconEvidence(reconAttachment.id, reconAttachment.filename)}>{downloadingReconEvidence ? "Downloading..." : "Download attachment"}</Button></div>}
                {month && <div className="flex flex-wrap items-center justify-between rounded-md border px-3 py-2"><span className="font-medium">{month} · statement date {statementDate}</span><StatusBadge status={month >= calendarMonth ? "Open" : reconSigned && reconChanged ? "Changed after sign-off" : reconSigned && (reconApprovalIssue || unresolvedReasons > 0 || reconLines.some(line => Math.abs(line.difference ?? 0) > (line.isCash ? 0.004 : 0.0000005)) ) ? "Signed - review required" : reconSigned ? "Reconciled" : recon ? "Draft saved" : "Open"} tone={month >= calendarMonth ? "info" : reconSigned && reconChanged ? "danger" : reconSigned && (reconApprovalIssue || unresolvedReasons > 0 || reconLines.some(line => Math.abs(line.difference ?? 0) > (line.isCash ? 0.004 : 0.0000005))) ? "warning" : reconSigned ? "success" : recon ? "warning" : "info"} /></div>}
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">Total cash difference: {peso(reconLines.filter(line => line.isCash).reduce((sum, line) => sum + (line.difference ?? 0), 0))} · {reconLines.filter(line => !line.isCash && Math.abs(line.difference ?? 0) > 0.0000005).length} securities with unit differences · {largeDifferences} large differences · {unresolvedReasons} without a structured reason.</div>
            {(reconReview || reconSigned) && <div className="space-y-3"><h3 className="font-medium">Cash accounts and units held</h3>
              <Grid headers={["Account / Security", "Signed ledger", "Current ledger", "Change", "Statement balance", "Difference (statement − ledger)", "Explanation", "Adjustment reference"]}
                rows={reconLines.map(line => {
                   const format = (amount?: number | null) => amount == null ? "—" : line.isCash ? `${amount < 0 ? "-" : ""}${peso(Math.abs(amount))}` : `${amount.toLocaleString(undefined, { maximumFractionDigits: 6 })} units`;
                  const label = accounts[line.key] ?? line.key.replace("|", " · ");
                    return [label, format(line.signed), format(line.current), format(line.signed == null ? null : line.current - line.signed), format(line.statement), <span key="difference" className={Math.abs(line.difference ?? 0) >= (line.isCash ? 1000 : 0.000001) ? "rounded bg-amber-100 px-2 py-1 font-semibold text-amber-900" : undefined}>{format(line.difference)}</span>, <span key="note" className="block max-w-72 whitespace-normal break-words">{line.note || "—"}</span>, line.adjustment || "—"];
                })} />
            </div>}
            {reconChanged && (recon || reconSigned) && <p role="status" className="text-sm text-destructive">
             {reconSigned ? "Ledger changed after sign-off." : "Ledger changed after draft save. Save a fresh draft before signing."}
           </p>}
               {!reconReview && !reconSigned && <form key={`${month}:${recon?.revision ?? 0}`} onSubmit={submitReconciliation} className="space-y-3">
            {reconEditable && reconciliationRole === "approve" && <Button type="button" variant="outline" onClick={event => {
              if (!window.confirm("Only copy after checking the actual bank and broker statements. Fill blank statement fields from the ledger?")) return;
              const form = event.currentTarget.form;
              reconLines.forEach((line, index) => {
                const input = form?.elements.namedItem(`statement-${index}`);
                 if (input instanceof HTMLInputElement && input.value === "") {
                   input.value = String(line.current);
                   setDraftStatementAmounts(value => ({ ...value, [`${month}:${line.key}`]: String(line.current) }));
                 }
              });
            }}>Copy ledger figures into blank fields</Button>}
           <Grid headers={["Account / Security", "Current ledger", "Signed ledger", "Statement", "Difference (statement − ledger)", "Reason / note", "Statement / adjustment reference"]}
             rows={reconLines.map((line, index) => {
               const format = (amount?: number | null) => amount == null ? "—" :
                 line.isCash ? peso(amount) : amount.toLocaleString(undefined, { maximumFractionDigits: 6 });
               const label = accounts[line.key] ?? line.key.replace("|", " · ");
               return [label, format(line.current), reconSigned ? format(line.signed) : "—",
                 reconEditable ? <Input aria-label={`${label} statement`} name={`statement-${index}`} type="number"
                    step={line.isCash ? "0.01" : "0.000001"} defaultValue={line.statement ?? ""} onChange={event => setDraftStatementAmounts(value => ({ ...value, [`${month}:${line.key}`]: event.target.value }))} /> : format(line.statement),
                 format(line.difference),
                 reconEditable ? <VarianceReason key={`${month}:${index}`} index={index} note={line.note ?? ""} required={Math.abs(line.difference ?? 0) > (line.isCash ? 0.004 : 0.0000005)} /> : line.note || "—",
                 reconEditable ? <Input aria-label={`${label} adjustment reference`} name={`adjustment-${index}`} maxLength={200}
                   required={Boolean(line.material)} defaultValue={line.adjustment ?? ""} placeholder={line.material ? "Required for material difference" : "Optional"} /> : line.adjustment || "—"];
              })} />
              {reconEditable && <label className="grid max-w-xl gap-1 text-sm">Statement attachment (PDF, JPEG or PNG, up to 1 MB)<Input name="statementEvidence" type="file" accept="application/pdf,image/jpeg,image/png" /></label>}
              {reconEditable && <Button type="submit" value="draft" disabled={saving}><Save aria-hidden="true" /> Save draft</Button>}
              </form>}
               {reconReview && !reconSigned && <section aria-label={`Approve reconciliation for ${month}`} className="rounded-md border p-4">
               <div className="space-y-3">
                 {!recon && <>
                   <p className="text-sm text-muted-foreground">Create and save a reconciliation draft before signing off this month.</p>
                    <p className="text-sm">The reconciliator must save a draft before it can be reviewed.</p>
                 </>}
                  {recon && <form onSubmit={submitReconciliation}>
                    <div className="mb-3 space-y-2 text-sm" role="status">
                      {reconciliationRole !== "approve" && <p>Your reconciliation access allows preparation, not approval. An authorized approver must sign the saved draft.</p>}
                      {reconApprovalIssue && <p>{reconApprovalIssue}</p>}
                      {priorMonthUnsigned && <p>All prior months must be signed before this month can be approved.</p>}
                      {actor === recon.prepared_by && <p>A different user must approve this reconciliation.</p>}
                      {unresolvedReasons > 0 && <p>{unresolvedReasons} differences require structured reasons from the preparer.</p>}
                      <p>{largeDifferences} large differences require statement review before approval.</p>
                      <label className="flex items-center gap-2"><input type="checkbox" required checked={statementsReviewed} onChange={event => setStatementsReviewed(event.target.checked)} />I have reviewed the statements</label>
                      {!canPost && <p>The posting service is unavailable. Approval cannot be saved.</p>}
                      {monthClosed && <p>This month is closed. Reopen it through period close before changing its reconciliation.</p>}
                      {reconciliations === null && <p>Reconciliation storage is unavailable. Refresh before continuing.</p>}
                    </div>
                       <Button type="submit" value="sign" disabled={saving || !reconSignEditable || Boolean(reconApprovalIssue) || reconciliationRole !== "approve" || priorMonthUnsigned || actor === recon.prepared_by || !statementsReviewed || unresolvedReasons > 0}
                       title={!reconSignEditable ? "Sign-off requires a completed month." : reconChanged ? "Save a fresh draft after the ledger changed." : reconciliationRole !== "approve" ? "Monthly-reconciliation approval permission is required." : undefined}><Check aria-hidden="true" /> Sign off saved draft</Button>
                 </form>}
               </div>
               </section>}
               {reconReview && !reconSigned && (!recon || reconChanged || !canPost) &&
               <p className="text-sm text-muted-foreground">Sign-off is locked: {!recon ? "save a draft first" : !canPost ? "transactional posting service unavailable" : reconciliationRole !== "approve" ? "approval permission required" : actor === recon.prepared_by ? "a different reviewer is required" : "save a fresh draft after the ledger changed"}.</p>}
            {recon?.signed_at && !monthClosed && reconReview && (
             <form key={`reopen:${month}:${recon.revision}`} onSubmit={submitReconciliation} className="space-y-2">
               <label className="block max-w-md text-sm">Reason for reopening<Input name="reason" required maxLength={500} /></label>
                 <Button type="submit" value="reopen" variant="outline" disabled={saving || !canPost || reconciliationRole !== "approve" || reconciliations === null}>Reopen reconciliation</Button>
             </form>
           )}
        </CardContent></Card>}
         {section === "Period close" && <Card><CardHeader><CardTitle>Period close</CardTitle></CardHeader><CardContent className="space-y-4">
           <MonthNavigation value={month} first={firstMonth} onChange={selectMonth} />
             <Grid headers={["Selected month checklist", "Requirement", "Status"]} rows={closeChecklist.map(row => [row.label,
                row.required ? "Required" : "Review only (does not block close)", <StatusBadge key={row.label} status={row.ok ? "Complete" : row.required ? "Needs attention" : "Check"} tone={row.ok ? "success" : row.required ? "warning" : "info"} />])} />
              <form className="flex flex-wrap items-end gap-2" onSubmit={async event => {
            event.preventDefault();
            if (saving) return;
            const type = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
            if (!type) return;
            const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
            setSaving(true);
            try {
              const result = await submitLedger("period", { month, type, reason });
              mutationToast(result.ok, result.ok ? "Period updated." : result.message); setFeedback(undefined);
              if (result.ok) router.refresh();
            } finally { setSaving(false); }
          }}>
              {monthClosed && month === periodRows.find(([, row]) => row.closedAt)?.[0] ? <>
               <label>Reopen reason<Input name="reason" required maxLength={500} /></label>
                <Button value="reopen" type="submit" disabled={saving || !canPost || reconciliationRole !== "approve"} title={!canPost ? "Transactional posting service is unavailable." : reconciliationRole !== "approve" ? "Period-close approval permission is required." : undefined}><RefreshCcw aria-hidden="true" /> Reopen month</Button>
             </> : <>
                   <Button value="accrue" type="submit" disabled={saving || !canPost || month >= calendarMonth || monthClosed || periodAccrualComplete || !periodInterestDue} title={!canPost ? "Transactional posting service is unavailable." : month >= calendarMonth ? "Month-end accruals are available after the month ends." : periodAccrualComplete ? "Accruals have already been recorded for this month." : !periodInterestDue ? "No loan interest is due for this month." : undefined}><Save aria-hidden="true" /> Post month-end accruals</Button>
                <Button value="close" type="submit" disabled={saving || !canPost || monthClosed || reconciliationRole !== "approve" || closeChecklist.some(row => row.required && !row.ok)}
                   title={!canPost ? "Transactional posting service is unavailable." : reconciliationRole !== "approve" ? "Period-close approval permission is required." : undefined}><LockKeyhole aria-hidden="true" /> Close month</Button>
              </>}
               </form>
               {!monthClosed && <p className="text-sm text-muted-foreground" role="status">
                 {closeChecklist.filter(row => row.required && !row.ok).length
                   ? `Close blocked by: ${closeChecklist.filter(row => row.required && !row.ok).map(row => row.label.toLowerCase()).join("; ")}.`
                   : "All required close checks are complete."}
               </p>}
            {!canPost && <p className="text-sm text-muted-foreground">Period actions are locked: {reconciliationRole === "none" || reconciliationRole === "view" ? "period-close permission is required" : "the transactional posting service is unavailable"}.</p>}
            <Grid headers={["Month", "Accrual status", "Closed on", "Closed by"]}
              rows={periodRows.map(([key, row]) => [key, row.accruedAt ? <StatusBadge status="Recorded" tone="success" /> : <StatusBadge status="Pending" tone="warning" />, row.closedAt ? friendlyDate(row.closedAt) : <StatusBadge status="Open" tone="info" />, row.closedBy ? actorLabel(row.closedBy, actor, actorName, row.closedByName, actorNames) : "—"])} />
            <h3 className="font-medium">Close and reopen history</h3>
             <Grid headers={["Month", "Action", "When", "User", "Reason"]} rows={(asOfRegisters.periodEvents ?? []).map(item =>
                [item.month, <StatusBadge key={`${item.month}:${item.occurredAt}`} status={friendlyActions[item.action] ?? "Period updated"} tone={item.action === "close" ? "success" : item.action === "reopen" ? "warning" : "info"} />, friendlyDate(item.occurredAt), actorLabel(item.actor, actor, actorName, item.actorName, actorNames), item.reason ?? "—"])} />
        </CardContent></Card>}
        {isAnnualReview && <Card><CardHeader><CardTitle>Annual review evidence · {reportYear.from} to {reportYear.to}</CardTitle></CardHeader><CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1">Financial year
              <select className="h-9 rounded-md border bg-background px-2" value={reviewStart} onChange={event => setReviewStart(event.target.value)}>
                {reviewYears.map(start => { const range = fiscalDates(start, policy.fyStart); return <option key={start} value={start}>{start.slice(0, 4)} ({range.from} to {range.to})</option>; })}
              </select>
            </label>
            <Button variant="outline" disabled={!reportEntries.length} onClick={() => downloadJournal(reportEntries)}><Download /> Export annual activity</Button>
          </div>
           {annualReviews === null && <p className="text-sm text-muted-foreground">Review storage is unavailable. Evidence is read-only.</p>}
                <AnnualReviewForm key={`${workspace}:${reviewStart}`} fiscalStart={reviewStart} actor={actor} actorName={actorName} actorNames={actorNames}
                mode={workspace === "annual-review-approver" ? "approve" : "prepare"}
                 record={annualReviews?.find(row => row.fiscal_start === reviewStart)} canPrepare={canPost && annualReviews !== null && workspace === "annual-review-preparer"}
                 canApprove={canPost && annualReviews !== null && workspace === "annual-review-approver" && reconciliationRole === "approve"}
                 generatedEvidence={annualEvidence?.[reviewStart]}
                 history={annualHistory?.filter(row => row.fiscal_start === reviewStart)} />
        </CardContent></Card>}
          {section === "Policy & targets" && <Policy key={JSON.stringify([registers.policy, registers.corp, registers.classes, registers.accountMappings])} registers={registers} entries={entries} canEdit={canPost && approved}
           dataTools={<DataTools maintenanceEnabled={registers.dataToolsEnabled} canExport={registers.canExportFullLedger} unmappedAccounts={registers.unmappedAccounts ?? [...new Set(entries.flatMap(entry => entry.lines.filter(line => line.dr || line.cr).map(line => line.acct)))].filter(code => !(registers.accountMappings as { account: string; coaCode?: string }[] | undefined)?.some(mapping => mapping.account === code && mapping.coaCode)).length} />} />}
      </section>
  </main>;
}
