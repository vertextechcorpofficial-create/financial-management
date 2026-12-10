"use client";

import React, { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { MonthlyDepreciationPoint } from "../types";

const CLASS_PALETTE = [
  "#1d74d8", // Blue
  "#ec7036", // Orange
  "#00a884", // Emerald / Teal
  "#e6a400", // Amber
  "#7c3aed", // Violet
  "#db2777", // Pink
  "#0284c7", // Sky
  "#65a30d", // Lime
];

function formatCompact(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(val >= 10_000_000 ? 0 : 1)}M`;
  if (val >= 1_000) return `${Math.round(val / 1_000)}K`;
  return String(Math.round(val));
}

function formatPhp(val: number): string {
  return `₱${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface MonthlyDepreciationChartProps {
  data: MonthlyDepreciationPoint[];
  classKeys: string[];
}

interface ChartRow {
  ym: string;
  monthLabel: string;
  yearLabel?: string;
  fullLabel: string;
  isForecast: boolean;
  total: number;
  [key: string]: string | number | boolean | undefined;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ChartRow }>;
  classKeys: string[];
  colorMap: Record<string, string>;
}

function MonthlyDepTooltip({ active, payload, classKeys, colorMap }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  const nonZeroClasses = classKeys.filter((k) => Number(row[k] || 0) > 0);

  return (
    <div className="rounded-lg border bg-popover px-3.5 py-2.5 text-xs shadow-lg min-w-[210px]">
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="font-semibold text-foreground">{row.fullLabel}</span>
        {row.isForecast && (
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
            Forecast
          </span>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-4 pb-1 border-b border-border/60">
          <span className="font-mono font-bold text-foreground">{formatPhp(row.total)}</span>
          <span className="text-muted-foreground">Total</span>
        </div>
        {nonZeroClasses.map((cls) => (
          <div key={cls} className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span
                className="h-0.5 w-2.5 rounded-full shrink-0"
                style={{ backgroundColor: colorMap[cls] }}
              />
              <span className="font-mono font-semibold text-foreground">
                {formatPhp(Number(row[cls] || 0))}
              </span>
            </div>
            <span className="text-muted-foreground truncate max-w-[140px]">{cls}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface CustomXAxisTickProps {
  x?: number;
  y?: number;
  payload?: { value: string };
  rowByYm: Map<string, ChartRow>;
}

function CustomXAxisTick({ x = 0, y = 0, payload, rowByYm }: CustomXAxisTickProps) {
  const row = payload?.value ? rowByYm.get(payload.value) : undefined;
  if (!row) return null;
  return (
    <g transform={`translate(${x},${y})`}>
      <text
        x={0}
        y={0}
        dy={12}
        textAnchor="middle"
        fill="currentColor"
        className="fill-muted-foreground text-[11px]"
      >
        {row.monthLabel}
      </text>
      {row.yearLabel && (
        <text
          x={0}
          y={0}
          dy={25}
          textAnchor="middle"
          fill="currentColor"
          className="fill-muted-foreground text-[10px]"
        >
          {row.yearLabel}
        </text>
      )}
    </g>
  );
}

export default function MonthlyDepreciationChart({
  data,
  classKeys,
}: MonthlyDepreciationChartProps) {
  const colorMap = useMemo(() => {
    const map: Record<string, string> = {};
    classKeys.forEach((cls, idx) => {
      map[cls] = CLASS_PALETTE[idx % CLASS_PALETTE.length];
    });
    return map;
  }, [classKeys]);

  const chartRows: ChartRow[] = useMemo(
    () =>
      data.map((pt) => {
        const row: ChartRow = {
          ym: pt.ym,
          monthLabel: pt.monthLabel,
          yearLabel: pt.yearLabel,
          fullLabel: pt.fullLabel,
          isForecast: pt.isForecast,
          total: pt.total,
        };
        classKeys.forEach((cls) => {
          row[cls] = pt.byClass[cls] || 0;
        });
        return row;
      }),
    [data, classKeys]
  );

  const rowByYm = useMemo(() => new Map(chartRows.map((r) => [r.ym, r])), [chartRows]);

  const firstForecastYm = chartRows.find((r) => r.isForecast)?.ym;
  const lastForecastYm = chartRows[chartRows.length - 1]?.ym;
  const hasAnyData = chartRows.some((r) => r.total > 0);

  return (
    <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-4">
      <div className="space-y-1">
        <h2 className="text-sm font-bold text-foreground">
          Monthly depreciation by asset class
        </h2>
        <p className="text-xs text-muted-foreground">
          Last 12 months actual, next 6 months forecast from current schedules (no new purchases) · ₱
        </p>
      </div>

      {classKeys.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          {classKeys.map((cls) => (
            <div key={cls} className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-[3px] shrink-0"
                style={{ backgroundColor: colorMap[cls] }}
              />
              <span>{cls}</span>
            </div>
          ))}
        </div>
      )}

      {!hasAnyData ? (
        <div className="h-[240px] flex items-center justify-center text-xs text-muted-foreground">
          No scheduled depreciation data available for active depreciable assets.
        </div>
      ) : (
        <div className="w-full h-[270px] relative">
          {/* Subtle Actual / Forecast indicator above the divider */}
          <div className="flex justify-end pr-[26%] text-[11px] text-muted-foreground mb-1 gap-3 select-none">
            <span>&larr; Actual</span>
            <span className="text-border">|</span>
            <span>Forecast &rarr;</span>
          </div>

          <ResponsiveContainer width="100%" height={245}>
            <BarChart
              data={chartRows}
              margin={{ top: 8, right: 12, left: 4, bottom: 18 }}
              barCategoryGap="26%"
            >
              <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border/60" />
              {firstForecastYm && lastForecastYm && (
                <ReferenceArea
                  x1={firstForecastYm}
                  x2={lastForecastYm}
                  fill="#94a3b8"
                  fillOpacity={0.12}
                  ifOverflow="extendDomain"
                />
              )}
              {firstForecastYm && (
                <ReferenceLine
                  x={firstForecastYm}
                  stroke="#cbd5e1"
                  strokeDasharray="3 3"
                />
              )}
              <XAxis
                dataKey="ym"
                axisLine={{ className: "stroke-border" }}
                tickLine={false}
                interval={0}
                tick={<CustomXAxisTick rowByYm={rowByYm} />}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => formatCompact(Number(v))}
                className="text-[11px] fill-muted-foreground"
                width={44}
              />
              <Tooltip
                cursor={{ fill: "rgba(148, 163, 184, 0.14)" }}
                content={<MonthlyDepTooltip classKeys={classKeys} colorMap={colorMap} />}
              />
              {classKeys.map((cls, idx) => {
                const isTop = idx === classKeys.length - 1;
                return (
                  <Bar
                    key={cls}
                    dataKey={cls}
                    stackId="dep"
                    fill={colorMap[cls]}
                    radius={isTop ? [3, 3, 0, 0] : [0, 0, 0, 0]}
                    isAnimationActive={false}
                  >
                    {chartRows.map((entry) => (
                      <Cell
                        key={`${cls}-${entry.ym}`}
                        fill={colorMap[cls]}
                        fillOpacity={entry.isForecast ? 0.45 : 1}
                      />
                    ))}
                  </Bar>
                );
              })}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
