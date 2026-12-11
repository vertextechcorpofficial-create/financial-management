"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useApprovals } from "./hooks/useApprovals";
import ApprovalsKPICards from "./components/ApprovalsKPICards";
import WaitingApprovalsTable from "./components/WaitingApprovalsTable";
import RecentlyDecidedTable from "./components/RecentlyDecidedTable";
import ApprovalDetailModal from "./components/ApprovalDetailModal";
import type { ApprovalEventItem } from "./types";

export default function ApprovalsModule() {
  const { data, isLoading, error, processingId, handleApprove, handleReject, refresh } =
    useApprovals();
  const [selectedItem, setSelectedItem] = useState<ApprovalEventItem | null>(null);

  if (isLoading) {
    return (
      <div className="p-6 md:p-8 space-y-6 max-w-[1400px] mx-auto min-h-screen">
        <div className="space-y-2">
          <Skeleton className="h-9 w-44" />
          <Skeleton className="h-3.5 w-96" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-card border rounded-xl p-4 space-y-3 shadow-2xs">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-7 w-28" />
            </div>
          ))}
        </div>
        <div className="bg-card border rounded-xl p-5 space-y-3 shadow-2xs">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full rounded-md" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-8 text-center space-y-4">
        <div className="p-4 rounded-xl bg-destructive/10 text-destructive border border-destructive/20 inline-block max-w-md">
          <p className="font-semibold text-sm">{error || "Failed to load approvals."}</p>
        </div>
        <div>
          <Button variant="outline" size="sm" onClick={refresh}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-[1400px] mx-auto min-h-screen">
      {/* Header & Subtitle */}
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          Approvals
        </h1>
        <p className="text-xs text-muted-foreground mt-1">
          Entries that need a second person before they post. The person who entered it cannot approve it.
        </p>
      </div>

      {/* KPI Metric Cards */}
      <ApprovalsKPICards kpis={data.kpis} />

      {/* Waiting for approval table */}
      <WaitingApprovalsTable
        items={data.waitingApprovals}
        currentUserId={data.currentUserId}
        onSelectItem={setSelectedItem}
        onApprove={handleApprove}
        onReject={handleReject}
        processingId={processingId}
      />

      {/* Recently decided table */}
      <RecentlyDecidedTable
        items={data.recentlyDecided}
        onSelectItem={setSelectedItem}
      />

      {/* In-context Approval Entry Details Modal */}
      <ApprovalDetailModal
        item={selectedItem}
        open={selectedItem !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedItem(null);
        }}
        currentUserId={data.currentUserId}
        processingId={processingId}
        onApprove={handleApprove}
        onReject={handleReject}
      />

      {/* Footnote note */}
      <p className="text-[11px] text-muted-foreground">
        Pending entries do not affect any figure until approved. A period cannot be closed while entries dated in it are still pending. Thresholds are set in Settings.
      </p>
    </div>
  );
}
