"use client";

import React, { useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CashIssuanceSalesmanGroup, ExpenseApproverOption, UnfinishedWeekSummary } from "../types";
import { CalendarClock, Check, UserCheck, WalletCards } from "lucide-react";

const CASH_STAGES = ["Draft", "Submitted", "Approved", "Released", "Posted"];
const cashStageIndex = (status: string) => {
  const normalized = status.toLowerCase();
  if (normalized === "partially released") return 3;
  if (normalized === "returned for revision") return 1;
  return Math.max(0, CASH_STAGES.findIndex((stage) => stage.toLowerCase() === normalized));
};
const cashStageDate = (item: CashIssuanceSalesmanGroup["items"][number]) => item.status === "Posted" ? item.datePosted || item.dateReleased || item.dateApproved || item.dateSubmitted || item.dateCreated : item.status === "Released" ? item.dateReleased || item.dateApproved || item.dateSubmitted || item.dateCreated : item.status === "Approved" ? item.dateApproved || item.dateSubmitted || item.dateCreated : item.status === "Submitted" ? item.dateSubmitted || item.dateCreated : item.dateCreated;
const daysSince = (value?: string) => value ? Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 86_400_000)) : 0;
const cashAgingLabel = (status: string, days: number) => {
  if (status === "Draft") return `Draft - ${days} days old`;
  if (status === "Submitted") return `Submitted - ${days} days awaiting approval`;
  if (status === "Approved") return `Approved - ${days} days awaiting release`;
  if (status === "Partially Released") return `Partially Released - ${days} days awaiting completion`;
  if (status === "Released") return `Released - ${days} days awaiting posting`;
  if (status === "Posted") return `Posted - ${days} days ago`;
  if (status === "Returned for Revision") return `Returned for Revision - ${days} days awaiting correction`;
  return `${status} - ${days} days in current stage`;
};
const elapsedHours = (from?: string | null, to = new Date().toISOString()) => from ? Math.max(0, (Date.parse(to) - Date.parse(from)) / 3_600_000) : undefined;
const formatDuration = (hours?: number) => hours === undefined ? "Not recorded" : hours < 1 ? `${Math.max(1, Math.round(hours * 60))} minutes` : hours < 24 ? `${Math.round(hours * 10) / 10} hours` : `${Math.floor(hours / 24)} days${Math.round(hours % 24) ? ` ${Math.round(hours % 24)} hours` : ""}`;
type LifecycleStage = { label: string; approverName: string; date?: string | null; durationDays?: number };
const lifecycleTiers = (approvers: Array<{ approver_hierarchy: number; approver_id?: unknown }>, linkedNames?: Map<number, string>, timeline?: Map<number, { entered_at: string; completed_at?: string | null; days_pending: number }>): LifecycleStage[] => [1, 2, 3].map((tier) => {
  const configured = approvers.find((approver) => approver.approver_hierarchy === tier)?.approver_id;
  const configuredName = typeof configured === "object" && configured ? `${(configured as { user_fname?: string }).user_fname || ""} ${(configured as { user_lname?: string }).user_lname || ""}`.trim() : null;
  const timing = timeline?.get(tier);
  return { label: `Tier ${tier} Approval`, approverName: linkedNames?.get(tier) || configuredName || "Not assigned", date: timing?.completed_at || timing?.entered_at, durationDays: timing ? elapsedHours(timing.entered_at, timing.completed_at || undefined) : undefined };
});
const formatStageDate = (value?: string | null) => value ? new Date(value).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "Not recorded";
const LifecycleStepper = ({ stages, currentIndex }: { stages: LifecycleStage[]; currentIndex: number }) => <div className="mt-3 flex items-center gap-1">{stages.map((stage, index) => <React.Fragment key={`${stage.label}-${index}`}><Tooltip><TooltipTrigger asChild><span className={`flex h-5 w-5 items-center justify-center rounded-full border text-[9px] font-bold ${index < currentIndex ? "border-emerald-500 bg-emerald-500 text-white" : index === currentIndex ? "border-primary bg-primary text-primary-foreground ring-2 ring-primary/20" : "border-border bg-muted text-muted-foreground"}`}>{index < currentIndex ? <Check className="h-3 w-3" /> : index + 1}</span></TooltipTrigger><TooltipContent><p>{stage.label}</p><p>{index === currentIndex ? `Current approver: ${stage.approverName}` : index < currentIndex ? `Completed - ${stage.approverName}` : `Not reached - ${stage.approverName}`}</p><p>Date: {formatStageDate(stage.date)}</p><p>Duration: {formatDuration(stage.durationDays)}</p></TooltipContent></Tooltip>{index < stages.length - 1 && <span className={`h-px flex-1 ${index < currentIndex ? "bg-emerald-500" : "bg-border"}`} />}</React.Fragment>)}</div>;
const cashProgress = (item: CashIssuanceSalesmanGroup["items"][number]) => {
  const timeline = new Map((item.linkedExpense?.approvalTimeline || []).map((level) => [level.level, { entered_at: level.entered_at, completed_at: level.completed_at, days_pending: level.days_pending }]));
  const linkedNames = new Map((item.linkedExpense?.approvalTimeline || []).map((level) => [level.level, level.approver_name || "Not recorded"]));
  const approvalStages = item.linkedExpense ? lifecycleTiers([], linkedNames, timeline) : [];
  const lastApprovalDate = [...(item.linkedExpense?.approvalTimeline || [])].reverse().find((level) => level.completed_at)?.completed_at;
  const handoff = [{ label: "Finance / Disbursement", approverName: approvalStages[approvalStages.length - 1]?.approverName || "Not assigned", date: item.dateSubmitted, durationDays: lastApprovalDate && item.dateSubmitted ? elapsedHours(lastApprovalDate, item.dateSubmitted) : undefined }];
  const cashDates = [item.dateCreated, item.dateSubmitted, item.dateApproved, item.dateReleased, item.datePosted];
  const cashStages = CASH_STAGES.map((label, index) => { const previous = [...cashDates.slice(0, index)].reverse().find(Boolean); return { label, approverName: item.status === "Submitted" ? "Not assigned" : item.approverName || "Not recorded", date: cashDates[index], durationDays: cashDates[index] ? (previous ? elapsedHours(previous, cashDates[index]) : elapsedHours(cashDates[index])) : undefined }; });
  const stages = [...approvalStages, ...handoff, ...cashStages];
  // Cash records begin after the three standard expense approval tiers and Finance handoff.
  const completedExpenseStages = approvalStages.length ? 3 : 0;
  return { stages, currentIndex: completedExpenseStages + handoff.length + cashStageIndex(item.status) };
};
const expenseProgress = (item: UnfinishedWeekSummary["items"][number], approvers: ExpenseApproverOption[]) => {
  const level = Number(item.current_approval_level || 1);
  const divisionId = Number(item.division_id || 0);
  const tierApprovers = approvers.filter((approver) => {
    const id = typeof approver.division_id === "object" && approver.division_id ? approver.division_id.division_id : approver.division_id;
    return Number(id) === divisionId;
  }).sort((a, b) => a.approver_hierarchy - b.approver_hierarchy);
  const assigned = tierApprovers.find((approver) => approver.approver_hierarchy === level)?.approver_id;
  const assignedName = typeof assigned === "object" && assigned ? `${assigned.user_fname || ""} ${assigned.user_lname || ""}`.trim() : null;
  const timeline = new Map((item.approval_timeline || []).map((entry) => [entry.level, { entered_at: entry.entered_at, completed_at: entry.completed_at, days_pending: entry.days_pending }]));
  return { level, tierApprovers, approverName: item.current_approver_name || assignedName || `Tier ${level} approver`, timeline };
};

