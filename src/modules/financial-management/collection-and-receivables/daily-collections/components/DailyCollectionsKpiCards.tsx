"use client";

import * as React from "react";
import {
  AlertTriangle,
  Banknote,
  FileSpreadsheet,
  Wallet,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { DailyCollectionsSummary } from "../types";
import { formatPeso } from "../utils/formatters";

interface DailyCollectionsKpiCardsProps {
  summary: DailyCollectionsSummary;
}

export function DailyCollectionsKpiCards({
  summary,
}: DailyCollectionsKpiCardsProps) {
  const cards = [
    {
      label: "Cash & bank collected",
      value: formatPeso(summary.cashAndBankCollected),
      subtext: `${summary.receiptCount} receipt(s)`,
      icon: Banknote,
      iconClass:
        "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    },
    {
      label: "CWT received (2307)",
      value: formatPeso(summary.cwtReceived),
      subtext: "Non-cash settlement",
      icon: FileSpreadsheet,
      iconClass:
        "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
    },
    {
      label: "Total settled",
      value: formatPeso(summary.totalSettled),
      subtext: "Cash + CWT",
      icon: Wallet,
      iconClass:
        "bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300",
    },
    {
      label: "Reversed today",
      value: formatPeso(summary.reversedToday),
      subtext: `${summary.reversedCount} voided / dishonored`,
      icon: AlertTriangle,
      iconClass: "bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-300",
    },
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((item) => {
        const Icon = item.icon;
        return (
          <Card key={item.label} className="border-border/70 shadow-xs">
            <CardContent className="space-y-3 py-5">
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
