"use client";

import { Cell, Pie, PieChart, Tooltip } from "recharts";

import { ChartContainer } from "@/components/ui/chart";
import { cn, formatCurrency, formatNumber } from "@/lib/utils";

import { CHART, sliceColor } from "../constants";
import type { StatusSlice } from "../types";

/**
 * Status mix as a ring. Colour separates the slices, but the legend underneath repeats
 * every status with its count, share and value, and those rows are the real control: a
 * click there filters the table, so a reader who cannot separate the hues loses nothing.
 */
export function StatusDonut({
  slices,
  selected,
  onSelect,
}: {
  slices: StatusSlice[];
  selected?: string;
  onSelect: (status: string) => void;
}) {
  return (
    <div className="relative h-full w-full">
      <ChartContainer config={{}} className="aspect-auto h-full w-full">
        <PieChart>
          <Tooltip
            content={({ active, payload }) => {
              const slice = payload?.[0]?.payload as StatusSlice | undefined;
              if (!active || !slice) return null;
              return (
                <div className="rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg">
                  <p className="font-medium">{slice.label}</p>
                  <p className="tabular-nums text-muted-foreground">
                    {formatNumber(slice.count)} checks · {formatCurrency(slice.value)}
                  </p>
                </div>
              );
            }}
          />
          <Pie
            data={slices}
            dataKey="count"
            nameKey="label"
            innerRadius="62%"
            outerRadius="90%"
            strokeWidth={2}
            stroke={CHART.grid}
            paddingAngle={1}
            cursor="pointer"
            onClick={(_: unknown, index: number) => {
              const slice = slices[index];
              if (slice) onSelect(slice.status);
            }}
          >
            {slices.map((slice) => (
              <Cell
                key={slice.status}
                fill={sliceColor(slice.status)}
                opacity={selected && selected !== slice.status ? 0.35 : 1}
              />
            ))}
          </Pie>
        </PieChart>
      </ChartContainer>
    </div>
  );
}

export function StatusLegend({
  slices,
  total,
  selected,
  onSelect,
}: {
  slices: StatusSlice[];
  total: number;
  selected?: string;
  onSelect: (status: string) => void;
}) {
  return (
    <ul className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
      {slices.map((slice) => {
        const share = total > 0 ? Math.round((slice.count / total) * 100) : 0;
        const active = selected === slice.status;
        return (
          <li key={slice.status}>
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(slice.status)}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-md px-1.5 py-1 text-left text-xs hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active && "bg-muted",
              )}
              title={`Show ${slice.label} checks in the table`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: sliceColor(slice.status) }} aria-hidden="true" />
                <span className="truncate">{slice.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatNumber(slice.count)} · {share}%
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
