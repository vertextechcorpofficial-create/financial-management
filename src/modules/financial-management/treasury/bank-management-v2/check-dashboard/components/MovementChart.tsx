"use client";

import { Area, CartesianGrid, ComposedChart, Legend, Line, Tooltip, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartLegendContent, type ChartConfig } from "@/components/ui/chart";
import { formatCurrency, formatNumber } from "@/lib/utils";

import { CHART } from "../constants";
import type { MonthPoint } from "../types";

const config = {
  issuedValue: { label: "Issued value", color: CHART.issued },
  clearedValue: { label: "Cleared value", color: CHART.cleared },
} satisfies ChartConfig;

function axisMoney(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `₱${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `₱${Math.round(value / 1_000)}k`;
  return `₱${value}`;
}

function MovementTip({ active, payload }: { active?: boolean; payload?: { payload?: MonthPoint }[] }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-lg">
      <p className="mb-1 font-medium">{point.label}</p>
      <p className="flex justify-between gap-4">
        <span className="text-muted-foreground">Issued</span>
        <span className="tabular-nums">
          {formatNumber(point.issued)} · {formatCurrency(point.issuedValue)}
        </span>
      </p>
      <p className="flex justify-between gap-4">
        <span className="text-muted-foreground">Cleared</span>
        <span className="tabular-nums">
          {formatNumber(point.cleared)} · {formatCurrency(point.clearedValue)}
        </span>
      </p>
    </div>
  );
}

/**
 * Monthly movement: the filled area is the value of checks issued, the line is the value
 * that actually cleared. A gap between the two is money still sitting in the register.
 * Clicking a month filters the table to the checks of that month.
 */
export function MovementChart({ monthly, onPick }: { monthly: MonthPoint[]; onPick?: (month: string) => void }) {
  const handleClick = (state: unknown) => {
    const payload = (state as { activePayload?: { payload?: MonthPoint }[] } | null)?.activePayload?.[0]?.payload;
    if (payload && onPick) onPick(payload.month);
  };
  return (
    <ChartContainer config={config} className="aspect-auto h-full w-full">
      <ComposedChart data={monthly} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} onClick={handleClick} className="cursor-pointer">
        <CartesianGrid stroke={CHART.grid} strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 10 }}
          interval="preserveStartEnd"
          minTickGap={16}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 10 }}
          width={54}
          tickFormatter={(value) => axisMoney(Number(value))}
        />
        <Tooltip content={<MovementTip />} cursor={{ stroke: CHART.grid }} />
        <Legend content={<ChartLegendContent />} verticalAlign="top" height={28} />
        <Area
          type="monotone"
          dataKey="issuedValue"
          name="Issued value"
          stroke={CHART.issued}
          fill={CHART.issued}
          fillOpacity={0.16}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4 }}
        />
        <Line
          type="monotone"
          dataKey="clearedValue"
          name="Cleared value"
          stroke={CHART.cleared}
          strokeWidth={2}
          strokeDasharray="4 3"
          dot={false}
          activeDot={{ r: 4 }}
        />
      </ComposedChart>
    </ChartContainer>
  );
}
