"use client";

import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ClassFinancialBreakdown } from "../types";

function formatCompact(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${Math.round(val / 1_000)}K`;
  return val.toFixed(0);
}

function formatPhp(val: number): string {
  return `₱${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface CarryingTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ClassFinancialBreakdown }>;
}

function CarryingAmountTooltip({ active, payload }: CarryingTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-lg border bg-popover px-3.5 py-2.5 text-xs shadow-lg min-w-[200px] space-y-1.5">
      <div className="font-semibold text-foreground">{row.className}</div>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <span className="h-0.5 w-2.5 rounded-full bg-[#1d74d8]" />
          <span className="font-mono font-bold text-foreground">
            {formatPhp(row.carryingAmount)}
          </span>
        </div>
        <span className="text-muted-foreground">Carrying amount</span>
      </div>
      <div className="flex items-center justify-between gap-4 pl-4">
        <span className="font-mono font-semibold text-foreground">{row.assetsInUse}</span>
        <span className="text-muted-foreground">Assets in use</span>
      </div>
    </div>
  );
}

function CostRemainingTooltip({ active, payload }: CarryingTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-lg border bg-popover px-3.5 py-2.5 text-xs shadow-lg min-w-[250px] space-y-1.5">
      <div className="font-semibold text-foreground mb-1">{row.className}</div>
      <div className="flex items-center justify-between gap-4 pb-1 border-b border-border/60">
        <span className="font-mono font-bold text-foreground">
          {formatPhp(row.costValuation)}
        </span>
        <span className="text-muted-foreground">Cost / valuation</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <span className="h-0.5 w-2.5 rounded-full bg-[#1d74d8]" />
          <span className="font-mono font-semibold text-foreground">
            {formatPhp(row.carryingAmount)} · {row.remainingPct}%
          </span>
        </div>
        <span className="text-muted-foreground">Carrying amount</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <span className="h-0.5 w-2.5 rounded-full bg-[#ec7036]" />
          <span className="font-mono font-semibold text-foreground">
            {formatPhp(row.accumulatedDepreciation)} · {row.depreciatedPct}%
          </span>
        </div>
        <span className="text-muted-foreground">Accumulated depreciation</span>
      </div>
      {row.accumulatedImpairment > 0 && (
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="h-0.5 w-2.5 rounded-full bg-[#00a884]" />
            <span className="font-mono font-semibold text-foreground">
              {formatPhp(row.accumulatedImpairment)} · {row.impairedPct}%
            </span>
          </div>
          <span className="text-muted-foreground">Accumulated impairment</span>
        </div>
      )}
    </div>
  );
}

interface CarryingAndCostRemainingChartsProps {
  asOfDate: string;
  data: ClassFinancialBreakdown[];
}

export default function CarryingAndCostRemainingCharts({
  asOfDate,
  data,
}: CarryingAndCostRemainingChartsProps) {
  const chartHeight = Math.max(190, Math.min(340, data.length * 46 + 44));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Left: Carrying amount by asset class */}
      <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-4">
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-foreground">
            Carrying amount by asset class
          </h2>
          <p className="text-xs text-muted-foreground">
            As at {asOfDate} · assets in use · ₱
          </p>
        </div>

        {data.length === 0 ? (
          <div className="h-[190px] flex items-center justify-center text-xs text-muted-foreground">
            No asset classes configured in Settings yet.
          </div>
        ) : (
          <div style={{ height: chartHeight }} className="w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data}
                layout="vertical"
                margin={{ top: 4, right: 48, left: 8, bottom: 4 }}
                barCategoryGap="24%"
              >
                <CartesianGrid horizontal={false} strokeDasharray="3 3" className="stroke-border/60" />
                <XAxis
                  type="number"
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => formatCompact(Number(v))}
                  className="text-[11px] fill-muted-foreground"
                />
                <YAxis
                  type="category"
                  dataKey="className"
                  axisLine={{ className: "stroke-border" }}
                  tickLine={false}
                  width={135}
                  className="text-[11px] fill-foreground"
                />
                <Tooltip
                  cursor={{ fill: "rgba(148, 163, 184, 0.14)" }}
                  content={<CarryingAmountTooltip />}
                />
                <Bar
                  dataKey="carryingAmount"
                  fill="#1d74d8"
                  radius={[0, 4, 4, 0]}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="carryingAmount"
                    position="right"
                    formatter={(v: unknown) => formatCompact(Number(v || 0))}
                    className="fill-foreground text-[11px] font-semibold font-mono"
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Right: Share of cost remaining by asset class */}
      <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-4">
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-foreground">
            Share of cost remaining by asset class
          </h2>
          <p className="text-xs text-muted-foreground">
            Carrying amount ÷ cost for assets in use; the rest has been depreciated or impaired. End label = % remaining
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#1d74d8]" />
            <span>Carrying amount</span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#ec7036]" />
            <span>Accumulated depreciation</span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#00a884]" />
            <span>Accumulated impairment</span>
          </div>
        </div>

        {data.length === 0 ? (
          <div className="h-[190px] flex items-center justify-center text-xs text-muted-foreground">
            No asset classes configured in Settings yet.
          </div>
        ) : (
          <div style={{ height: chartHeight }} className="w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data}
                layout="vertical"
                margin={{ top: 4, right: 44, left: 8, bottom: 4 }}
                barCategoryGap="24%"
              >
                <CartesianGrid horizontal={false} strokeDasharray="3 3" className="stroke-border/60" />
                <XAxis
                  type="number"
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${v}%`}
                  className="text-[11px] fill-muted-foreground"
                />
                <YAxis
                  type="category"
                  dataKey="className"
                  axisLine={{ className: "stroke-border" }}
                  tickLine={false}
                  width={135}
                  className="text-[11px] fill-foreground"
                />
                <Tooltip
                  cursor={{ fill: "rgba(148, 163, 184, 0.14)" }}
                  content={<CostRemainingTooltip />}
                />
                <Bar
                  dataKey="remainingPct"
                  stackId="share"
                  fill="#1d74d8"
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="depreciatedPct"
                  stackId="share"
                  fill="#ec7036"
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="impairedPct"
                  stackId="share"
                  fill="#00a884"
                  radius={[0, 4, 4, 0]}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="remainingPct"
                    position="right"
                    formatter={(v: unknown) => `${Number(v || 0)}%`}
                    className="fill-foreground text-[11px] font-semibold font-mono"
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
