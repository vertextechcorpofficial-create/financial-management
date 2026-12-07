"use client";

import React, { useMemo, useState } from "react";
import { useCashFlowStudio } from "../../../providers/CashFlowStudioProvider";
import { formatPHP } from "../../../utils/cfs-format";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function formatShortPHP(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? "−" : "";
  if (abs >= 1_000_000_000) return `${sign}₱${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}₱${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}₱${(abs / 1_000).toFixed(1)}K`;
  return `${sign}₱${abs.toFixed(0)}`;
}

function computeNiceScale(rawMin: number, rawMax: number, targetTicks = 4) {
  const minVal = Math.min(rawMin, 0);
  const maxVal = Math.max(rawMax, 0);
  const rawSpan = maxVal - minVal || 10_000;
  const roughStep = rawSpan / targetTicks;
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const residual = roughStep / magnitude;

  let niceStep: number;
  if (residual <= 1) niceStep = 1 * magnitude;
  else if (residual <= 2) niceStep = 2 * magnitude;
  else if (residual <= 2.5) niceStep = 2.5 * magnitude;
  else if (residual <= 5) niceStep = 5 * magnitude;
  else niceStep = 10 * magnitude;

  const niceMin = Math.floor(minVal / niceStep) * niceStep;
  const niceMax = Math.ceil(maxVal / niceStep) * niceStep;

  const ticks: number[] = [];
  for (let v = niceMin; v <= niceMax + niceStep * 0.01; v += niceStep) {
    ticks.push(Math.abs(v) < niceStep * 0.001 ? 0 : v);
  }
  return { minVal: niceMin, maxVal: niceMax, ticks };
}

interface TrendRow {
  period: string;
  operating: number;
  investing: number;
  financing: number;
  netChange: number;
  closing: number;
  isLatest: boolean;
}

