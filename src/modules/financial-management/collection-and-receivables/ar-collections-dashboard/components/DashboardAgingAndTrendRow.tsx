"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, Clock3, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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

const BUCKET_META: Record<
  DashboardAgingBucketKey,
  {
    solid: string;
    gradId: string;
    stopTop: string;
    stopBottom: string;
    pillClass: string;
  }
> = {
  current: {
    solid: "#64748b",
    gradId: "arAgingCurrentGrad",
    stopTop: "#64748b",
    stopBottom: "#94a3b8",
    pillClass:
      "border-slate-500/25 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  },
  days1To30: {
    solid: "#f59e0b",
    gradId: "arAging1To30Grad",
    stopTop: "#f59e0b",
    stopBottom: "#fbbf24",
    pillClass:
      "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  days31To60: {
    solid: "#f97316",
    gradId: "arAging31To60Grad",
    stopTop: "#f97316",
    stopBottom: "#fb923c",
    pillClass:
      "border-orange-500/25 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  },
  days61To90: {
    solid: "#ea580c",
    gradId: "arAging61To90Grad",
    stopTop: "#ea580c",
    stopBottom: "#f97316",
    pillClass:
      "border-orange-600/30 bg-orange-600/10 text-orange-800 dark:text-orange-300",
  },
  over90: {
    solid: "#dc2626",
    gradId: "arAgingOver90Grad",
    stopTop: "#b91c1c",
    stopBottom: "#ef4444",
    pillClass:
      "border-rose-600/30 bg-rose-600/10 text-rose-700 dark:text-rose-300",
  },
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
  const [hoveredBucket, setHoveredBucket] =
    React.useState<DashboardAgingBucketKey | null>(null);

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
  const netGapSixMo = Math.max(0, totalBilledSixMo - totalCollectedSixMo);
  const collectionPacePct =
    totalBilledSixMo > 0 ? (totalCollectedSixMo / totalBilledSixMo) * 100 : 0;

  const paceBadgeClass =
    collectionPacePct >= 80
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : collectionPacePct >= 50
        ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
        : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300";

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* AR Aging by Bucket */}
      <Card className="gap-3.5 border-border/70 bg-gradient-to-b from-card to-muted/[0.12] py-4 shadow-xs lg:col-span-5">
        <CardHeader className="px-5 pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/12 text-amber-700 ring-1 ring-amber-500/20 dark:text-amber-300">
                <Clock3 className="h-3.5 w-3.5" />
              </span>
              <div>
                <CardTitle className="text-sm font-bold">
                  AR aging by bucket
                </CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  5 standard buckets · hover to inspect
                </p>
              </div>
            </div>
            <Badge
              variant="outline"
              className="h-5 border-border/80 bg-background/80 px-2 text-[11px] font-semibold tabular-nums"
            >
              {formatPesoCompact(totalAging)} total
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-3.5 px-5">
          {/* Interactive Segmented Multi-Bucket Bar */}
          <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted p-0.5 ring-1 ring-inset ring-border/60">
            {totalAging > 0 ? (
              agingBuckets.map((bucket) => {
                const val = Math.max(0, bucket.amount);
                if (val <= 0) return null;
                const pct = Math.max(1.2, (val / totalAging) * 100);
                const meta = BUCKET_META[bucket.key] || BUCKET_META.current;
                const isDimmed =
                  hoveredBucket !== null && hoveredBucket !== bucket.key;
                return (
                  <div
                    key={bucket.key}
                    onMouseEnter={() => setHoveredBucket(bucket.key)}
                    onMouseLeave={() => setHoveredBucket(null)}
                    style={{
                      width: `${pct}%`,
                      backgroundColor: meta.solid,
                      opacity: isDimmed ? 0.35 : 1,
                    }}
                    className="h-full cursor-pointer rounded-full transition-all duration-200"
                    title={`${bucket.label}: ${formatPeso(val)} (${formatPercent(bucket.sharePct)})`}
                  />
                );
              })
            ) : (
              <div className="h-full w-full rounded-full bg-muted" />
            )}
          </div>

          {/* Gradient Recharts Bar Chart */}
          {totalAging <= 0 ? (
            <div className="flex h-[156px] items-center justify-center rounded-xl border border-dashed border-border/70 text-xs text-muted-foreground">
              No open receivables to age.
            </div>
          ) : (
            <div className="rounded-xl border border-border/50 bg-background/60 p-2.5">
              <ChartContainer
                config={agingChartConfig}
                className="h-[156px] w-full aspect-auto"
              >
                <BarChart
                  data={agingBuckets}
                  margin={{ top: 18, right: 8, left: 2, bottom: 2 }}
                >
                  <defs>
                    {Object.values(BUCKET_META).map((meta) => (
                      <linearGradient
                        key={meta.gradId}
                        id={meta.gradId}
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor={meta.stopTop}
                          stopOpacity={0.95}
                        />
                        <stop
                          offset="100%"
                          stopColor={meta.stopBottom}
                          stopOpacity={0.72}
                        />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid
                    vertical={false}
                    strokeDasharray="3 3"
                    className="stroke-border/50"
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
                  <Bar
                    dataKey="amount"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={40}
                    onMouseLeave={() => setHoveredBucket(null)}
                  >
                    {agingBuckets.map((entry) => {
                      const meta =
                        BUCKET_META[entry.key] || BUCKET_META.current;
                      const isDimmed =
                        hoveredBucket !== null && hoveredBucket !== entry.key;
                      return (
                        <Cell
                          key={entry.key}
                          fill={`url(#${meta.gradId})`}
                          fillOpacity={isDimmed ? 0.35 : 1}
                          onMouseEnter={() => setHoveredBucket(entry.key)}
                          className="cursor-pointer transition-opacity duration-200"
                        />
                      );
                    })}
                    <LabelList
                      dataKey="amount"
                      position="top"
                      formatter={(v: unknown) => {
                        const n = Number(v);
                        return n > 0 ? formatPesoCompact(n) : "";
                      }}
                      className="fill-muted-foreground text-[9.5px] font-semibold"
                    />
                  </Bar>
                </BarChart>
              </ChartContainer>
            </div>
          )}

          {/* Hover-Synced Bucket Tiles */}
          <div className="space-y-1">
            {agingBuckets.map((bucket) => {
              const meta = BUCKET_META[bucket.key] || BUCKET_META.current;
              const isHighlighted = hoveredBucket === bucket.key;
              return (
                <div
                  key={bucket.key}
                  onMouseEnter={() => setHoveredBucket(bucket.key)}
                  onMouseLeave={() => setHoveredBucket(null)}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-all duration-150 ${
                    isHighlighted
                      ? "border-border bg-accent/70 shadow-2xs"
                      : "border-transparent hover:border-border/50 hover:bg-muted/40"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-background"
                      style={{ backgroundColor: meta.solid }}
                    />
                    <span className="truncate font-semibold text-foreground">
                      {bucket.label}
                    </span>
                    <span className="rounded bg-muted px-1.5 py-0.2 text-[10px] font-medium tabular-nums text-muted-foreground">
                      {bucket.invoiceCount.toLocaleString("en-PH")}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5 tabular-nums">
                    <Badge
                      variant="outline"
                      className={`h-4.5 px-1.5 text-[10px] font-semibold ${meta.pillClass}`}
                    >
                      {formatPercent(bucket.sharePct)}
                    </Badge>
                    <span className="min-w-[104px] text-right font-bold text-foreground">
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
      <Card className="gap-3.5 border-border/70 bg-gradient-to-b from-card to-muted/[0.12] py-4 shadow-xs lg:col-span-7">
        <CardHeader className="px-5 pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/12 text-indigo-700 ring-1 ring-indigo-500/20 dark:text-indigo-300">
                <BarChart3 className="h-3.5 w-3.5" />
              </span>
              <div>
                <CardTitle className="text-sm font-bold">
                  Billing versus collections by month
                </CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  Trailing 6-month net billings vs. posted cash &amp; CWT
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background/80 px-2 py-0.5 text-[11px] font-medium text-foreground">
                <span className="h-2 w-2 rounded-xs bg-indigo-600" />
                Billed
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background/80 px-2 py-0.5 text-[11px] font-medium text-foreground">
                <span className="h-2 w-2 rounded-xs bg-teal-600" />
                Collected
              </span>
              {totalBilledSixMo > 0 ? (
                <Badge
                  variant="outline"
                  className={`h-5 gap-1 px-2 text-[11px] font-semibold tabular-nums ${paceBadgeClass}`}
                >
                  <TrendingUp className="h-3 w-3" />
                  {formatPercent(collectionPacePct)} pace
                </Badge>
              ) : null}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 px-5 pt-1">
          {billingVsCollections.length === 0 ? (
            <div className="flex h-[272px] items-center justify-center rounded-xl border border-dashed border-border/70 text-xs text-muted-foreground">
              No monthly billing or collection history available.
            </div>
          ) : (
            <div className="rounded-xl border border-border/50 bg-background/60 p-3">
              <ChartContainer
                config={monthlyChartConfig}
                className="h-[264px] w-full aspect-auto"
              >
                <BarChart
                  data={billingVsCollections}
                  margin={{ top: 14, right: 12, left: 4, bottom: 4 }}
                  barGap={5}
                >
                  <defs>
                    <linearGradient
                      id="arMonthlyBilledGrad"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="0%" stopColor="#4f46e5" stopOpacity={0.96} />
                      <stop
                        offset="100%"
                        stopColor="#818cf8"
                        stopOpacity={0.72}
                      />
                    </linearGradient>
                    <linearGradient
                      id="arMonthlyCollectedGrad"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="0%" stopColor="#0d9488" stopOpacity={0.96} />
                      <stop
                        offset="100%"
                        stopColor="#2dd4bf"
                        stopOpacity={0.72}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    vertical={false}
                    strokeDasharray="3 3"
                    className="stroke-border/50"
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
                    width={58}
                    fontSize={11}
                  />
                  <ChartTooltip
                    cursor={{ fill: "hsl(var(--muted) / 0.35)" }}
                    content={
                      <ChartTooltipContent
                        formatter={(value, name) => (
                          <div className="flex min-w-[148px] items-center justify-between gap-3">
                            <span className="text-muted-foreground">
                              {name === "billedAmount" ? "Billed" : "Collected"}
                            </span>
                            <span className="font-bold tabular-nums text-foreground">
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
                    fill="url(#arMonthlyBilledGrad)"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="collectedAmount"
                    name="collectedAmount"
                    fill="url(#arMonthlyCollectedGrad)"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={28}
                  />
                </BarChart>
              </ChartContainer>
            </div>
          )}

          {/* Accented 3-Column Summary Strip */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border/60 border-l-[3px] border-l-indigo-500 bg-background/80 px-3.5 py-2.5 shadow-2xs">
              <div className="text-[10.5px] font-semibold tracking-wide uppercase text-muted-foreground">
                6-month net billed
              </div>
              <div className="mt-0.5 text-sm font-extrabold tabular-nums text-foreground">
                {formatPeso(totalBilledSixMo)}
              </div>
            </div>

            <div className="rounded-xl border border-border/60 border-l-[3px] border-l-teal-500 bg-background/80 px-3.5 py-2.5 shadow-2xs">
              <div className="text-[10.5px] font-semibold tracking-wide uppercase text-muted-foreground">
                6-month collected
              </div>
              <div className="mt-0.5 text-sm font-extrabold tabular-nums text-foreground">
                {formatPeso(totalCollectedSixMo)}
              </div>
            </div>

            <div className="rounded-xl border border-border/60 border-l-[3px] border-l-amber-500 bg-background/80 px-3.5 py-2.5 shadow-2xs">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10.5px] font-semibold tracking-wide uppercase text-muted-foreground">
                  Collection pace
                </span>
                {netGapSixMo > 0 ? (
                  <span className="text-[10px] tabular-nums text-muted-foreground">
                    {formatPesoCompact(netGapSixMo)} gap
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 text-sm font-extrabold tabular-nums text-foreground">
                {totalBilledSixMo > 0 ? formatPercent(collectionPacePct) : "—"}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
