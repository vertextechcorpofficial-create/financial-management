"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckSquare,
  FileSpreadsheet,
  ShieldCheck,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { BIR2307Summary } from "../types";
import { formatPeso } from "../utils/formatters";

interface BIR2307KpiCardsProps {
  summary: BIR2307Summary;
}

export function BIR2307KpiCards({ summary }: BIR2307KpiCardsProps) {
  const cards = [
    {
      label: "Creditable tax withheld",
      value: formatPeso(summary.creditableTaxWithheld),
      subtext: `${summary.certificateCount} certificate(s)`,
      icon: FileSpreadsheet,
      iconClass:
        "bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300",
    },
    {
      label: "Verified",
      value: formatPeso(summary.verifiedAmount),
      subtext: `${summary.verifiedCount} certificate(s)`,
      icon: ShieldCheck,
      iconClass:
        "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300",
    },
    {
      label: "Awaiting verification",
      value: formatPeso(summary.awaitingVerificationAmount),
      subtext: `${summary.awaitingVerificationCount} to check against originals`,
      icon: CheckSquare,
      iconClass:
        "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300",
    },
    {
      label: "Invalidated — reissue",
      value: formatPeso(summary.invalidatedAmount),
      subtext: `${summary.invalidatedCount} from voided / bounced receipts`,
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
