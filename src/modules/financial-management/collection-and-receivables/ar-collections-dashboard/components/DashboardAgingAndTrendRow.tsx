"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type {
  DashboardAgingBucket,
  DashboardAgingBucketKey,
  DashboardMonthlyBillingCollectionPoint,
} from "../types";
import {
  formatPercent,
  formatPeso,
  formatPesoCompact,
} from "../utils/formatters";

interface DashboardAgingAndTrendRowProps {
  agingBuckets: DashboardAgingBucket[];
  billingVsCollections: DashboardMonthlyBillingCollectionPoint[];
}

const BUCKET_COLORS: Record<DashboardAgingBucketKey, string> = {
  current: "#64748b",
  days1To30: "#f59e0b",
  days31To60: "#f97316",
  days61To90: "#ea580c",
  over90: "#b91c1c",
};

const agingChartConfig = {
  amount: {
    label: "Open AR",
    color: "#4f46e5",
  },
} satisfies ChartConfig;

const monthlyChartConfig = {
  billedAmount: {
    label: "Billed",
    color: "#4f46e5",
  },
  collectedAmount: {
    label: "Collected",
    color: "#0d9488",
  },
} satisfies ChartConfig;

export function DashboardAgingAndTrendRow({
  agingBuckets,
  billingVsCollections,
}: DashboardAgingAndTrendRowProps) {
  const totalAging = agingBuckets.reduce(
    (sum, b) => sum + Math.max(0, b.amount),
    0,
  );

  const totalBilledSixMo = billingVsCollections.reduce(
    (sum, m) => sum + Math.max(0, m.billedAmount),
    0,
  );
  const totalCollectedSixMo = billingVsCollections.reduce(
    (sum, m) => sum + Math.max(0, m.collectedAmount),
    0,
  );
  const collectionPacePct =
    totalBilledSixMo > 0 ? (totalCollectedSixMo / totalBilledSixMo) * 100 : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* AR Aging by Bucket */}
      <Card className="gap-3 border-border/70 py-4 shadow-xs lg:col-span-5">
        <CardHeader className="px-5 pb-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <CardTitle className="text-sm font-semibold">
              AR aging by bucket
            </CardTitle>
            <span className="text-xs text-muted-foreground">
              5 standard buckets
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 px-5">
          {/* Segmented stacked progress bar */}
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
            {totalAging > 0 ? (
              agingBuckets.map((bucket) => {
                const val = Math.max(0, bucket.amount);
                if (val <= 0) return null;
                const pct = (val / totalAging) * 100;
                const color = BUCKET_COLORS[bucket.key] || "#64748b";
                return (
                  <div
                    key={bucket.key}
                    style={{ width: `${pct}%`, backgroundColor: color }}
                    className="h-full transition-all duration-300"
                    title={`${bucket.label}: ${formatPeso(val)} (${formatPercent(bucket.sharePct)})`}
                  />
                );
              })
            ) : (
              <div className="h-full w-full bg-muted" />
            )}
          </div>

          {totalAging <= 0 ? (
            <div className="flex h-[150px] items-center justify-center text-xs text-muted-foreground">
              No open receivables to age.
            </div>
          ) : (
            <ChartContainer
              config={agingChartConfig}
              className="h-[150px] w-full aspect-auto"
            >
              <BarChart
                data={agingBuckets}
                margin={{ top: 8, right: 6, left: 2, bottom: 2 }}
              >
                <CartesianGrid
                  vertical={false}
                  strokeDasharray="3 3"
                  className="stroke-border/60"
                />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={{ stroke: "hsl(var(--border))" }}
                  tickMargin={6}
                  fontSize={10}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatPesoCompact(Number(v))}
                  width={52}
                  fontSize={10}
                />
                <ChartTooltip
                  cursor={{ fill: "hsl(var(--muted) / 0.35)" }}
                  content={
                    <ChartTooltipContent
                      formatter={(value) => formatPeso(Number(value))}
                    />
                  }
                />
                <Bar dataKey="amount" radius={[5, 5, 0, 0]} maxBarSize={38}>
                  {agingBuckets.map((entry) => (
                    <Cell
                      key={entry.key}
                      fill={BUCKET_COLORS[entry.key] || "#64748b"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          )}

          {/* Detailed bucket table */}
          <div className="divide-y divide-border/60">
            {agingBuckets.map((bucket) => {
              const color = BUCKET_COLORS[bucket.key] || "#64748b";
              return (
                <div
                  key={bucket.key}
                  className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span className="font-medium text-foreground">
                      {bucket.label}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {bucket.invoiceCount.toLocaleString("en-PH")} item(s)
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 tabular-nums">
                    <span className="text-[11px] text-muted-foreground">
                      {formatPercent(bucket.sharePct)}
                    </span>
                    <span className="font-semibold text-foreground">
                      {formatPeso(bucket.amount)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Billing vs Collections by Month */}
      <Card className="gap-3 border-border/70 py-4 shadow-xs lg:col-span-7">
        <CardHeader className="px-5 pb-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <CardTitle className="text-sm font-semibold">
                Billing versus collections by month
              </CardTitle>
              <span className="text-xs text-muted-foreground">
                last 6 months
              </span>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span
                  className="h-2.5 w-2.5 rounded-xs"
                  style={{ backgroundColor: "#4f46e5" }}
                />
                Billed
              </span>
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span
                  className="h-2.5 w-2.5 rounded-xs"
                  style={{ backgroundColor: "#0d9488" }}
                />
                Collected
              </span>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 px-5 pt-1">
          {billingVsCollections.length === 0 ? (
            <div className="flex h-[270px] items-center justify-center text-xs text-muted-foreground">
              No monthly billing or collection history available.
            </div>
          ) : (
            <ChartContainer
              config={monthlyChartConfig}
              className="h-[270px] w-full aspect-auto"
            >
              <BarChart
                data={billingVsCollections}
                margin={{ top: 12, right: 12, left: 4, bottom: 4 }}
                barGap={4}
              >
                <CartesianGrid
                  vertical={false}
                  strokeDasharray="3 3"
                  className="stroke-border/60"
                />
                <XAxis
                  dataKey="monthLabel"
                  tickLine={false}
                  axisLine={{ stroke: "hsl(var(--border))" }}
                  tickMargin={8}
                  fontSize={11}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatPesoCompact(Number(v))}
                  width={56}
                  fontSize={11}
                />
                <ChartTooltip
                  cursor={{ fill: "hsl(var(--muted) / 0.35)" }}
                  content={
                    <ChartTooltipContent
                      formatter={(value, name) => (
                        <div className="flex min-w-[140px] items-center justify-between gap-3">
                          <span className="text-muted-foreground">
                            {name === "billedAmount" ? "Billed" : "Collected"}
                          </span>
                          <span className="font-semibold tabular-nums text-foreground">
                            {formatPeso(Number(value))}
                          </span>
                        </div>
                      )}
                    />
                  }
                />
                <Bar
                  dataKey="billedAmount"
                  name="billedAmount"
                  fill="var(--color-billedAmount)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={28}
                />
                <Bar
                  dataKey="collectedAmount"
                  name="collectedAmount"
                  fill="var(--color-collectedAmount)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={28}
                />
              </BarChart>
            </ChartContainer>
          )}

          {/* 6-Month Summary Footer */}
          <div className="grid grid-cols-3 gap-3 rounded-lg border border-border/60 bg-muted/30 px-3.5 py-2.5 text-xs">
            <div>
              <div className="text-[11px] text-muted-foreground">
                6-month net billed
              </div>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatPeso(totalBilledSixMo)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted-foreground">
                6-month collected
              </div>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatPeso(totalCollectedSixMo)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-muted-foreground">
                Collection pace
              </div>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {totalBilledSixMo > 0
                  ? formatPercent(collectionPacePct)
                  : "—"}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
