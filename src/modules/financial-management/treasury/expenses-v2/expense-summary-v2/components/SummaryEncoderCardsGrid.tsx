"use client";

import React, { useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CashIssuanceSalesmanGroup, ExpenseApproverOption, UnfinishedWeekSummary } from "../types";
import { ArrowRight, Receipt, Clock3, UserCheck, CalendarClock, AlertTriangle, WalletCards, Check } from "lucide-react";

const CASH_STAGES = ["Draft", "Submitted", "Approved", "Released", "Posted"];
const cashStageIndex = (status: string) => {
  const normalized = status.toLowerCase();
  if (normalized === "partially released") return 3;
  if (normalized === "returned for revision") return 1;
  return Math.max(0, CASH_STAGES.findIndex((stage) => stage.toLowerCase() === normalized));
};
const cashStageDate = (item: CashIssuanceSalesmanGroup["items"][number]) => item.status === "Posted" ? item.datePosted || item.dateReleased || item.dateApproved || item.dateSubmitted || item.dateCreated : item.status === "Released" ? item.dateReleased || item.dateApproved || item.dateSubmitted || item.dateCreated : item.status === "Approved" ? item.dateApproved || item.dateSubmitted || item.dateCreated : item.status === "Submitted" ? item.dateSubmitted || item.dateCreated : item.dateCreated;
const daysSince = (value?: string) => value ? Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 86_400_000)) : 0;
const SectionMenu = ({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) => { const display = value === "latest" ? "Latest voucher" : value === "oldest" ? "Oldest week" : value === "amount" ? "Highest amount" : value; return <Popover><PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="h-8 text-xs min-w-[130px] justify-between bg-background font-normal">{value === "All" ? label : display}<span className="ml-2 text-muted-foreground">⌄</span></Button></PopoverTrigger><PopoverContent align="start" className="w-52 p-2 z-[100] bg-popover text-popover-foreground border border-border shadow-md"><div className="space-y-1">{options.map((option) => <button type="button" key={option} onClick={() => onChange(option)} className={`flex w-full items-center rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-muted ${option === value || option.toLowerCase().replaceAll(" ", "") === display.toLowerCase().replaceAll(" ", "") ? "bg-primary/10 text-primary" : ""}`}>{option}</button>)}</div></PopoverContent></Popover>; };


interface SummaryEncoderCardsGridProps {
  unfinishedWeeks: UnfinishedWeekSummary[];
  cashIssuanceGroups: CashIssuanceSalesmanGroup[];
  approvers: ExpenseApproverOption[];
  onSelectEncoder: (userId: number, weekLabel?: string) => void;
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

export const SummaryEncoderCardsGrid: React.FC<SummaryEncoderCardsGridProps> = ({
  unfinishedWeeks,
  cashIssuanceGroups,
  approvers,
  onSelectEncoder,
  cashPage,
  cashTotalPages,
  cashSearch,
  cashStatus,
  onCashSearchChange,
  onCashStatusChange,
  onCashPageChange,
  unfinishedSearch,
  unfinishedStatus,
  unfinishedSort,
  onUnfinishedSearchChange,
  onUnfinishedStatusChange,
  onUnfinishedSortChange,
  cashSort,
  cashEncoder,
  onCashSortChange,
  onCashEncoderChange,
  globalFilters,
}) => {
  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: "PHP",
    }).format(val || 0);
  };

  const unfinishedBySalesman = unfinishedWeeks.reduce<Map<number, UnfinishedWeekSummary[]>>((groups, week) => {
    const current = groups.get(week.encoderId) || [];
    current.push(week);
    groups.set(week.encoderId, current);
    return groups;
  }, new Map());
  const [expandedSalesmen, setExpandedSalesmen] = useState<Set<string>>(new Set());
  const cashSectionRef = useRef<HTMLElement>(null);
  const visibleUnfinishedWeeks = useMemo(() => unfinishedWeeks.filter((week) => {
    const matchesSearch = !unfinishedSearch.trim() || `${week.weekLabel} ${week.encoderName}`.toLowerCase().includes(unfinishedSearch.trim().toLowerCase());
    const matchesStatus = unfinishedStatus === "All" || (unfinishedStatus === "Pending" ? week.pendingCount > 0 : week.concernCount > 0);
    return matchesSearch && matchesStatus;
  }).sort((a, b) => unfinishedSort === "amount" ? b.totalAmount - a.totalAmount : unfinishedSort === "oldest" ? a.weekLabel.localeCompare(b.weekLabel, undefined, { numeric: true }) : b.weekLabel.localeCompare(a.weekLabel, undefined, { numeric: true })), [unfinishedWeeks, unfinishedSearch, unfinishedStatus, unfinishedSort]);
  const visibleCashGroups = useMemo(() => cashIssuanceGroups.filter((group) => cashEncoder === "All" || String(group.encoderId) === cashEncoder).map((group) => ({ ...group, items: [...group.items].sort((a, b) => cashSort === "amount" ? b.totalAmount - a.totalAmount : cashSort === "status" ? a.status.localeCompare(b.status) : Date.parse(b.dateCreated || "") - Date.parse(a.dateCreated || "")) })), [cashIssuanceGroups, cashSort, cashEncoder]);
  const toggleExpanded = (key: string) => setExpandedSalesmen((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  return (
    <TooltipProvider><div className="space-y-4">
      {unfinishedWeeks.length > 0 && <section className="space-y-5"><div className="rounded-xl border border-border bg-card p-3 shadow-xs"><div className="flex flex-nowrap items-center gap-2 overflow-x-auto"><CalendarClock className="h-4 w-4 shrink-0 text-amber-600" /><h3 className="mr-auto shrink-0 text-sm font-bold text-foreground">Unfinished Weeks</h3><Badge variant="secondary" className="shrink-0 text-[10px]">{visibleUnfinishedWeeks.length} cards</Badge><input value={unfinishedSearch} onChange={(event) => onUnfinishedSearchChange(event.target.value)} placeholder="Search salesman or week" className="h-8 w-48 shrink-0 rounded-md border border-border bg-background px-2.5 text-xs" /><SectionMenu label="All unfinished" value={unfinishedStatus} options={["All", "Pending", "Concern"]} onChange={onUnfinishedStatusChange} /><SectionMenu label="Latest week" value={unfinishedSort} options={["latest", "oldest", "amount"].map((value) => value === "latest" ? "Latest week" : value === "oldest" ? "Oldest week" : "Highest amount")} onChange={(value) => onUnfinishedSortChange(value === "Latest week" ? "latest" : value === "Oldest week" ? "oldest" : "amount")} />{globalFilters}</div></div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {[...unfinishedBySalesman.keys()].map((encoderId) => {
          const weeks = visibleUnfinishedWeeks.filter((week) => week.encoderId === encoderId);
          if (!weeks.length) return null;
          const salesman = weeks[0];
          const initials = salesman.encoderName.split(" ").map((name) => name[0]).join("").slice(0, 2).toUpperCase();
          const expanded = expandedSalesmen.has(`expense-${encoderId}`) || Boolean(unfinishedSearch.trim());
          const displayedWeeks = expanded ? weeks : weeks.slice(0, 1);
          return <article key={encoderId} className="rounded-xl border border-amber-500/40 bg-card p-4 shadow-xs">
            <div className="flex items-center gap-3 border-b border-border/70 pb-3"><span className="flex h-9 w-9 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-xs font-bold text-primary">{initials}</span><div><h4 className="text-sm font-bold text-foreground">{salesman.encoderName}</h4><p className="text-[11px] text-muted-foreground">{weeks.length} unfinished week{weeks.length === 1 ? "" : "s"}</p></div><AlertTriangle className="ml-auto h-4 w-4 text-amber-600" /></div>
            <div className="divide-y divide-border/70">
           {displayedWeeks.map((week) => {
            const pendingItems = week.items.filter((item) => item.status === "Pending Approval");
            const approvalItem = [...(pendingItems.length ? pendingItems : week.items)].sort((a, b) => Date.parse(b.created_at || "") - Date.parse(a.created_at || ""))[0];
            const divisionId = Number(approvalItem?.division_id || week.divisionId || 0);
            const level = Number(approvalItem?.current_approval_level || 1);
            const configuredApprover = approvers.find((approver) => {
              const approverDivisionId = typeof approver.division_id === "object" && approver.division_id ? approver.division_id.division_id : approver.division_id;
              return Number(approverDivisionId) === divisionId && Number(approver.approver_hierarchy) === level;
            })?.approver_id;
            const configuredName = typeof configuredApprover === "object" && configuredApprover
              ? `${configuredApprover.user_fname || ""} ${configuredApprover.user_lname || ""}`.trim()
              : null;
            const approverName = approvalItem?.current_approver_name || configuredName || `Tier ${level} approver`;
            const tierApprovers = approvers.filter((approver) => {
              const approverDivisionId = typeof approver.division_id === "object" && approver.division_id ? approver.division_id.division_id : approver.division_id;
              return Number(approverDivisionId) === divisionId;
            }).sort((a, b) => a.approver_hierarchy - b.approver_hierarchy);
            const maxTier = Math.max(2, tierApprovers.reduce((max, approver) => Math.max(max, approver.approver_hierarchy), 0));
            return <div key={week.key} className="py-4 first:pt-3 last:pb-1">
              <div className="flex items-center justify-between gap-3"><p className="font-bold text-sm text-foreground">{week.weekLabel}</p><span className="text-[11px] font-medium text-muted-foreground">{week.itemCount} unfinished</span></div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs"><div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5"><span className="text-[10px] text-muted-foreground block font-medium">Current approver</span><span className="font-semibold text-foreground flex items-center gap-1 mt-0.5 truncate" title={approverName}><UserCheck className="w-3.5 h-3.5 text-primary shrink-0" />{approverName}</span><div className="mt-2 flex items-center gap-1">{Array.from({ length: maxTier }, (_, index) => { const tier = index + 1; const tierApprover = tierApprovers.find((approver) => approver.approver_hierarchy === tier); const tierName = typeof tierApprover?.approver_id === "object" && tierApprover.approver_id ? `${tierApprover.approver_id.user_fname} ${tierApprover.approver_id.user_lname}` : "Not assigned"; return <React.Fragment key={tier}><Tooltip><TooltipTrigger asChild><span className={`flex h-5 w-5 items-center justify-center rounded-full border text-[9px] font-bold ${tier < level ? "border-emerald-500 bg-emerald-500 text-white" : tier === level ? "border-primary bg-primary text-primary-foreground ring-2 ring-primary/20" : "border-border bg-muted text-muted-foreground"}`}>{tier < level ? <Check className="h-3 w-3" /> : tier}</span></TooltipTrigger><TooltipContent><p>Tier {tier} of {maxTier} Approval</p><p>Approver: {tierName}</p></TooltipContent></Tooltip>{tier < maxTier && <span className={`h-px flex-1 ${tier < level ? "bg-emerald-500" : "bg-border"}`} />}</React.Fragment>; })}</div><span className="text-[10px] text-muted-foreground block mt-1">Hover a tier to see its approver · {week.weekLabel}</span></div><div className="rounded-lg border border-border/70 bg-muted/50 p-2.5 text-right"><span className="text-[10px] text-muted-foreground block font-medium">Approval aging</span><span className="font-mono font-bold text-foreground flex items-center justify-end gap-1 mt-0.5"><Clock3 className="w-3.5 h-3.5 text-primary" />{approvalItem?.approval_days_pending ?? 0} days</span>{approvalItem?.approval_started_at && <span className="text-[10px] text-muted-foreground block mt-1">Since {new Date(approvalItem.approval_started_at).toLocaleDateString("en-PH")}</span>}</div></div>
              <div className="mt-3 rounded-lg border border-border/70 bg-muted/50 p-2.5 text-xs"><div className="grid grid-cols-2 gap-2"><div><span className="text-[10px] text-muted-foreground block font-medium">Expense Receipts</span><span className="font-mono font-bold text-foreground flex items-center gap-1 mt-0.5"><Receipt className="w-3.5 h-3.5 text-primary" />{week.itemCount} items</span></div><div className="text-right"><span className="text-[10px] text-muted-foreground block font-medium">Total Amount</span><span className="font-mono font-bold text-amber-700 dark:text-amber-400 mt-0.5 block">{formatCurrency(week.totalAmount)}</span></div></div></div>
              <div className="mt-3 text-xs"><span className="text-[11px] font-medium text-muted-foreground">{week.pendingCount} pending · {week.concernCount} concern</span></div>
            </div>;
           })}
            </div>
            <div className="mt-3 border-t border-border/70 pt-3 space-y-2">{weeks.length > 1 && <button type="button" onClick={() => toggleExpanded(`expense-${encoderId}`)} className="w-full text-xs font-medium text-primary">{expanded ? "Collapse weeks" : `Show ${weeks.length - 1} more week${weeks.length === 2 ? "" : "s"}`}</button>}<button type="button" onClick={() => onSelectEncoder(salesman.encoderId, weeks[0]?.weekLabel)} className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-md bg-primary px-2.5 text-xs font-semibold text-primary-foreground">View Details <ArrowRight className="w-3.5 h-3.5" /></button></div>
          </article>;
        })}
        </div>
      </section>}
      {cashIssuanceGroups.length > 0 && <section ref={cashSectionRef} className="scroll-mt-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 shadow-xs"><WalletCards className="h-4 w-4 text-primary" /><h3 className="mr-auto text-sm font-bold text-foreground">Cash Disbursement</h3><Badge variant="secondary" className="text-[10px]">Page {cashPage + 1} of {cashTotalPages}</Badge><input value={cashSearch} onChange={(event) => onCashSearchChange(event.target.value)} placeholder="Search voucher number" className="h-8 w-48 rounded-md border border-border bg-background px-2.5 text-xs" /><SectionMenu label="All statuses" value={cashStatus} options={["All", "Draft", "Submitted", "Approved", "Released", "Partially Released", "Posted", "Returned for Revision"]} onChange={onCashStatusChange} /><SectionMenu label="All Encoders" value={cashEncoder} options={["All", ...cashIssuanceGroups.map((group) => group.encoderName)]} onChange={(value) => onCashEncoderChange(value === "All" ? "All" : String(cashIssuanceGroups.find((group) => group.encoderName === value)?.encoderId || "All"))} /><SectionMenu label="Latest voucher" value={cashSort} options={["latest", "amount", "status"].map((value) => value === "latest" ? "Latest voucher" : value === "amount" ? "Highest amount" : "Status")} onChange={(value) => onCashSortChange(value === "Latest voucher" ? "latest" : value === "Highest amount" ? "amount" : "status")} /></div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {visibleCashGroups.map((group) => <article key={group.encoderId} className="rounded-xl border border-border bg-card p-4 shadow-xs">
            <div className="flex items-center justify-between gap-3 border-b border-border/70 pb-3"><div><h4 className="text-sm font-bold text-foreground">{group.encoderName}</h4><p className="text-[11px] text-muted-foreground">{group.items.length} Cash Issuance {group.items.length === 1 ? "item" : "items"}</p></div><WalletCards className="h-4 w-4 text-primary" /></div>
            <div className="divide-y divide-border/70">{group.items.slice(0, expandedSalesmen.has(`cash-${group.encoderId}`) || cashSearch.trim() ? undefined : 3).map((item) => { const stage = cashStageIndex(item.status); const stageStarted = cashStageDate(item); const awaitingApprover = item.status === "Submitted"; const approverLabel = awaitingApprover || item.status === "Draft" || item.status === "Returned for Revision" ? "Current approver" : "Approved by"; const approverName = awaitingApprover ? "Not assigned" : item.approverName || "Not recorded"; return <div key={item.id} className="py-4 first:pt-3 last:pb-0 text-xs"><div className="flex items-center justify-between gap-3"><p className="font-bold text-primary truncate">{item.docNo || `Voucher #${item.id}`}</p><Badge variant="outline" className="text-[10px]">{item.status}</Badge></div><div className="mt-3 flex items-center gap-1">{CASH_STAGES.map((stageName, index) => <React.Fragment key={stageName}><Tooltip><TooltipTrigger asChild><span className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-bold ${index < stage ? "border-emerald-500 bg-emerald-500 text-white" : index === stage ? "border-primary bg-primary text-primary-foreground ring-2 ring-primary/20" : "border-border bg-muted text-muted-foreground"}`}>{index < stage ? <Check className="h-3.5 w-3.5" /> : index + 1}</span></TooltipTrigger><TooltipContent><p>{stageName}</p><p>{index === stage ? `${approverLabel}: ${approverName}` : index < stage ? "Completed" : "Not reached"}</p></TooltipContent></Tooltip>{index < CASH_STAGES.length - 1 && <span className={`h-px flex-1 ${index < stage ? "bg-emerald-500" : "bg-border"}`} />}</React.Fragment>)}</div><div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5"><span className="text-[10px] text-muted-foreground block font-medium">{approverLabel}</span><span className="font-semibold text-foreground flex items-center gap-1 mt-0.5 truncate"><UserCheck className="h-3.5 w-3.5 shrink-0 text-primary" />{approverName}</span><span className="mt-1 block text-[10px] text-muted-foreground">{item.status} stage</span></div><div className="rounded-lg border border-border/70 bg-muted/50 p-2.5 text-right"><span className="text-[10px] text-muted-foreground block font-medium">Stage aging</span><span className="mt-0.5 flex items-center justify-end gap-1 font-mono font-bold text-foreground"><Clock3 className="h-3.5 w-3.5 text-primary" />{daysSince(stageStarted)} days</span>{stageStarted && <span className="mt-1 block text-[10px] text-muted-foreground">Since {new Date(stageStarted).toLocaleDateString("en-PH")}</span>}</div></div><div className="mt-3 flex items-end justify-between rounded-lg border border-border/70 bg-muted/50 p-2.5"><div><span className="block text-[10px] font-medium text-muted-foreground">Payment state</span><span className="font-medium text-foreground">{item.paymentState || "Unpaid"}</span></div><div className="text-right"><span className="block text-[10px] font-medium text-muted-foreground">Total amount</span><span className="font-mono font-bold text-emerald-600">{formatCurrency(item.totalAmount)}</span></div></div></div>; })}</div>
            <div className="mt-3 border-t border-border/70 pt-3">{group.items.length > 3 && <button type="button" onClick={() => toggleExpanded(`cash-${group.encoderId}`)} className="w-full text-xs font-medium text-primary">{expandedSalesmen.has(`cash-${group.encoderId}`) || cashSearch.trim() ? "Collapse items" : `Show ${group.items.length - 3} more item${group.items.length - 3 === 1 ? "" : "s"}`}</button>}</div>
          </article>)}
        </div>
        <div className="flex items-center justify-center gap-3"><button type="button" disabled={cashPage <= 0} onClick={() => { onCashPageChange(cashPage - 1); requestAnimationFrame(() => cashSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })); }} className="h-8 rounded-md border border-border px-3 text-xs disabled:opacity-50">Previous</button><span className="text-xs font-semibold text-muted-foreground">Page {cashPage + 1} of {cashTotalPages}</span><button type="button" disabled={cashPage + 1 >= cashTotalPages} onClick={() => { onCashPageChange(cashPage + 1); requestAnimationFrame(() => cashSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })); }} className="h-8 rounded-md border border-border px-3 text-xs disabled:opacity-50">Next</button></div>
      </section>}
    </div></TooltipProvider>
  );
};
