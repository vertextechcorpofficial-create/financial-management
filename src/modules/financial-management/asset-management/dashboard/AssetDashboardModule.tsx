"use client";

import React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssetDashboard } from "./hooks/useAssetDashboard";
import DashboardKPICards from "./components/DashboardKPICards";
import MonthlyDepreciationChart from "./components/MonthlyDepreciationChart";
import CarryingAndCostRemainingCharts from "./components/CarryingAndCostRemainingCharts";
import UsefulLifeAndConditionCharts from "./components/UsefulLifeAndConditionCharts";
import CarryingAmountByClass from "./components/CarryingAmountByClass";
import ComplianceReviewAlerts from "./components/ComplianceReviewAlerts";
import RecentAccountingEventsTable from "./components/RecentAccountingEventsTable";

export default function AssetDashboardModule() {
  const { data, isLoading, error } = useAssetDashboard();

  if (isLoading) {
    return (
      <div className="p-6 md:p-8 space-y-6 max-w-[1400px] mx-auto bg-[#faf8f5]/40 min-h-screen">
        <div className="space-y-2">
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-3.5 w-72" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="bg-card border rounded-xl p-4 space-y-3 shadow-2xs">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-28" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-card border rounded-xl p-5 space-y-4 shadow-2xs">
            <Skeleton className="h-4 w-44" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <div className="flex justify-between">
                  <Skeleton className="h-3 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <Skeleton className="h-2 w-full rounded-full" />
              </div>
            ))}
          </div>
          <div className="lg:col-span-7 bg-card border rounded-xl p-5 space-y-3 shadow-2xs">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-14 w-full rounded-lg" />
            <Skeleton className="h-12 w-full rounded-lg" />
          </div>
        </div>
        <div className="bg-card border rounded-xl p-5 space-y-3 shadow-2xs">
          <Skeleton className="h-4 w-44" />
          {Array.from({ length: 5 }).map((_, i) => (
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
          <p className="font-semibold text-sm">{error || "Failed to load dashboard."}</p>
        </div>
      </div>
    );
  }

  const {
    metrics,
    carryingByClass,
    complianceAlerts,
    recentEvents,
    monthlyDepreciation,
    depreciationClassKeys,
    classBreakdown,
    remainingLifeBuckets,
    conditionByDepartment,
  } = data;

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-[1400px] mx-auto bg-background min-h-screen">
      {/* Title & PFRS Position Subtitle */}
      <div>
        <h1 className="text-3xl sm:text-4xl font-serif font-black tracking-tight text-foreground">
          Dashboard
        </h1>
        <p className="text-xs text-muted-foreground mt-1">
          Position as at {data.asOfDate} · {data.standard} · {data.currency}
        </p>
      </div>

      {/* Top 6 KPI Metric Cards */}
      <DashboardKPICards metrics={metrics} />

      {/* Analytics Charts Section (directly below KPI row cards) */}
      <MonthlyDepreciationChart
        data={monthlyDepreciation || []}
        classKeys={depreciationClassKeys || []}
      />

      <CarryingAndCostRemainingCharts
        asOfDate={data.asOfDate}
        data={classBreakdown || []}
      />

      <UsefulLifeAndConditionCharts
        remainingLifeBuckets={remainingLifeBuckets || []}
        conditionByDepartment={conditionByDepartment || []}
      />

      {/* Middle Row: Carrying Amount by Class + Compliance & Review Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 flex flex-col">
          <CarryingAmountByClass data={carryingByClass} />
        </div>
        <div className="lg:col-span-7 flex flex-col">
          <ComplianceReviewAlerts alerts={complianceAlerts} />
        </div>
      </div>

      {/* Bottom Table: Recent Accounting Events */}
      <RecentAccountingEventsTable events={recentEvents} />
    </div>
  );
}
