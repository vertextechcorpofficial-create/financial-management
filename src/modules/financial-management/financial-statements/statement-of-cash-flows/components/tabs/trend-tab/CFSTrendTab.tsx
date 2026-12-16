"use client";

import React from "react";
import { useCashFlowStudio } from "../../../providers/CashFlowStudioProvider";
import { CFSWaterfallChart } from "./CFSWaterfallChart";
import { CFSRatioCardItem } from "./CFSRatioCardItem";
import { CFSMultiPeriodTrend } from "./CFSMultiPeriodTrend";

export function CFSTrendTab() {
  const { data } = useCashFlowStudio();
  const ratios = data.ratios;

  return (
    <div className="flex flex-col gap-6">
      {/* 1. Waterfall Chart */}
      <CFSWaterfallChart />

      {/* 2. Cash Flow Ratios Section */}
      <div>
        <div className="flex flex-wrap items-center justify-between pb-3">
          <h3 className="text-sm font-bold text-foreground">Cash flow ratios</h3>
          <span className="text-xs text-muted-foreground">
            Analysis only — not part of the financial statements
          </span>
        </div>

        {ratios.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {ratios.map((ratio) => {
              const displayStatus: "Strong" | "Watch" | "Weak" =
                ratio.status === "strong"
                  ? "Strong"
                  : ratio.status === "watch"
                  ? "Watch"
                  : "Weak";
              return (
                <CFSRatioCardItem
                  key={ratio.id}
                  title={ratio.title}
                  value={ratio.value}
                  changeValue={ratio.changeText || "—"}
                  changeDirection={ratio.numericValue >= 0 ? "up" : "down"}
                  changeIsPositiveForBusiness={ratio.status === "strong"}
                  comparisonPeriod={ratio.comparisonValue || "No comparison"}
                  status={displayStatus}
                  sparklinePoints={ratio.trend ?? []}
                  dateStart=""
                  dateEnd=""
                  mainMeaning={ratio.meaning}
                  formula={ratio.formula}
                />
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-border/80 bg-card p-6 text-center text-xs text-muted-foreground">
            Cash flow ratios are not yet available from the current API (requires profit, current liabilities, PPE purchases, and borrowings).
          </div>
        )}
      </div>

      {/* 3. Multi-Period Trend Chart & Table */}
      <CFSMultiPeriodTrend />
    </div>
  );
}
