"use client";

import React, { useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import type { ApprovalEventItem } from "../types";

const formatCurrency = (val?: number | null) => {
  if (val === null || val === undefined) return "—";
  return `₱${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

interface ApprovalDetailModalProps {
  item: ApprovalEventItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUserId?: number | null;
  processingId: number | null;
  onApprove: (id: number) => void;
  onReject: (id: number, reason: string) => void;
}

export default function ApprovalDetailModal({
  item,
  open,
  onOpenChange,
  currentUserId,
  processingId,
  onApprove,
  onReject,
}: ApprovalDetailModalProps) {
  const [rejectReason, setRejectReason] = useState("");

  const isPending = item?.status === "draft";
  const isSelfMaker = Boolean(item && currentUserId && item.maker_id === currentUserId);
  const isProcessing = Boolean(item && processingId === item.id);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setRejectReason("");
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        {item && (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2 flex-wrap">
                <DialogTitle className="text-base font-bold font-mono">
                  {item.asset_tag}
                </DialogTitle>
                <span className="text-sm font-semibold text-muted-foreground">
                  &mdash; {item.item_name}
                </span>
                {item.status === "draft" && (
                  <Badge className="bg-amber-500/15 text-amber-800 border-amber-500/30 hover:bg-amber-500/15 text-[11px]">
                    Pending Approval
                  </Badge>
                )}
                {item.status === "approved" && (
                  <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 hover:bg-emerald-100 text-[11px]">
                    Approved
                  </Badge>
                )}
                {item.status === "rejected" && (
                  <Badge className="bg-red-100 text-red-800 border-red-200 hover:bg-red-100 text-[11px]">
                    Rejected
                  </Badge>
                )}
              </div>
              <DialogDescription className="text-xs">
                Frozen transaction snapshot for approval review.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-1 text-xs">
              {/* Asset & Entry Summary */}
              <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3.5">
                <div>
                  <span className="text-[11px] text-muted-foreground block">Asset</span>
                  <span className="font-semibold text-foreground">
                    {item.item_name} ({item.asset_tag})
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">Department</span>
                  <span className="font-medium text-foreground">{item.department_name}</span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">Event Type</span>
                  <span className="font-semibold text-foreground">{item.event_type}</span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">Entry Source</span>
                  <span className="font-medium text-foreground">{item.entry_source}</span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">Event Date</span>
                  <span className="font-mono text-foreground">{item.event_date || "—"}</span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">Financial Impact</span>
                  <span className="font-mono font-bold text-primary text-sm">
                    {formatCurrency(item.impact_amount)}
                  </span>
                </div>
              </div>

              {/* Preparer / Submission Info */}
              <div className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-3.5">
                <div>
                  <span className="text-[11px] text-muted-foreground block">Requested by (Preparer)</span>
                  <span className="font-semibold text-foreground">{item.requested_by_name}</span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">Submitted At</span>
                  <span className="font-mono text-foreground">{item.requested_at || "—"}</span>
                </div>
                <div className="col-span-2 pt-1.5 border-t border-border/60">
                  <span className="text-[11px] text-muted-foreground block">Supporting Notes / Remarks</span>
                  <span className="text-foreground leading-relaxed">
                    {item.notes || "No remarks provided."}
                  </span>
                </div>
              </div>

              {/* Decision Snapshot (if already decided) */}
              {!isPending && (
                <>
                  <Separator />
                  <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/15 p-3.5">
                    <div>
                      <span className="text-[11px] text-muted-foreground block">Decided By</span>
                      <span className="font-semibold text-foreground">
                        {item.decision_by_name || "Admin"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground block">Decision Date</span>
                      <span className="font-mono text-foreground">{item.decision_at || "—"}</span>
                    </div>
                    {item.status === "rejected" && item.rejection_reason && (
                      <div className="col-span-2 pt-1.5 border-t border-border/60">
                        <span className="text-[11px] text-muted-foreground block">Rejection Reason</span>
                        <span className="text-destructive font-medium">{item.rejection_reason}</span>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* Maker-Checker Warning & Inline Actions for Pending Items */}
              {isPending && (
                <>
                  <Separator />
                  {isSelfMaker ? (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-amber-900 text-xs">
                      <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
                      <span>
                        <strong>Maker-checker policy:</strong> You prepared this entry and cannot
                        approve it. Another authorized approver must review it.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <label className="text-xs font-semibold text-foreground block">
                        Rejection Reason (required if rejecting)
                      </label>
                      <Input
                        placeholder="Enter reason for rejection..."
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        className="h-9 text-xs bg-background"
                      />
                    </div>
                  )}
                </>
              )}
            </div>

            <DialogFooter className="gap-2 sm:gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenChange(false)}
                disabled={isProcessing}
                className="text-xs"
              >
                Close
              </Button>

              {isPending && !isSelfMaker && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isProcessing}
                    onClick={() => {
                      onReject(item.id, rejectReason);
                      if (rejectReason.trim()) handleOpenChange(false);
                    }}
                    className="text-xs text-destructive hover:bg-destructive/10 hover:text-destructive border-destructive/30"
                  >
                    Reject
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isProcessing}
                    onClick={() => {
                      onApprove(item.id);
                      handleOpenChange(false);
                    }}
                    className="text-xs bg-primary hover:bg-primary/90 text-primary-foreground"
                  >
                    {isProcessing && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                    Approve
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
