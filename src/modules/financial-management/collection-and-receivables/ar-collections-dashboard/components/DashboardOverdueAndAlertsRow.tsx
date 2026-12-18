"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  FileClock,
  PhoneForwarded,
  ShieldAlert,
  Users,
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

function getInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "AR";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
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
        card: "border-rose-500/25 border-l-4 border-l-rose-600 bg-gradient-to-r from-rose-500/[0.06] via-background/80 to-background/80 hover:border-rose-500/40",
        iconBox:
          "bg-rose-500/12 text-rose-700 ring-1 ring-rose-500/25 dark:text-rose-300",
        countBadge:
          "border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300",
        amountPill:
          "border-rose-500/20 bg-rose-500/[0.07] text-rose-800 dark:text-rose-200",
      };
    case "warning":
      return {
        card: "border-amber-500/25 border-l-4 border-l-amber-500 bg-gradient-to-r from-amber-500/[0.06] via-background/80 to-background/80 hover:border-amber-500/40",
        iconBox:
          "bg-amber-500/12 text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-300",
        countBadge:
          "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300",
        amountPill:
          "border-amber-500/20 bg-amber-500/[0.07] text-amber-900 dark:text-amber-200",
      };
    case "info":
      return {
        card: "border-indigo-500/25 border-l-4 border-l-indigo-500 bg-gradient-to-r from-indigo-500/[0.06] via-background/80 to-background/80 hover:border-indigo-500/40",
        iconBox:
          "bg-indigo-500/12 text-indigo-700 ring-1 ring-indigo-500/25 dark:text-indigo-300",
        countBadge:
          "border-indigo-500/30 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
        amountPill:
          "border-indigo-500/20 bg-indigo-500/[0.07] text-indigo-800 dark:text-indigo-200",
      };
    case "clear":
    default:
      return {
        card: "border-border/60 border-l-4 border-l-emerald-500 bg-background/60 opacity-90 hover:opacity-100",
        iconBox:
          "bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300",
        countBadge:
          "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        amountPill:
          "border-emerald-500/20 bg-emerald-500/[0.07] text-emerald-800 dark:text-emerald-200",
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
      <Card className="gap-3.5 border-border/70 bg-gradient-to-b from-card to-muted/[0.12] py-4 shadow-xs lg:col-span-7">
        <CardHeader className="px-5 pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/12 text-rose-700 ring-1 ring-rose-500/20 dark:text-rose-300">
                <Users className="h-3.5 w-3.5" />
              </span>
              <div>
                <CardTitle className="text-sm font-bold">
                  Top overdue customers
                </CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  Ranked by highest past-due balance · click to open SOA
                </p>
              </div>
            </div>

            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-7 gap-1 rounded-lg border-border/70 bg-background/80 px-2.5 text-xs font-medium hover:bg-accent"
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
            <div className="flex h-[250px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/70 text-center text-xs text-muted-foreground">
              <CheckCircle2 className="h-6 w-6 text-emerald-600" />
              <span>No customers currently have overdue balances.</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {topOverdueCustomers.map((cust, index) => {
                const widthPct = Math.max(
                  5,
                  Math.min(100, (cust.pastDueAmount / maxOverdueAmount) * 100),
                );
                const soaHref = cust.customerId
                  ? `/fm/collection-and-receivables/statement-of-account?customerId=${encodeURIComponent(String(cust.customerId))}`
                  : `/fm/collection-and-receivables/statement-of-account`;

                const isSevere = cust.oldestOverdueDays > 90;
                const isModerate = cust.oldestOverdueDays > 30;

                const ageBadgeClass = isSevere
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  : isModerate
                    ? "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";

                const avatarClass = isSevere
                  ? "bg-rose-500/12 text-rose-700 ring-1 ring-rose-500/20 dark:text-rose-300"
                  : isModerate
                    ? "bg-orange-500/12 text-orange-700 ring-1 ring-orange-500/20 dark:text-orange-300"
                    : "bg-amber-500/12 text-amber-700 ring-1 ring-amber-500/20 dark:text-amber-300";

                const barGradientClass = isSevere
                  ? "bg-gradient-to-r from-orange-500 via-rose-600 to-red-700"
                  : isModerate
                    ? "bg-gradient-to-r from-amber-400 to-orange-600"
                    : "bg-gradient-to-r from-amber-300 to-amber-500";

                return (
                  <Link
                    key={`${cust.customerCode}-${cust.customerId ?? index}`}
                    href={soaHref}
                    className="group block rounded-xl border border-border/60 bg-background/75 p-2.5 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-border hover:bg-accent/35 hover:shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        {/* Rank + Initials Avatar */}
                        <div className="relative shrink-0">
                          <span
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-[11px] font-extrabold tracking-tight ${avatarClass}`}
                          >
                            {getInitials(cust.customerName)}
                          </span>
                          <span className="absolute -top-1 -left-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-border bg-card px-1 text-[9px] font-bold tabular-nums text-muted-foreground shadow-2xs">
                            {index + 1}
                          </span>
                        </div>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="truncate text-xs font-bold text-foreground group-hover:text-primary"
                              title={`${cust.customerName} (${cust.customerCode})`}
                            >
                              {cust.customerName}
                            </span>
                            <Badge
                              variant="outline"
                              className={`h-4.5 px-1.5 text-[10px] font-semibold tabular-nums ${ageBadgeClass}`}
                            >
                              {cust.oldestOverdueDays}d overdue
                            </Badge>
                          </div>

                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span className="font-mono text-[10px] text-muted-foreground/80">
                              {cust.customerCode}
                            </span>
                            <span>·</span>
                            <span>
                              {cust.overdueInvoiceCount.toLocaleString("en-PH")}{" "}
                              overdue inv
                            </span>
                            <span>·</span>
                            <span>
                              {formatPercent(cust.shareOfPastDuePct)} of
                              past-due
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 tabular-nums">
                        <div className="text-right">
                          <div className="text-xs font-extrabold text-foreground sm:text-sm">
                            {formatPeso(cust.pastDueAmount)}
                          </div>
                        </div>
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-all group-hover:border-border/70 group-hover:bg-background group-hover:text-foreground">
                          <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                        </span>
                      </div>
                    </div>

                    {/* Gradient Risk Exposure Meter */}
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted/80">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className={`h-full rounded-full transition-all duration-500 ${barGradientClass}`}
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Alerts with links to act */}
      <Card className="gap-3.5 border-border/70 bg-gradient-to-b from-card to-muted/[0.12] py-4 shadow-xs lg:col-span-5">
        <CardHeader className="px-5 pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/20">
                <BellRing className="h-3.5 w-3.5" />
              </span>
              <div>
                <CardTitle className="text-sm font-bold">
                  Items needing action
                </CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  Operational queues with direct jump links
                </p>
              </div>
            </div>

            <Badge
              variant="outline"
              className={`h-5 px-2 text-[11px] font-semibold tabular-nums ${
                activeAlertsCount > 0
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {activeAlertsCount > 0
                ? `${activeAlertsCount} active`
                : "All clear"}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="px-5">
          <div className="space-y-2.5">
            {alerts.map((alert) => {
              const Icon = getAlertIcon(alert.key);
              const styles = getSeverityStyles(alert.severity);
              const isClear = alert.count <= 0;

              return (
                <div
                  key={alert.key}
                  className={`group rounded-xl border p-3.5 shadow-2xs transition-all duration-200 hover:shadow-xs ${styles.card}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${styles.iconBox}`}
                      >
                        {isClear ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : (
                          <Icon className="h-4 w-4" />
                        )}
                      </span>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-foreground">
                            {alert.title}
                          </span>
                          <Badge
                            variant="outline"
                            className={`h-4.5 px-1.5 text-[10px] font-bold tabular-nums ${styles.countBadge}`}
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
                          <div className="pt-0.5">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tabular-nums ${styles.amountPill}`}
                            >
                              {formatPeso(alert.amount)}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <Button
                      asChild
                      variant={isClear ? "ghost" : "outline"}
                      size="sm"
                      className="h-7 shrink-0 gap-1 rounded-lg bg-background/90 px-2.5 text-xs font-medium shadow-2xs"
                    >
                      <Link href={alert.href}>
                        {alert.actionLabel}
                        <ArrowUpRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                      </Link>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