export function CFSMultiPeriodTrend() {
  const { data, filters, liveSummaryData } = useCashFlowStudio();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const trendPoints = useMemo(() => liveSummaryData?.trend ?? [], [liveSummaryData?.trend]);
  const openingCash = liveSummaryData?.openingCash ?? 0;

  // Build chronological series with running closing balance
  const timeSeries: TrendRow[] = useMemo(() => {
    return trendPoints.reduce<TrendRow[]>((acc, pt, idx) => {
      const prevClosing = idx === 0 ? openingCash : acc[idx - 1].closing;
      const netChange = pt.net ?? 0;
      acc.push({
        period: pt.period,
        operating: pt.operating ?? 0,
        investing: pt.investing ?? 0,
        financing: pt.financing ?? 0,
        netChange,
        closing: prevClosing + netChange,
        isLatest: idx === trendPoints.length - 1,
      });
      return acc;
    }, []);
  }, [trendPoints, openingCash]);

  // Reverse chronological order for the table (newest first)
  const tableRows = useMemo(() => [...timeSeries].reverse(), [timeSeries]);

  if (timeSeries.length === 0) {
    return (
      <div className="rounded-xl border border-border/80 bg-card p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between pb-3 border-b border-muted">
          <h3 className="text-sm font-bold text-foreground">Cash flow trend</h3>
          <div className="text-xs text-muted-foreground">
            {data.entity.name} · {filters.startDate} – {filters.endDate}
          </div>
        </div>
        <div className="py-10 text-center text-xs text-muted-foreground">
          No multi-period trend data available for the selected entity and date range.
        </div>
      </div>
    );
  }

  // SVG Chart Dimensions (full width without crowded right callouts)
  const chartWidth = 920;
  const chartHeight = 250;
  const padLeft = 72;
  const padRight = 28;
  const padTop = 20;
  const padBottom = 34;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;

  const allValues = timeSeries.flatMap((d) => [d.operating, d.investing, d.financing, 0]);
  const { minVal, maxVal, ticks } = computeNiceScale(Math.min(...allValues), Math.max(...allValues), 4);
  const range = maxVal - minVal || 1;

  const getY = (val: number) => padTop + ((maxVal - val) / range) * plotHeight;
  const getX = (idx: number, total: number) => {
    if (total <= 1) return padLeft + plotWidth / 2;
    return padLeft + (idx / (total - 1)) * plotWidth;
  };

  const operatingPoints = timeSeries.map((d, i) => `${getX(i, timeSeries.length)},${getY(d.operating)}`).join(" ");
  const investingPoints = timeSeries.map((d, i) => `${getX(i, timeSeries.length)},${getY(d.investing)}`).join(" ");
  const financingPoints = timeSeries.map((d, i) => `${getX(i, timeSeries.length)},${getY(d.financing)}`).join(" ");

  const zeroY = getY(0);
  const operatingAreaPath =
    timeSeries.length > 1
      ? `M ${getX(0, timeSeries.length)},${zeroY} ` +
        timeSeries.map((d, i) => `L ${getX(i, timeSeries.length)},${getY(d.operating)}`).join(" ") +
        ` L ${getX(timeSeries.length - 1, timeSeries.length)},${zeroY} Z`
      : "";

  const latestIdx = timeSeries.length - 1;
  const activeIdx = hoveredIdx ?? latestIdx;
  const activePoint = timeSeries[activeIdx];
  const latestX = getX(latestIdx, timeSeries.length);

  const colWidth = timeSeries.length > 1 ? plotWidth / (timeSeries.length - 1) : plotWidth;

  return (
    <div className="rounded-xl border border-border/80 bg-card p-6 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-muted">
        <div>
          <h3 className="text-sm font-bold text-foreground">Cash flow trend</h3>
        </div>
        <div className="text-xs text-muted-foreground">
          {data.entity.name} · {timeSeries[0].period} – {timeSeries[latestIdx].period}
        </div>
      </div>

      {/* Active / Latest Period Summary Pill Bar (replaces overlapping right-side SVG labels) */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-3.5 py-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground">{activePoint.period}</span>
          <span className="text-[11px] text-muted-foreground">
            {hoveredIdx !== null ? "Hovered period" : "Latest period"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
            <span className="text-muted-foreground font-sans">Operating:</span>
            <span className="font-semibold text-foreground">{formatPHP(activePoint.operating)}</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            <span className="text-muted-foreground font-sans">Investing:</span>
            <span className="font-semibold text-foreground">{formatPHP(activePoint.investing)}</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-orange-500" />
            <span className="text-muted-foreground font-sans">Financing:</span>
            <span className="font-semibold text-foreground">{formatPHP(activePoint.financing)}</span>
          </span>
          <span className="flex items-center gap-1.5 border-l border-border/70 pl-3">
            <span className="text-muted-foreground font-sans">Net:</span>
            <span
              className={`font-bold ${
                activePoint.netChange >= 0 ? "text-emerald-500" : "text-rose-500"
              }`}
            >
              {formatPHP(activePoint.netChange)}
            </span>
          </span>
        </div>
      </div>

      {/* Interactive SVG Multi-Line Chart */}
      <div className="relative mt-4 w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="w-full min-w-[640px] h-[250px] select-none"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            <linearGradient id="cfsOperatingGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Shaded highlight for latest period */}
          <rect
            x={latestX - 18}
            y={padTop}
            width={36}
            height={plotHeight}
            fill="#38bdf8"
            fillOpacity="0.08"
            rx="4"
          />

          {/* Nice Y-axis Grid lines */}
          {ticks.map((level, idx) => {
            const y = getY(level);
            const isZero = level === 0;
            return (
              <g key={`grid-${idx}`}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={chartWidth - padRight}
                  y2={y}
                  stroke="currentColor"
                  className="text-border"
                  strokeDasharray={isZero ? "none" : "3,4"}
                  strokeWidth={isZero ? "1.5" : "1"}
                  strokeOpacity={isZero ? "0.9" : "0.55"}
                />
                <text
                  x={padLeft - 10}
                  y={y + 4}
                  fill="currentColor"
                  className="text-muted-foreground"
                  fontSize="10"
                  textAnchor="end"
                  fontFamily="monospace"
                >
                  {isZero ? "₱0" : formatShortPHP(level)}
                </text>
              </g>
            );
          })}

          {/* Subtle Operating area fill */}
          {operatingAreaPath && <path d={operatingAreaPath} fill="url(#cfsOperatingGrad)" />}

          {/* Series Polylines */}
          {timeSeries.length > 1 && (
            <>
              <polyline
                fill="none"
                stroke="#3b82f6"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={operatingPoints}
              />
              <polyline
                fill="none"
                stroke="#10b981"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={investingPoints}
              />
              <polyline
                fill="none"
                stroke="#f97316"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={financingPoints}
              />
            </>
          )}

          {/* Hover Crosshair */}
          {hoveredIdx !== null && (
            <line
              x1={getX(hoveredIdx, timeSeries.length)}
              y1={padTop}
              x2={getX(hoveredIdx, timeSeries.length)}
              y2={padTop + plotHeight}
              stroke="currentColor"
              className="text-muted-foreground"
              strokeDasharray="2,3"
              strokeWidth="1"
              strokeOpacity="0.6"
            />
          )}

          {/* Data Point Dots */}
          {timeSeries.map((d, i) => {
            const x = getX(i, timeSeries.length);
            const isActive = i === activeIdx;
            const r = isActive ? 4.5 : 2.8;
            return (
              <g key={d.period}>
                <circle cx={x} cy={getY(d.operating)} r={r} fill="#3b82f6" />
                <circle cx={x} cy={getY(d.investing)} r={r} fill="#10b981" />
                <circle cx={x} cy={getY(d.financing)} r={r} fill="#f97316" />
              </g>
            );
          })}

          {/* X Axis Labels */}
          {timeSeries.map((d, i) => {
            const step = Math.max(1, Math.ceil(timeSeries.length / 8));
            if (i % step !== 0 && i !== timeSeries.length - 1) return null;
            return (
              <text
                key={`x-${d.period}`}
                x={getX(i, timeSeries.length)}
                y={chartHeight - 10}
                fill="currentColor"
                className={i === activeIdx ? "text-foreground font-semibold" : "text-muted-foreground"}
                fontSize="10"
                textAnchor="middle"
              >
                {d.period}
              </text>
            );
          })}

          {/* Invisible Hover Hit Targets per Period */}
          {timeSeries.map((d, i) => {
            const x = getX(i, timeSeries.length);
            return (
              <rect
                key={`hit-${d.period}`}
                x={x - colWidth / 2}
                y={padTop}
                width={colWidth}
                height={plotHeight}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(i)}
              />
            );
          })}
        </svg>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 mt-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" />
            <span>Operating</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
            <span>Investing</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-orange-500" />
            <span>Financing</span>
          </div>
        </div>

        <span className="italic">
          Hover over any period on the chart to inspect exact figures
        </span>
      </div>

      {/* Multi-Period Table */}
      <div className="overflow-x-auto mt-6">
        <Table>
          <TableHeader>
            <TableRow className="border-b border-border/80">
              <TableHead className="text-xs font-bold uppercase text-muted-foreground w-[140px]">
                PERIOD
              </TableHead>
              <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground">
                OPERATING
              </TableHead>
              <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground">
                INVESTING
              </TableHead>
              <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground">
                FINANCING
              </TableHead>
              <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground">
                NET CHANGE
              </TableHead>
              <TableHead className="text-right text-xs font-bold uppercase text-foreground">
                CLOSING CASH & EQUIVALENTS
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tableRows.map((row) => (
              <TableRow
                key={row.period}
                className={`border-b border-border/40 text-xs transition-colors ${
                  row.isLatest ? "bg-primary/10 hover:bg-primary/15 font-semibold" : "hover:bg-muted/20"
                }`}
              >
                <TableCell className="font-medium text-foreground py-2 pl-2">
                  {row.period}
                </TableCell>
                <TableCell className="text-right font-mono py-2">
                  {formatPHP(row.operating)}
                </TableCell>
                <TableCell className="text-right font-mono py-2 text-rose-400">
                  {formatPHP(row.investing)}
                </TableCell>
                <TableCell className="text-right font-mono py-2">
                  {formatPHP(row.financing)}
                </TableCell>
                <TableCell className="text-right font-mono py-2">
                  {formatPHP(row.netChange)}
                </TableCell>
                <TableCell className="text-right font-mono font-bold text-foreground py-2">
                  {formatPHP(row.closing)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