const SectionMenu = ({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) => {
  const display = value === "latest" ? "Latest voucher" : value === "oldest" ? "Oldest week" : value === "amount" ? "Highest amount" : value;
  return <Popover><PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="h-8 min-w-[130px] justify-between bg-background text-xs font-normal">{value === "All" ? label : display}<span aria-hidden="true" className="ml-2 h-1.5 w-1.5 rotate-45 border-b border-r border-current text-muted-foreground" /></Button></PopoverTrigger><PopoverContent align="start" className="z-[100] w-52 border border-border bg-popover p-2 text-popover-foreground shadow-md"><div className="space-y-1">{options.map((option) => <button type="button" key={option} onClick={() => onChange(option)} className={`flex w-full rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-muted ${option === value ? "bg-primary/10 text-primary" : ""}`}>{option}</button>)}</div></PopoverContent></Popover>;
};

interface SummaryEncoderCardsGridProps {
  unfinishedWeeks: UnfinishedWeekSummary[];
  cashIssuanceGroups: CashIssuanceSalesmanGroup[];
  approvers: ExpenseApproverOption[];
  onSelectEncoder: (userId: number, weekLabel?: string) => void;
  onViewDetails?: (item: UnfinishedWeekSummary["items"][number]) => void;
  cashPage: number;
  cashTotalPages: number;
  cashSearch: string;
  cashStatus: string;
  onCashSearchChange: (value: string) => void;
  onCashStatusChange: (value: string) => void;
  onCashPageChange: (page: number) => void;
  unfinishedSearch: string;
  unfinishedStatus: string;
  unfinishedSort: string;
  onUnfinishedSearchChange: (value: string) => void;
  onUnfinishedStatusChange: (value: string) => void;
  onUnfinishedSortChange: (value: string) => void;
  cashSort: string;
  cashEncoder: string;
  onCashSortChange: (value: string) => void;
  onCashEncoderChange: (value: string) => void;
  globalFilters?: React.ReactNode;
}

export const SummaryEncoderCardsGrid: React.FC<SummaryEncoderCardsGridProps> = (props) => {
  const { unfinishedWeeks, cashIssuanceGroups, approvers, onViewDetails, cashPage, cashTotalPages, cashSearch, cashStatus, onCashSearchChange, onCashStatusChange, onCashPageChange, unfinishedSearch, unfinishedStatus, unfinishedSort, onUnfinishedSearchChange, onUnfinishedStatusChange, onUnfinishedSortChange, cashSort, cashEncoder, onCashSortChange, onCashEncoderChange, globalFilters } = props;
  const [expandedSalesmen, setExpandedSalesmen] = useState<Set<string>>(new Set());
  const cashSectionRef = useRef<HTMLDivElement>(null);
  const formatCurrency = (value: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value || 0);
  const visibleWeeks = useMemo(() => unfinishedWeeks.filter((week) => {
    const matchesSearch = !unfinishedSearch.trim() || `${week.weekLabel} ${week.encoderName}`.toLowerCase().includes(unfinishedSearch.trim().toLowerCase()); const matchesEncoder = cashEncoder === "All" || String(week.encoderId) === cashEncoder;
    const matchesStatus = unfinishedStatus === "All" || (unfinishedStatus === "Pending" ? week.pendingCount > 0 : week.concernCount > 0);
    return matchesSearch && matchesStatus && matchesEncoder;
  }).sort((a, b) => unfinishedSort === "amount" ? b.totalAmount - a.totalAmount : unfinishedSort === "oldest" ? a.weekLabel.localeCompare(b.weekLabel, undefined, { numeric: true }) : b.weekLabel.localeCompare(a.weekLabel, undefined, { numeric: true })), [unfinishedWeeks, unfinishedSearch, unfinishedStatus, unfinishedSort, cashEncoder]);
  const visibleCash = useMemo(() => cashIssuanceGroups.filter((group) => cashEncoder === "All" || String(group.encoderId) === cashEncoder).map((group) => ({ ...group, items: [...group.items].sort((a, b) => cashSort === "amount" ? b.totalAmount - a.totalAmount : cashSort === "status" ? a.status.localeCompare(b.status) : Date.parse(b.dateCreated || "") - Date.parse(a.dateCreated || "")) })), [cashIssuanceGroups, cashEncoder, cashSort]);
  const salesmanIds = [...new Set([...visibleWeeks.map((week) => week.encoderId), ...visibleCash.map((group) => group.encoderId)])];
  const weekBySalesman = new Map<number, UnfinishedWeekSummary[]>();
  visibleWeeks.forEach((week) => weekBySalesman.set(week.encoderId, [...(weekBySalesman.get(week.encoderId) || []), week]));
  const cashBySalesman = new Map(visibleCash.map((group) => [group.encoderId, group]));
  const toggle = (key: string) => setExpandedSalesmen((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });

  return <TooltipProvider><div className="space-y-4">
    <section className="space-y-4">
      <div className="overflow-x-auto rounded-xl border border-border bg-card p-3 shadow-xs"><div className="flex min-w-max items-center gap-2"><CalendarClock className="h-4 w-4 shrink-0 text-amber-600" /><h3 className="mr-auto shrink-0 text-sm font-bold text-foreground">Salesman Progress</h3><Badge variant="secondary" className="shrink-0 text-[10px]">{salesmanIds.length} cards</Badge><input value={unfinishedSearch} onChange={(event) => { const value = event.target.value; onUnfinishedSearchChange(value); onCashSearchChange(value); }} placeholder="Search salesman, week or voucher" className="h-8 w-56 shrink-0 rounded-md border border-border bg-background px-2.5 text-xs" /><SectionMenu label="All unfinished" value={unfinishedStatus} options={["All", "Pending", "Concern"]} onChange={onUnfinishedStatusChange} /><SectionMenu label="All cash statuses" value={cashStatus} options={["All", "Draft", "Submitted", "Approved", "Released", "Partially Released", "Posted", "Returned for Revision"]} onChange={onCashStatusChange} /><SectionMenu label="Latest week" value={unfinishedSort} options={["latest", "oldest", "amount"].map((value) => value === "latest" ? "Latest week" : value === "oldest" ? "Oldest week" : "Highest amount")} onChange={(value) => { const next = value === "Latest week" ? "latest" : value === "Oldest week" ? "oldest" : "amount"; onUnfinishedSortChange(next); onCashSortChange(next === "oldest" ? "latest" : next); }} /><SectionMenu label="All Encoders" value={cashEncoder} options={["All", ...cashIssuanceGroups.map((group) => group.encoderName)]} onChange={(value) => onCashEncoderChange(value === "All" ? "All" : String(cashIssuanceGroups.find((group) => group.encoderName === value)?.encoderId || "All"))} />{globalFilters}</div></div><div className="grid grid-cols-1 xl:grid-cols-2 gap-4">{salesmanIds.map((encoderId) => { const weeks = weekBySalesman.get(encoderId) || []; const cash = cashBySalesman.get(encoderId); const name = weeks[0]?.encoderName || cash?.encoderName || `Salesman #${encoderId}`; const expanded = expandedSalesmen.has(`salesman-${encoderId}`) || Boolean(unfinishedSearch.trim()) || Boolean(cashSearch.trim()); const displayWeeks = expanded ? weeks : weeks.slice(0, 1); const displayCash = expanded ? cash?.items || [] : (cash?.items || []).slice(0, 3); const initials = name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase(); return <article key={encoderId} className="rounded-xl border border-amber-500/40 bg-card p-4 shadow-xs"><div className="flex items-center gap-3 border-b border-border/70 pb-3"><span className="flex h-9 w-9 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-xs font-bold text-primary">{initials}</span><div><h4 className="text-sm font-bold text-foreground">{name}</h4><p className="text-[11px] text-muted-foreground">{weeks.length} unfinished week{weeks.length === 1 ? "" : "s"} - {(cash?.items || []).length} cash voucher{(cash?.items || []).length === 1 ? "" : "s"}</p></div><WalletCards className="ml-auto h-4 w-4 text-primary" /></div>
        {displayWeeks.length > 0 && <div className="divide-y divide-border/70"><p className="py-3 text-xs font-bold uppercase tracking-wide text-amber-700">Unfinished Expense Weeks</p>{displayWeeks.map((week) => <div key={week.key} className="py-3"><div className="flex items-center justify-between"><span className="font-bold text-sm">{week.weekLabel}</span><span className="text-xs text-muted-foreground">{week.itemCount} unfinished - {formatCurrency(week.totalAmount)}</span></div><div className="mt-3 space-y-3">{week.items.map((item) => { const progress = expenseProgress(item, approvers); return <div key={item.id} className="rounded-lg border border-border/70 bg-muted/20 p-3"><div className="flex items-center justify-between gap-3"><span className="font-mono font-semibold text-primary">{item.doc_no || `Expense #${item.id}`}</span><button type="button" onClick={() => onViewDetails?.(item)} className="font-semibold text-primary hover:underline">View Details</button></div><LifecycleStepper stages={[...lifecycleTiers(progress.tierApprovers, undefined, progress.timeline), { label: "Finance / Disbursement", approverName: "Not reached" }, ...CASH_STAGES.map((stage) => ({ label: stage, approverName: "Not reached" }))]} currentIndex={Math.max(0, Math.min(progress.level - 1, 2))} /><div className="mt-2 flex items-center justify-between rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-xs"><span className="flex items-center gap-1 font-semibold"><UserCheck className="h-3.5 w-3.5 text-primary" />{progress.approverName}</span><span className="text-muted-foreground">Tier {progress.level} - {item.approval_days_pending || 0} days pending</span></div></div>; })}</div></div>)}</div>}
         {displayCash.length > 0 && <div className="divide-y divide-border/70"><p className="py-3 text-xs font-bold uppercase tracking-wide text-primary">Cash Disbursement</p>{displayCash.map((item) => { const progress = cashProgress(item); const stage = progress.currentIndex; const started = cashStageDate(item); const approverName = item.status === "Submitted" ? "Not assigned" : item.approverName || "Not recorded"; return <div key={item.id} className="py-3"><div className="flex items-center justify-between gap-3"><span className="font-bold text-primary">{item.docNo || `Voucher #${item.id}`}{item.linkedExpense?.docNo ? <span className="ml-2 font-normal text-muted-foreground">({item.linkedExpense.docNo})</span> : null}</span><Badge variant="outline" className="text-[10px]">{item.status}</Badge></div><div className="mt-2 flex items-center gap-1">{progress.stages.map((stageName, index) => <React.Fragment key={`${stageName.label}-${index}`}><Tooltip><TooltipTrigger asChild><span className={`flex h-5 w-5 items-center justify-center rounded-full border text-[9px] font-bold ${index < stage ? "border-emerald-500 bg-emerald-500 text-white" : index === stage ? "border-primary bg-primary text-primary-foreground" : "border-border bg-muted text-muted-foreground"}`}>{index < stage ? <Check className="h-3 w-3" /> : index + 1}</span></TooltipTrigger><TooltipContent><p>{stageName.label}</p><p>Approver: {stageName.approverName}</p><p>Date: {formatStageDate(stageName.date)}</p><p>Duration: {formatDuration(stageName.durationDays)}</p></TooltipContent></Tooltip>{index < progress.stages.length - 1 && <span className={`h-px flex-1 ${index < stage ? "bg-emerald-500" : "bg-border"}`} />}</React.Fragment>)}</div><div className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-border/70 bg-muted/50 p-2.5 text-xs"><span>Approver: <b>{approverName}</b><br />{item.status} - {daysSince(started)} days</span><span className="text-right font-mono font-bold">{formatCurrency(item.totalAmount)}<br /><small className="font-sans font-normal">{item.paymentState || "UNPAID"}</small></span></div></div>; })}</div>}
        {(weeks.length > 1 || (cash?.items || []).length > 3) && <button type="button" onClick={() => toggle(`salesman-${encoderId}`)} className="mt-3 w-full border-t border-border/70 pt-3 text-xs font-medium text-primary">{expanded ? "Collapse details" : "Show more"}</button>}
      </article>; })}</div>
    </section>
    <div ref={cashSectionRef} className="flex items-center justify-center gap-3"><button type="button" disabled={cashPage <= 0} onClick={() => { onCashPageChange(cashPage - 1); requestAnimationFrame(() => cashSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })); }} className="h-8 rounded-md border border-border px-3 text-xs disabled:opacity-50">Previous</button><span className="text-xs font-semibold text-muted-foreground">Page {cashPage + 1} of {cashTotalPages}</span><button type="button" disabled={cashPage + 1 >= cashTotalPages} onClick={() => { onCashPageChange(cashPage + 1); requestAnimationFrame(() => cashSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })); }} className="h-8 rounded-md border border-border px-3 text-xs disabled:opacity-50">Next</button></div>
  </div></TooltipProvider>;
};
