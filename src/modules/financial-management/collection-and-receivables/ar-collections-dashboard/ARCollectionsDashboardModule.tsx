"use client";

import * as React from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useARCollectionsDashboard } from "./hooks/useARCollectionsDashboard";
import { formatDateMMDDYYYY } from "./utils/formatters";
import { DashboardKpiCards } from "./components/DashboardKpiCards";
import { DashboardAgingAndTrendRow } from "./components/DashboardAgingAndTrendRow";
import { DashboardOverdueAndAlertsRow } from "./components/DashboardOverdueAndAlertsRow";

export default function ARCollectionsDashboardModule() {
  const dashboard = useARCollectionsDashboard();

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            AR &amp; collections dashboard
          </h1>
          <p className="text-xs text-muted-foreground">
            {dashboard.data
              ? `${formatDateMMDDYYYY(dashboard.data.businessDate)} · receivables position, billing vs. collections & items needing action`
              : "Receivables position, billing vs. collections & items needing action"}
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={dashboard.loading || dashboard.refreshing}
          onClick={() => void dashboard.refresh()}
          className="h-9 cursor-pointer gap-2 bg-background text-xs font-normal"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-muted-foreground ${
              dashboard.refreshing ? "animate-spin" : ""
            }`}
          />
          <span>Refresh</span>
        </Button>
      </div>

      {/* Error */}
      {dashboard.error ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Unable to load AR &amp; collections dashboard</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{dashboard.error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 cursor-pointer gap-1.5 text-xs"
              onClick={() => void dashboard.refresh()}
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Content */}
      {dashboard.loading && !dashboard.data ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-[96px] rounded-xl" />
            <Skeleton className="h-[96px] rounded-xl" />
            <Skeleton className="h-[96px] rounded-xl" />
            <Skeleton className="h-[96px] rounded-xl" />
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-[360px] rounded-xl lg:col-span-5" />
            <Skeleton className="h-[360px] rounded-xl lg:col-span-7" />
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-[300px] rounded-xl lg:col-span-7" />
            <Skeleton className="h-[300px] rounded-xl lg:col-span-5" />
          </div>
        </div>
      ) : dashboard.data ? (
        <>
          <DashboardKpiCards
            kpis={dashboard.data.kpis}
            currentMonthLabel={dashboard.data.currentMonthLabel}
          />
          <DashboardAgingAndTrendRow
            agingBuckets={dashboard.data.agingBuckets}
            billingVsCollections={dashboard.data.billingVsCollections}
          />
          <DashboardOverdueAndAlertsRow
            topOverdueCustomers={dashboard.data.topOverdueCustomers}
            alerts={dashboard.data.alerts}
          />
        </>
      ) : null}
    </div>
  );
}
