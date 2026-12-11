"use client";

import { CartesianGrid, ReferenceLine, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";

import { ChartContainer } from "@/components/ui/chart";
import { formatCurrency } from "@/lib/utils";

import { CHART } from "../constants";
import type { ScatterPoint } from "../types";

function axisMoney(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `₱${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `₱${Math.round(value / 1_000)}k`;
  return `₱${value}`;
}

function CheckTip({ active, payload }: { active?: boolean; payload?: { payload?: ScatterPoint }[] }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="max-w-[220px] rounded-lg border border-border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-lg">
      <p className="font-medium">
        Check {point.checkNo} · {point.days} d
      </p>
      <p className="truncate text-muted-foreground">{point.payee ?? "Unknown"}</p>
      <p className="truncate text-muted-foreground">{point.bank}</p>
      <p className="tabular-nums">{formatCurrency(point.amount)}</p>
      <p className="mt-1 text-[10px] text-muted-foreground">Click to filter the table to this check</p>
    </div>
  );
}

/**
 * One dot per cleared check: days from release or deposit on the x axis, amount on the y.
 * Slow and large sits top right, which is where a register needs watching. The dashed
 * line is the period mean, so a dot reads as faster or slower than usual.
 */
export function ClearingScatter({
  points,
  average,
  onPick,
}: {
  points: ScatterPoint[];
  average: number | null;
  onPick: (checkNo: string) => void;
}) {
  const meanLabel = average !== null ? `Period mean ${average} d` : "Period mean";
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <ChartContainer config={{}} className="aspect-auto min-h-0 w-full flex-1">
        <ScatterChart margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
          <CartesianGrid stroke={CHART.grid} strokeDasharray="3 3" />
          <XAxis
            type="number"
            dataKey="days"
            name="Days to clear"
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 10 }}
            tickCount={5}
            allowDecimals={false}
            label={{ value: "Days to clear", position: "insideBottom", offset: -10, fontSize: 10, fill: CHART.axis }}
          />
          <YAxis
            type="number"
            dataKey="amount"
            name="Amount"
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 10 }}
            width={54}
            tickFormatter={(value) => axisMoney(Number(value))}
          />
          <Tooltip content={<CheckTip />} cursor={{ stroke: CHART.grid, strokeDasharray: "3 3" }} />
          {average !== null ? (
            <ReferenceLine
              x={average}
              stroke={CHART.cleared}
              strokeDasharray="4 3"
              label={{ value: `mean ${average} d`, position: "insideTopRight", fontSize: 10, fill: CHART.axis }}
            />
          ) : null}
          <Scatter
            data={points}
            fill={CHART.issued}
            fillOpacity={0.7}
            cursor="pointer"
            onClick={(_: unknown, index: number) => {
              const point = points[index];
              if (point) onPick(point.checkNo);
            }}
          />
        </ScatterChart>
      </ChartContainer>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-0.5 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ backgroundColor: CHART.issued }} aria-hidden="true" />
          One check, amount up the side
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 border-t border-dashed" style={{ borderColor: CHART.cleared }} aria-hidden="true" />
          {meanLabel}
        </span>
        <span>
          {points.length} cleared {points.length === 1 ? "check" : "checks"}, click a dot to filter the table
        </span>
      </div>
    </div>
  );
}
