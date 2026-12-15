"use client";

import * as React from "react";
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { BIR2307AtcBreakdown, BIR2307QuarterPoint } from "../types";
import { formatPeso, formatPesoCompact } from "../utils/formatters";

interface BIR2307ChartsRowProps {
  byQuarter: BIR2307QuarterPoint[];
  byAtc: BIR2307AtcBreakdown[];
}

const quarterChartConfig = {
  amount: {
    label: "Tax Withheld",
    color: "#4f46e5",
  },
} satisfies ChartConfig;

export function BIR2307ChartsRow({ byQuarter, byAtc }: BIR2307ChartsRowProps) {
  const maxAtcAmount = Math.max(...byAtc.map((a) => a.amount), 1);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* By quarter */}
      <Card className="border-border/70 shadow-xs">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">By quarter</CardTitle>
        </CardHeader>
        <CardContent className="pt-2">
          {byQuarter.length === 0 ? (
            <div className="flex h-[220px] items-center justify-center text-xs text-muted-foreground">
              No quarterly withholding tax data available.
            </div>
          ) : (
            <ChartContainer
              config={quarterChartConfig}
              className="h-[220px] w-full aspect-auto"
            >
              <BarChart
                data={byQuarter}
                margin={{ top: 24, right: 16, left: 4, bottom: 4 }}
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
                  tickMargin={8}
                  fontSize={11}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatPesoCompact(Number(v))}
                  width={54}
                  fontSize={11}
                />
                <ChartTooltip
                  cursor={{ fill: "hsl(var(--muted) / 0.4)" }}
                  content={
                    <ChartTooltipContent
                      formatter={(value) => formatPeso(Number(value))}
                    />
                  }
                />
                <Bar
                  dataKey="amount"
                  fill="var(--color-amount)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={72}
                >
                  <LabelList
                    dataKey="amount"
                    position="top"
                    formatter={(v: unknown) => formatPesoCompact(Number(v))}
                    className="fill-foreground text-[11px] font-semibold"
                  />
                </Bar>
              </BarChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      {/* By ATC */}
      <Card className="border-border/70 shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">By ATC</CardTitle>
        </CardHeader>
        <CardContent>
          {byAtc.length === 0 ? (
            <div className="flex h-[200px] items-center justify-center text-xs text-muted-foreground">
              No ATC breakdown available.
            </div>
          ) : (
            <div className="space-y-4">
              {byAtc.map((item) => {
                const widthPct = Math.max(
                  4,
                  Math.min(100, (item.amount / maxAtcAmount) * 100),
                );
                return (
                  <div
                    key={`${item.atc}-${item.rateLabel}`}
                    className="grid grid-cols-12 items-center gap-3 text-xs"
                  >
                    <div className="col-span-4 truncate font-medium text-foreground">
                      <span>{item.atc}</span>
                      {item.rateLabel ? (
                        <span className="text-muted-foreground">
                          {" "}
                          · {item.rateLabel}
                        </span>
                      ) : null}
                    </div>
                    <div className="col-span-5">
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          style={{ width: `${widthPct}%` }}
                          className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                        />
                      </div>
                    </div>
                    <div className="col-span-3 text-right font-semibold tabular-nums text-foreground">
                      {formatPeso(item.amount)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
