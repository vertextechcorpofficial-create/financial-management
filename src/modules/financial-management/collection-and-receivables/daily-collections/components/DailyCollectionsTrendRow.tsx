"use client";

import * as React from "react";
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type {
  DailyCollectionsTrendPoint,
  PaymentChannelItem,
} from "../types";
import {
  formatDateMMDDYYYY,
  formatPeso,
  formatPesoCompact,
} from "../utils/formatters";

interface DailyCollectionsTrendRowProps {
  last14Days: DailyCollectionsTrendPoint[];
  byPaymentChannel: PaymentChannelItem[];
  onSelectDate: (isoDate: string) => void;
}

const trendChartConfig = {
  totalSettled: {
    label: "Total Settled",
    color: "#0d9488",
  },
} satisfies ChartConfig;

export function DailyCollectionsTrendRow({
  last14Days,
  byPaymentChannel,
  onSelectDate,
}: DailyCollectionsTrendRowProps) {
  const channelTotal = byPaymentChannel.reduce(
    (sum, item) => sum + Math.max(0, item.amount),
    0,
  );

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Last 14 days */}
      <Card className="border-border/70 shadow-xs lg:col-span-7">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <CardTitle className="text-sm font-semibold">Last 14 days</CardTitle>
            <span className="text-xs text-muted-foreground">
              cash + CWT · selected day highlighted
            </span>
          </div>
        </CardHeader>
        <CardContent className="pt-2">
          {last14Days.length === 0 ? (
            <div className="flex h-[240px] items-center justify-center text-xs text-muted-foreground">
              No 14-day collection history available.
            </div>
          ) : (
            <ChartContainer
              config={trendChartConfig}
              className="h-[240px] w-full aspect-auto"
            >
              <BarChart
                data={last14Days}
                margin={{ top: 12, right: 8, left: 4, bottom: 4 }}
              >
                <CartesianGrid
                  vertical={false}
                  strokeDasharray="3 3"
                  className="stroke-border/60"
                />
                <XAxis
                  dataKey="dayLabel"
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
                  cursor={{ fill: "hsl(var(--muted) / 0.35)" }}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_label, payload) => {
                        const first = payload?.[0]?.payload as
                          | DailyCollectionsTrendPoint
                          | undefined;
                        return first?.date
                          ? formatDateMMDDYYYY(first.date)
                          : String(_label ?? "");
                      }}
                      formatter={(value) => formatPeso(Number(value))}
                    />
                  }
                />
                <Bar
                  dataKey="totalSettled"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={32}
                  className="cursor-pointer"
                  onClick={(entry) => {
                    const point = entry as unknown as DailyCollectionsTrendPoint;
                    if (point?.date) {
                      onSelectDate(point.date);
                    }
                  }}
                >
                  {last14Days.map((entry) => (
                    <Cell
                      key={entry.date || entry.dayLabel}
                      fill={entry.isSelected ? "#0d9488" : "#86d9c7"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      {/* By payment channel */}
      <Card className="border-border/70 shadow-xs lg:col-span-5">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">
            By payment channel
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="divide-y divide-border/60">
            {byPaymentChannel.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: item.color }}
                  />
                  <span className="font-medium text-foreground">
                    {item.label}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {item.receiptCount} receipt(s)
                  </span>
                </div>
                <span className="font-semibold tabular-nums text-foreground">
                  {formatPeso(item.amount)}
                </span>
              </div>
            ))}
          </div>

          {/* Segmented progress bar */}
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
            {channelTotal > 0 ? (
              byPaymentChannel.map((item) => {
                if (item.amount <= 0) return null;
                const pct = (item.amount / channelTotal) * 100;
                return (
                  <div
                    key={item.key}
                    style={{ width: `${pct}%`, backgroundColor: item.color }}
                    className="h-full transition-all duration-300"
                    title={`${item.label}: ${formatPeso(item.amount)}`}
                  />
                );
              })
            ) : (
              <div className="h-full w-full bg-muted" />
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
