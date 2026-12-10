"use client";

import React, { useMemo } from "react";
import { useStatementOfChangesInEquity } from "../hooks/useStatementOfChangesInEquity";
import { SCEViewBy, SCECompareMode } from "../types";
import { SCE_MONTHS, SCE_QUARTERS, getSCEAvailableYears } from "../utils/periods";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { ChevronLeft, ChevronRight, Calendar } from "lucide-react";

export function SCEReportControlSection() {
  const {
    filters,
    setViewBy,
    setPeriodDate,
    setCustomDateRange,
    stepPrevPeriod,
    stepNextPeriod,
    setCompare,
    setCompareMode,
    isLoading,
  } = useStatementOfChangesInEquity();

  const availableYears = useMemo(() => getSCEAvailableYears(), []);

  const monthOptions = useMemo(
    () => SCE_MONTHS.map((m) => ({ value: String(m.value), label: m.label })),
    [],
  );

  const quarterOptions = useMemo(
    () => SCE_QUARTERS.map((q) => ({ value: String(q.value), label: q.label })),
    [],
  );

  const yearOptions = useMemo(
    () =>
      availableYears.map((yr) => ({
        value: String(yr),
        label: filters.viewBy === "Annually" ? `FY ${yr}` : String(yr),
      })),
    [availableYears, filters.viewBy],
  );

  // Derive selected year, month (1-12), and quarter (1-4) from filters.startDate
  const selectedYear = Number(filters.startDate.slice(0, 4)) || 2026;
  const selectedMonth = Number(filters.startDate.slice(5, 7)) || 1;
  const selectedQuarter = Math.floor((selectedMonth - 1) / 3) + 1;

  const buildEndOfMonthDate = (year: number, month1Based: number) => {
    const lastDay = new Date(year, month1Based, 0).getDate();
    return `${year}-${String(month1Based).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  };

  const handleMonthChange = (monthStr: string) => {
    const month = Number(monthStr);
    setPeriodDate(buildEndOfMonthDate(selectedYear, month));
  };

  const handleQuarterChange = (quarterStr: string) => {
    const quarter = Number(quarterStr);
    const endMonth = quarter * 3;
    setPeriodDate(buildEndOfMonthDate(selectedYear, endMonth));
  };

  const handleYearChange = (yearStr: string) => {
    const year = Number(yearStr);
    if (filters.viewBy === "Monthly") {
      setPeriodDate(buildEndOfMonthDate(year, selectedMonth));
    } else if (filters.viewBy === "Quarterly") {
      setPeriodDate(buildEndOfMonthDate(year, selectedQuarter * 3));
    } else {
      setPeriodDate(`${year}-12-31`);
    }
  };

  const handleCustomStartChange = (newStart: string) => {
    if (!newStart) return;
    const nextEnd = filters.endDate < newStart ? newStart : filters.endDate;
    setCustomDateRange(newStart, nextEnd);
  };

  const handleCustomEndChange = (newEnd: string) => {
    if (!newEnd) return;
    const nextStart = filters.startDate > newEnd ? newEnd : filters.startDate;
    setCustomDateRange(nextStart, newEnd);
  };

  const compareModeOptions = [
    { value: "previous_period", label: "Previous period" },
    { value: "same_period_last_year", label: "Same period last year" },
  ];

  return (
    <div
      className={`relative overflow-hidden flex flex-col gap-3 rounded-lg border bg-card p-3 shadow-sm sm:p-4 transition-opacity ${
        isLoading ? "opacity-75 pointer-events-none" : ""
      }`}
    >
      {/* Top Animated Progress Bar on Filter Change / Loading */}
      {isLoading && (
        <div className="absolute top-0 left-0 right-0 h-1 bg-primary/20 overflow-hidden">
          <div className="h-full bg-primary animate-pulse w-full" />
        </div>
      )}

      {/* Top filter row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-end">
        {/* View by buttons */}
        <div className="flex flex-col gap-1.5 lg:col-span-4">
          <Label className="text-xs font-medium text-muted-foreground uppercase">
            VIEW BY
          </Label>
          <div className="flex rounded-md border p-1 bg-muted/40">
            {(["Monthly", "Quarterly", "Annually", "Custom"] as SCEViewBy[]).map((v) => (
              <Button
                key={v}
                type="button"
                variant={filters.viewBy === v ? "default" : "ghost"}
                size="sm"
                className="flex-1 h-8 text-xs font-medium px-2"
                disabled={isLoading}
                onClick={() => setViewBy(v)}
              >
                {v}
              </Button>
            ))}
          </div>
        </div>

        {/* Granularity-aware Period Selector with Stepper */}
        {filters.viewBy !== "Custom" && (
          <div className="flex flex-col gap-1.5 lg:col-span-4">
            <Label className="text-xs font-medium text-muted-foreground uppercase">
              {filters.viewBy === "Monthly"
                ? "MONTH & YEAR"
                : filters.viewBy === "Quarterly"
                ? "QUARTER & YEAR"
                : "FISCAL YEAR"}
            </Label>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-9 w-9 shrink-0"
                disabled={isLoading}
                onClick={stepPrevPeriod}
                title="Previous period"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>

              {filters.viewBy === "Monthly" && (
                <div className="flex-1 min-w-0">
                  <SearchableSelect
                    options={monthOptions}
                    value={String(selectedMonth)}
                    onValueChange={handleMonthChange}
                    disabled={isLoading}
                    placeholder="Month"
                    className="h-9 bg-background text-xs font-medium"
                  />
                </div>
              )}

              {filters.viewBy === "Quarterly" && (
                <div className="flex-1 min-w-0">
                  <SearchableSelect
                    options={quarterOptions}
                    value={String(selectedQuarter)}
                    onValueChange={handleQuarterChange}
                    disabled={isLoading}
                    placeholder="Quarter"
                    className="h-9 bg-background text-xs font-medium"
                  />
                </div>
              )}

              <div className={filters.viewBy === "Annually" ? "flex-1 min-w-0" : "w-[100px] shrink-0"}>
                <SearchableSelect
                  options={yearOptions}
                  value={String(selectedYear)}
                  onValueChange={handleYearChange}
                  disabled={isLoading}
                  placeholder="Year"
                  className="h-9 bg-background text-xs font-medium"
                />
              </div>

              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-9 w-9 shrink-0"
                disabled={isLoading}
                onClick={stepNextPeriod}
                title="Next period"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}

        {/* Date Range Derived Display or Editable Custom Date Pickers */}
        <div
          className={`flex flex-col gap-1.5 ${
            filters.viewBy === "Custom" ? "lg:col-span-8" : "lg:col-span-4"
          }`}
        >
          <Label className="text-xs font-medium text-muted-foreground uppercase">
            {filters.viewBy === "Custom" ? "CUSTOM DATE RANGE" : "DATE RANGE"}
          </Label>
          {filters.viewBy === "Custom" ? (
            <div className="flex items-center gap-2">
              <Input
                type="date"
                value={filters.startDate}
                max={filters.endDate}
                disabled={isLoading}
                onChange={(e) => handleCustomStartChange(e.target.value)}
                className="h-9 flex-1 bg-background text-xs font-medium"
                aria-label="Start date"
              />
              <span className="text-xs text-muted-foreground font-medium">to</span>
              <Input
                type="date"
                value={filters.endDate}
                min={filters.startDate}
                disabled={isLoading}
                onChange={(e) => handleCustomEndChange(e.target.value)}
                className="h-9 flex-1 bg-background text-xs font-medium"
                aria-label="End date"
              />
              <span className="rounded bg-muted px-2 py-1 text-[10px] font-semibold text-muted-foreground shrink-0">
                {filters.daysCount} days
              </span>
            </div>
          ) : (
            <div className="flex h-9 items-center justify-between rounded-md border bg-muted/30 px-3 text-xs text-muted-foreground">
              <div className="flex items-center gap-2 truncate">
                <Calendar className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="font-medium text-foreground truncate">
                  {filters.startDate} – {filters.endDate}
                </span>
              </div>
              <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground shrink-0">
                {filters.daysCount} days
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Comparison Row */}
      <div className="flex flex-wrap items-center gap-4 border-t border-muted/50 pt-3">
        <div className="flex items-center gap-2">
          <Label className="text-xs font-medium text-muted-foreground uppercase">
            COMPARISON
          </Label>
          <div className="flex items-center gap-1.5 shrink-0">
            <Switch
              id="compare-switch"
              checked={filters.compare}
              disabled={isLoading}
              onCheckedChange={setCompare}
            />
            <Label htmlFor="compare-switch" className="text-xs font-medium cursor-pointer">
              Compare
            </Label>
          </div>
        </div>
        {filters.compare && (
          <div className="w-[210px]">
            <SearchableSelect
              options={compareModeOptions}
              value={filters.compareMode}
              disabled={isLoading}
              onValueChange={(v) => setCompareMode(v as SCECompareMode)}
              placeholder="Select comparison..."
              className="h-8 w-full text-xs"
            />
          </div>
        )}
      </div>
    </div>
  );
}
