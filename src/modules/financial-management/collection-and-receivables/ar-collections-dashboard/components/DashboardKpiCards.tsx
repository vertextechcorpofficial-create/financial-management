"use client";

import * as React from "react";
import {
  AlertTriangle,
  Banknote,
  Landmark,
  Wallet,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { DashboardKpiSummary } from "../types";
import { formatPercent, formatPeso } from "../utils/formatters";

interface DashboardKpiCardsProps {
  kpis: DashboardKpiSummary;
  currentMonthLabel: string;
}

export function DashboardKpiCards({
  kpis,
  currentMonthLabel,
}: DashboardKpiCardsProps) {
  const cards = [
    {
      label: "Open AR",
      value: formatPeso(kpis.openAr),
      subtext: `${kpis.openInvoiceCount.toLocaleString("en-PH")} open item(s) · ${kpis.activeDebtorCount.toLocaleString("en-PH")} customer(s)`,
      icon: Wallet,
      iconClass:
        "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
    },
    {
      label: "Past-due AR",
      value: formatPeso(kpis.pastDueAr),
      subtext: `${formatPercent(kpis.pastDueSharePct)} of open AR · ${kpis.overdueInvoiceCount.toLocaleString("en-PH")} overdue`,
      icon: AlertTriangle,
      iconClass:
        "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
    },
    {
      label: "Collections this month",
      value: formatPeso(kpis.collectionsThisMonth),
      subtext:
        kpis.collectionsCwtAmount > 0
          ? `${currentMonthLabel} · ${kpis.monthlyReceiptCount.toLocaleString("en-PH")} receipt(s) incl. ${formatPeso(kpis.collectionsCwtAmount)} CWT`
          : `${currentMonthLabel} · ${kpis.monthlyReceiptCount.toLocaleString("en-PH")} posted receipt(s)`,
      icon: Banknote,
      iconClass:
        "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    },
    {
      label: "Checks on hand",
      value: formatPeso(kpis.checksOnHandAmount),
      subtext: `${kpis.datedCheckCount.toLocaleString("en-PH")} dated · ${kpis.postDatedCheckCount.toLocaleString("en-PH")} post-dated`,
      icon: Landmark,
      iconClass:
        "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
    },
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((item) => {
        const Icon = item.icon;
        return (
          <Card
            key={item.label}
            className="gap-0 border-border/70 py-0 shadow-xs"
          >
            <CardContent className="space-y-2 px-5 py-4">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex h-6 w-6 items-center justify-center rounded-md ${item.iconClass}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="text-xs font-medium text-muted-foreground">
                  {item.label}
                </span>
              </div>
              <div className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {item.value}
              </div>
              <p className="text-xs text-muted-foreground">{item.subtext}</p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
