"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  FileClock,
  PhoneForwarded,
  ShieldAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type {
  DashboardActionAlert,
  DashboardAlertKey,
  DashboardTopOverdueCustomer,
} from "../types";
import { formatPercent, formatPeso } from "../utils/formatters";

interface DashboardOverdueAndAlertsRowProps {
  topOverdueCustomers: DashboardTopOverdueCustomer[];
  alerts: DashboardActionAlert[];
}

function getAlertIcon(key: DashboardAlertKey) {
  switch (key) {
    case "pending_approvals":
      return ClipboardCheck;
    case "unposted_drafts":
      return FileClock;
    case "needs_follow_up":
      return PhoneForwarded;
    case "credit_hold":
      return ShieldAlert;
    default:
      return AlertCircle;
  }
}

function getSeverityStyles(severity: DashboardActionAlert["severity"]) {
  switch (severity) {
    case "critical":
      return {
        iconBox:
          "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300",
        countBadge:
          "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300",
      };
    case "warning":
      return {
        iconBox:
          "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
        countBadge:
          "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300",
      };
    case "info":
      return {
        iconBox:
          "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
        countBadge:
          "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300",
      };
    case "clear":
    default:
      return {
        iconBox:
          "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
        countBadge:
          "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300",
      };
  }
}

export function DashboardOverdueAndAlertsRow({
  topOverdueCustomers,
  alerts,
}: DashboardOverdueAndAlertsRowProps) {
  const maxOverdueAmount = Math.max(
    ...topOverdueCustomers.map((c) => c.pastDueAmount),
    1,
  );

  const activeAlertsCount = alerts.filter((a) => a.count > 0).length;

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Top Overdue Customers */}
      <Card className="gap-3 border-border/70 py-4 shadow-xs lg:col-span-7">
        <CardHeader className="px-5 pb-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <CardTitle className="text-sm font-semibold">
                Top overdue customers
              </CardTitle>
              <span className="text-xs text-muted-foreground">
                highest past-due exposure
              </span>
            </div>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <Link href="/fm/accounting/accounts-receivable?arStatus=Overdue">
                View all overdue
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="px-5">
          {topOverdueCustomers.length === 0 ? (
            <div className="flex h-[240px] flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              <span>No customers currently have overdue balances.</span>
            </div>
          ) : (
            <div className="space-y-3.5">
              {topOverdueCustomers.map((cust) => {
                const widthPct = Math.max(
                  4,
                  Math.min(100, (cust.pastDueAmount / maxOverdueAmount) * 100),
                );
                const soaHref = cust.customerId
                  ? `/fm/collection-and-receivables/statement-of-account?customerId=${encodeURIComponent(String(cust.customerId))}`
                  : `/fm/collection-and-receivables/statement-of-account`;

                const ageBadgeClass =
                  cust.oldestOverdueDays > 90
                    ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
                    : cust.oldestOverdueDays > 30
                      ? "border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900/60 dark:bg-orange-950/50 dark:text-orange-300"
                      : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300";

                const barColorClass =
                  cust.oldestOverdueDays > 90
                    ? "bg-red-700"
                    : cust.oldestOverdueDays > 60
                      ? "bg-orange-600"
                      : cust.oldestOverdueDays > 30
                        ? "bg-orange-400"
                        : "bg-amber-400";

                return (
                  <div
                    key={`${cust.customerCode}-${cust.customerId ?? "na"}`}
                    className="space-y-1.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Link
                          href={soaHref}
                          className="truncate font-medium text-foreground hover:underline"
                          title={`${cust.customerName} (${cust.customerCode})`}
                        >
                          {cust.customerName}
                        </Link>
                        <Badge
                          variant="outline"
                          className={`h-5 px-1.5 text-[10px] font-medium tabular-nums ${ageBadgeClass}`}
                        >
                          {cust.oldestOverdueDays}d overdue
                        </Badge>
                        <span className="hidden text-[11px] text-muted-foreground sm:inline">
                          {cust.overdueInvoiceCount} inv ·{" "}
                          {formatPercent(cust.shareOfPastDuePct)} of past-due
                        </span>
                      </div>

                      <div className="flex items-center gap-2 tabular-nums">
                        <span className="font-semibold text-foreground">
                          {formatPeso(cust.pastDueAmount)}
                        </span>
                        <Link
                          href={soaHref}
                          className="inline-flex items-center text-[11px] text-muted-foreground hover:text-foreground"
                          title="Open Statement of Account"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </div>

                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className={`h-full rounded-full transition-all duration-300 ${barColorClass}`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Alerts with links to act */}
      <Card className="gap-3 border-border/70 py-4 shadow-xs lg:col-span-5">
        <CardHeader className="px-5 pb-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold">
              Items needing action
            </CardTitle>
            <Badge
              variant="outline"
              className="h-5 px-2 text-[11px] font-medium tabular-nums"
            >
              {activeAlertsCount > 0
                ? `${activeAlertsCount} active alert(s)`
                : "All clear"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="px-5">
          <div className="divide-y divide-border/60">
            {alerts.map((alert) => {
              const Icon = getAlertIcon(alert.key);
              const styles = getSeverityStyles(alert.severity);
              const isClear = alert.count <= 0;

              return (
                <div
                  key={alert.key}
                  className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${styles.iconBox}`}
                    >
                      {isClear ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <Icon className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-foreground">
                          {alert.title}
                        </span>
                        <Badge
                          variant="outline"
                          className={`h-4.5 px-1.5 text-[10px] font-semibold tabular-nums ${styles.countBadge}`}
                        >
                          {isClear
                            ? "Clear"
                            : alert.count.toLocaleString("en-PH")}
                        </Badge>
                      </div>
                      <p className="text-[11px] leading-snug text-muted-foreground">
                        {alert.subtitle}
                      </p>
                      {alert.amount !== null && alert.amount > 0 ? (
                        <p className="text-[11px] font-medium tabular-nums text-foreground/90">
                          {formatPeso(alert.amount)}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <Button
                    asChild
                    variant={isClear ? "ghost" : "outline"}
                    size="sm"
                    className="h-7 shrink-0 gap-1 px-2.5 text-xs"
                  >
                    <Link href={alert.href}>
                      {alert.actionLabel}
                      <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </Button>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
