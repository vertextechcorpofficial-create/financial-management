"use client";

import * as React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { StatementAging } from "../types";
import { formatPeso } from "../utils/formatters";

interface AgingBreakdownCardProps {
  aging: StatementAging;
}

const BUCKETS: Array<{
  key: keyof StatementAging;
  label: string;
  barClass: string;
  dotClass: string;
}> = [
  {
    key: "current",
    label: "Current",
    barClass: "bg-slate-300 dark:bg-slate-600",
    dotClass: "bg-slate-400 dark:bg-slate-500",
  },
  {
    key: "days1To30",
    label: "1–30 Days",
    barClass: "bg-amber-400",
    dotClass: "bg-amber-400",
  },
  {
    key: "days31To60",
    label: "31–60 Days",
    barClass: "bg-orange-400",
    dotClass: "bg-orange-400",
  },
  {
    key: "days61To90",
    label: "61–90 Days",
    barClass: "bg-orange-600",
    dotClass: "bg-orange-600",
  },
  {
    key: "over90",
    label: "Over 90 Days",
    barClass: "bg-red-700",
    dotClass: "bg-red-700",
  },
];

export function AgingBreakdownCard({ aging }: AgingBreakdownCardProps) {
  const total =
    Math.max(0, aging.current) +
    Math.max(0, aging.days1To30) +
    Math.max(0, aging.days31To60) +
    Math.max(0, aging.days61To90) +
    Math.max(0, aging.over90);

  return (
    <Card className="border-border/70 shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold">
          Aging of this account
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
          {total > 0 ? (
            BUCKETS.map((bucket) => {
              const val = Math.max(0, aging[bucket.key]);
              if (val <= 0) return null;
              const pct = (val / total) * 100;
              return (
                <div
                  key={bucket.key}
                  style={{ width: `${pct}%` }}
                  className={`${bucket.barClass} transition-all duration-300`}
                  title={`${bucket.label}: ${formatPeso(val)}`}
                />
              );
            })
          ) : (
            <div className="h-full w-full bg-muted" />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          {BUCKETS.map((bucket) => (
            <div key={bucket.key} className="flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${bucket.dotClass}`} />
              <span className="text-muted-foreground">{bucket.label}</span>
              <span className="font-semibold tabular-nums text-foreground">
                {formatPeso(aging[bucket.key])}
              </span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
