"use client";

import React from "react";
import { Badge } from "@/components/ui/badge";
import { ExpenseApproverOption, UnfinishedWeekSummary } from "../types";
import { ArrowRight, Receipt, Clock3, UserCheck, CalendarClock, AlertTriangle } from "lucide-react";


interface SummaryEncoderCardsGridProps {
  unfinishedWeeks: UnfinishedWeekSummary[];
  approvers: ExpenseApproverOption[];
  onSelectEncoder: (userId: number, weekLabel?: string) => void;
}

export const SummaryEncoderCardsGrid: React.FC<SummaryEncoderCardsGridProps> = ({
  unfinishedWeeks,
  approvers,
  onSelectEncoder,
}) => {
  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: "PHP",
    }).format(val || 0);
  };

  return (
    <div className="space-y-4">
      {unfinishedWeeks.length > 0 && <section className="space-y-2">
        <div className="flex items-center gap-2"><CalendarClock className="h-4 w-4 text-amber-600" /><h3 className="text-sm font-bold text-foreground">Unfinished Weeks</h3><Badge variant="secondary" className="text-[10px]">{unfinishedWeeks.length} cards</Badge></div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {unfinishedWeeks.map((week) => {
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
            return <button key={week.key} type="button" onClick={() => onSelectEncoder(week.encoderId, week.weekLabel)} className="rounded-xl border border-amber-500/40 bg-card p-4 text-left shadow-xs transition hover:border-amber-500 hover:shadow-md">
              <div className="flex items-start justify-between gap-3 border-b border-border/80 pb-3"><div><p className="font-bold text-sm text-foreground">{week.weekLabel}</p><p className="text-xs text-muted-foreground">{week.encoderName}</p></div><AlertTriangle className="h-4 w-4 text-amber-600" /></div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs"><div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5"><span className="text-[10px] text-muted-foreground block font-medium">Current approver</span><span className="font-semibold text-foreground flex items-center gap-1 mt-0.5 truncate" title={approverName}><UserCheck className="w-3.5 h-3.5 text-primary shrink-0" />{approverName}</span><span className="text-[10px] text-muted-foreground block mt-1">Tier {level} Approval · {week.weekLabel}</span></div><div className="rounded-lg border border-border/70 bg-muted/50 p-2.5 text-right"><span className="text-[10px] text-muted-foreground block font-medium">Approval aging</span><span className="font-mono font-bold text-foreground flex items-center justify-end gap-1 mt-0.5"><Clock3 className="w-3.5 h-3.5 text-primary" />{approvalItem?.approval_days_pending ?? 0} days</span>{approvalItem?.approval_started_at && <span className="text-[10px] text-muted-foreground block mt-1">Since {new Date(approvalItem.approval_started_at).toLocaleDateString("en-PH")}</span>}</div></div>
              <div className="mt-3 rounded-lg border border-border/70 bg-muted/50 p-2.5 text-xs"><div className="grid grid-cols-2 gap-2"><div><span className="text-[10px] text-muted-foreground block font-medium">Expense Receipts</span><span className="font-mono font-bold text-foreground flex items-center gap-1 mt-0.5"><Receipt className="w-3.5 h-3.5 text-primary" />{week.itemCount} items</span></div><div className="text-right"><span className="text-[10px] text-muted-foreground block font-medium">Total Amount</span><span className="font-mono font-bold text-amber-700 dark:text-amber-400 mt-0.5 block">{formatCurrency(week.totalAmount)}</span></div></div></div>
              <div className="mt-3 flex items-center justify-between border-t border-border/80 pt-3 text-xs"><span className="text-[11px] font-medium text-muted-foreground">{week.pendingCount} pending · {week.concernCount} concern</span><span className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-semibold text-primary-foreground">View Details <ArrowRight className="w-3.5 h-3.5" /></span></div>
            </button>;
          })}
        </div>
      </section>}
    </div>
  );
};
