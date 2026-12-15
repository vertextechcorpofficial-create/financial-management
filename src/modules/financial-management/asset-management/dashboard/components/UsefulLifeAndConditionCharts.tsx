"use client";

import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DepartmentConditionRow, RemainingLifeBucket } from "../types";

interface UsefulLifeTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: RemainingLifeBucket }>;
}

function UsefulLifeTooltip({ active, payload }: UsefulLifeTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-lg border bg-popover px-3.5 py-2.5 text-xs shadow-lg min-w-[180px] max-w-[260px] space-y-1.5">
      <div className="font-semibold text-foreground">{row.bucket}</div>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <span
            className="h-0.5 w-2.5 rounded-full"
            style={{ backgroundColor: row.isFullyDepreciated ? "#ec7036" : "#1d74d8" }}
          />
          <span className="font-mono font-bold text-foreground">{row.count}</span>
        </div>
        <span className="text-muted-foreground">Assets</span>
      </div>
      {row.tags.length > 0 && (
        <div className="flex items-start justify-between gap-3 pt-1 border-t border-border/60">
          <span className="font-mono font-semibold text-foreground break-all">
            {row.tags.slice(0, 5).join(", ")}
            {row.count > 5 ? ` +${row.count - 5}` : ""}
          </span>
          <span className="text-muted-foreground shrink-0">Tags</span>
        </div>
      )}
    </div>
  );
}

interface DeptCondTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: DepartmentConditionRow }>;
}

function DeptConditionTooltip({ active, payload }: DeptCondTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-lg border bg-popover px-3.5 py-2.5 text-xs shadow-lg min-w-[190px] space-y-1.5">
      <div className="font-semibold text-foreground">{row.departmentName}</div>
      <div className="flex items-center justify-between gap-4 pb-1 border-b border-border/60">
        <span className="font-mono font-bold text-foreground">{row.total}</span>
        <span className="text-muted-foreground">Assets in use</span>
      </div>
      {row.goodNew > 0 && (
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="h-0.5 w-2.5 rounded-full bg-[#16a34a]" />
            <span className="font-mono font-semibold text-foreground">{row.goodNew}</span>
          </div>
          <span className="text-muted-foreground">✓ Good / new</span>
        </div>
      )}
      {row.fair > 0 && (
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="h-0.5 w-2.5 rounded-full bg-[#eab308]" />
            <span className="font-mono font-semibold text-foreground">{row.fair}</span>
          </div>
          <span className="text-muted-foreground">! Fair</span>
        </div>
      )}
      {row.poor > 0 && (
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="h-0.5 w-2.5 rounded-full bg-[#f97316]" />
            <span className="font-mono font-semibold text-foreground">{row.poor}</span>
          </div>
          <span className="text-muted-foreground">▲ Poor</span>
        </div>
      )}
      {row.damaged > 0 && (
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="h-0.5 w-2.5 rounded-full bg-[#dc2626]" />
            <span className="font-mono font-semibold text-foreground">{row.damaged}</span>
          </div>
          <span className="text-muted-foreground">✕ Damaged / for repair</span>
        </div>
      )}
    </div>
  );
}

interface UsefulLifeAndConditionChartsProps {
  remainingLifeBuckets: RemainingLifeBucket[];
  conditionByDepartment: DepartmentConditionRow[];
}

export default function UsefulLifeAndConditionCharts({
  remainingLifeBuckets,
  conditionByDepartment,
}: UsefulLifeAndConditionChartsProps) {
  const deptHeight = Math.max(240, Math.min(380, conditionByDepartment.length * 38 + 44));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
      {/* Left: Assets by remaining useful life */}
      <div className="bg-card border rounded-xl p-5 shadow-2xs flex flex-col gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-foreground">
            Assets by remaining useful life
          </h2>
          <p className="text-xs text-muted-foreground">
            Depreciable assets in use · count of assets. &ldquo;Fully depreciated&rdquo; assets still
            in use must be disclosed (PAS 16.79(b)) and their lives reassessed
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#1d74d8]" />
            <span>Remaining life</span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#ec7036]" />
            <span>Fully depreciated, still in use</span>
          </div>
        </div>

        <div className="w-full h-[260px] mt-auto">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={remainingLifeBuckets}
              margin={{ top: 20, right: 12, left: 0, bottom: 8 }}
              barSize={26}
            >
              <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border/60" />
              <XAxis
                dataKey="bucket"
                axisLine={{ className: "stroke-border" }}
                tickLine={false}
                interval={0}
                className="text-[11px] fill-muted-foreground"
              />
              <YAxis
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                width={32}
                className="text-[11px] fill-muted-foreground"
              />
              <Tooltip
                cursor={{ fill: "rgba(148, 163, 184, 0.14)" }}
                content={<UsefulLifeTooltip />}
              />
              <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {remainingLifeBuckets.map((entry) => (
                  <Cell
                    key={entry.bucket}
                    fill={entry.isFullyDepreciated ? "#ec7036" : "#1d74d8"}
                  />
                ))}
                <LabelList
                  dataKey="count"
                  position="top"
                  formatter={(v: unknown) => (Number(v || 0) > 0 ? String(v) : "")}
                  className="fill-foreground text-[11px] font-semibold font-mono"
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Right: Asset condition by department */}
      <div className="bg-card border rounded-xl p-5 shadow-2xs flex flex-col gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-foreground">
            Asset condition by department
          </h2>
          <p className="text-xs text-muted-foreground">
            Assets in use · count by recorded condition. Poor or damaged condition is an impairment
            indicator (PAS 36.12(e))
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#16a34a]" />
            <span>✓ Good / new</span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#eab308]" />
            <span>! Fair</span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#f97316]" />
            <span>▲ Poor</span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#dc2626]" />
            <span>✕ Damaged / for repair</span>
          </div>
        </div>

        {conditionByDepartment.length === 0 ? (
          <div className="h-[240px] flex items-center justify-center text-xs text-muted-foreground">
            No active assets in use recorded yet.
          </div>
        ) : (
          <div style={{ height: deptHeight }} className="w-full mt-auto">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={conditionByDepartment}
                layout="vertical"
                margin={{ top: 4, right: 32, left: 8, bottom: 4 }}
                barCategoryGap="24%"
              >
                <CartesianGrid horizontal={false} strokeDasharray="3 3" className="stroke-border/60" />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  className="text-[11px] fill-muted-foreground"
                />
                <YAxis
                  type="category"
                  dataKey="departmentName"
                  axisLine={{ className: "stroke-border" }}
                  tickLine={false}
                  width={120}
                  className="text-[11px] fill-foreground"
                />
                <Tooltip
                  cursor={{ fill: "rgba(148, 163, 184, 0.14)" }}
                  content={<DeptConditionTooltip />}
                />
                <Bar dataKey="goodNew" stackId="cond" fill="#16a34a" isAnimationActive={false} />
                <Bar dataKey="fair" stackId="cond" fill="#eab308" isAnimationActive={false} />
                <Bar dataKey="poor" stackId="cond" fill="#f97316" isAnimationActive={false} />
                <Bar
                  dataKey="damaged"
                  stackId="cond"
                  fill="#dc2626"
                  radius={[0, 4, 4, 0]}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="total"
                    position="right"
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
