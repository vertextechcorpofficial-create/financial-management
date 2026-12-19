"use client";

import * as React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  AlertCircle,
  ArrowUpRight,
  CalendarClock,
  FileText,
  LayoutDashboard,
  Receipt,
  RefreshCw,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useARCollectionsDashboard } from "./hooks/useARCollectionsDashboard";
import { formatDateMMDDYYYY } from "./utils/formatters";
import { DashboardKpiCards } from "./components/DashboardKpiCards";
import { DashboardAgingAndTrendRow } from "./components/DashboardAgingAndTrendRow";
import { DashboardOverdueAndAlertsRow } from "./components/DashboardOverdueAndAlertsRow";

const fadeUp = {
  hidden: { opacity: 0, y: 10 },
  visible: (index: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.28,
      delay: index * 0.06,
      ease: [0.22, 1, 0.36, 1] as const,
    },
  }),
};

export default function ARCollectionsDashboardModule() {
  const dashboard = useARCollectionsDashboard();
  const activeAlerts =
    dashboard.data?.alerts.filter((a) => a.count > 0).length ?? 0;

  return (
    <div className="space-y-4">
      {/* Executive Header Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-gradient-to-r from-primary/[0.06] via-card to-card px-5 py-4 shadow-xs">
        <div className="pointer-events-none absolute -top-12 -right-12 h-36 w-36 rounded-full bg-primary/[0.06] blur-2xl" />

        <div className="relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5 sm:items-center">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/20 shadow-2xs">
              <LayoutDashboard className="h-5 w-5" />
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-foreground sm:text-xl">
                  AR &amp; Collections Dashboard
                </h1>

                {dashboard.data ? (
                  <Badge
                    variant="outline"
                    className="h-5 gap-1.5 border-emerald-500/25 bg-emerald-500/[0.07] px-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                  >
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    </span>
                    <CalendarClock className="h-3 w-3 opacity-80" />
                    As of {formatDateMMDDYYYY(dashboard.data.businessDate)}
                  </Badge>
                ) : null}

                {dashboard.data && activeAlerts > 0 ? (
                  <Badge
                    variant="outline"
                    className="h-5 border-amber-500/30 bg-amber-500/[0.08] px-2 text-[11px] font-medium text-amber-700 dark:text-amber-300"
                  >
                    {activeAlerts} action queue{activeAlerts === 1 ? "" : "s"}
                  </Badge>
                ) : null}
              </div>

              <p className="text-xs text-muted-foreground">
                Real-time receivables exposure, aging risk concentration,
                monthly billing vs. collection pace &amp; operational queues
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="hidden h-8 gap-1.5 rounded-lg border border-transparent px-2.5 text-xs text-muted-foreground hover:border-border/70 hover:bg-background/80 hover:text-foreground lg:inline-flex"
            >
              <Link href="/fm/collection-and-receivables/daily-collections">
                <Receipt className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                Daily Collections
                <ArrowUpRight className="h-3 w-3 opacity-70" />
              </Link>
            </Button>

            <Button
              asChild
              variant="ghost"
              size="sm"
              className="hidden h-8 gap-1.5 rounded-lg border border-transparent px-2.5 text-xs text-muted-foreground hover:border-border/70 hover:bg-background/80 hover:text-foreground lg:inline-flex"
            >
              <Link href="/fm/collection-and-receivables/statement-of-account">
                <FileText className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                SOA
                <ArrowUpRight className="h-3 w-3 opacity-70" />
              </Link>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={dashboard.loading || dashboard.refreshing}
              onClick={() => void dashboard.refresh()}
              className="h-8 cursor-pointer gap-1.5 rounded-lg border-border/80 bg-background/90 px-3 text-xs font-medium shadow-2xs transition-all hover:bg-accent"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-primary ${
                  dashboard.refreshing ? "animate-spin" : ""
                }`}
              />
              <span>{dashboard.refreshing ? "Syncing…" : "Refresh"}</span>
            </Button>
          </div>
        </div>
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
            <Skeleton className="h-[112px] rounded-xl" />
            <Skeleton className="h-[112px] rounded-xl" />
            <Skeleton className="h-[112px] rounded-xl" />
            <Skeleton className="h-[112px] rounded-xl" />
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-[400px] rounded-xl lg:col-span-5" />
            <Skeleton className="h-[400px] rounded-xl lg:col-span-7" />
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-[360px] rounded-xl lg:col-span-7" />
            <Skeleton className="h-[360px] rounded-xl lg:col-span-5" />
          </div>
        </div>
      ) : dashboard.data ? (
        <div className="space-y-4">
          <motion.div
            custom={0}
            initial="hidden"
            animate="visible"
            variants={fadeUp}
          >
            <DashboardKpiCards
              kpis={dashboard.data.kpis}
              currentMonthLabel={dashboard.data.currentMonthLabel}
            />
          </motion.div>

          <motion.div
            custom={1}
            initial="hidden"
            animate="visible"
            variants={fadeUp}
          >
            <DashboardAgingAndTrendRow
              agingBuckets={dashboard.data.agingBuckets}
              billingVsCollections={dashboard.data.billingVsCollections}
            />
          </motion.div>

          <motion.div
            custom={2}
            initial="hidden"
            animate="visible"
            variants={fadeUp}
          >
            <DashboardOverdueAndAlertsRow
              topOverdueCustomers={dashboard.data.topOverdueCustomers}
              alerts={dashboard.data.alerts}
            />
          </motion.div>
        </div>
      ) : null}
    </div>
  );
}
