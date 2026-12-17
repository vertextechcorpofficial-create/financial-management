"use client";

import * as React from "react";
import { Banknote, CreditCard, FileText, Wallet } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { StatementSummary } from "../types";
import { formatPeso } from "../utils/formatters";

interface StatementKpiCardsProps {
  summary: StatementSummary;
}

export function StatementKpiCards({ summary }: StatementKpiCardsProps) {
  const cards = [
    {
      label: "Receivable balance",
      value: formatPeso(summary.receivableBalance),
      subtext: "Invoices, penalties, debit memos",
      icon: FileText,
      iconClass: "bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300",
    },
    {
      label: "Unapplied credits",
      value: formatPeso(summary.unappliedCredits),
      subtext: "Advances / credit memos",
      icon: CreditCard,
      iconClass: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
    },
    {
      label: "Net amount due",
      value: formatPeso(summary.netAmountDue),
      subtext: "Receivable − credits",
      icon: Wallet,
      iconClass: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
    },
    {
      label: "Paid last 90 days",
      value: formatPeso(summary.paidLast90Days),
      subtext: "Cash + CWT",
      icon: Banknote,
      iconClass: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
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
