"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useCashFlowStudio } from "../providers/CashFlowStudioProvider";
import { CFSViewBy, CFSCompareOption, CFSFilterState } from "../types";
import {
  CFS_MONTHS,
  CFS_QUARTERS,
  getAvailableYears,
  buildAnnualPeriod,
  buildMonthlyPeriod,
  buildQuarterlyPeriod,
  buildCustomPeriod,
  computeCFSComparison,
} from "../utils/cfs-periods";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Calendar, Filter } from "lucide-react";

export function CFSControlSection() {
  const { filters, applyFilters, isLoading } = useCashFlowStudio();

  // Local draft filter state to hold selections until user clicks "Apply Filter"
  const [draftFilters, setDraftFilters] = useState<CFSFilterState>(filters);

  // Sync draft state if external filters change
  useEffect(() => {
    setDraftFilters(filters);
  }, [filters]);

  const availableYears = useMemo(() => getAvailableYears(), []);

  const monthOptions = useMemo(
    () => CFS_MONTHS.map((m) => ({ value: String(m.value), label: m.label })),
    [],
  );

  const quarterOptions = useMemo(
    () => CFS_QUARTERS.map((q) => ({ value: String(q.value), label: q.label })),
    [],
  );

  const yearOptions = useMemo(
    () =>
      availableYears.map((yr) => ({
        value: String(yr),
        label: draftFilters.viewBy === "Annually" ? `FY ${yr}` : String(yr),
      })),
    [availableYears, draftFilters.viewBy],
  );

  // Derive selected year, month (1-12), and quarter (1-4) from draftFilters.startDate
  const selectedYear = Number(draftFilters.startDate.slice(0, 4)) || 2026;
  const selectedMonth = Number(draftFilters.startDate.slice(5, 7)) || 1;
  const selectedQuarter = Math.floor((selectedMonth - 1) / 3) + 1;

  const isDirty =
    draftFilters.viewBy !== filters.viewBy ||
    draftFilters.startDate !== filters.startDate ||
    draftFilters.endDate !== filters.endDate ||
    draftFilters.compare !== filters.compare ||
    draftFilters.compareOption !== filters.compareOption;

  const handleViewByChange = (mode: CFSViewBy) => {
    setDraftFilters((prev) => {
      const yr = Number(prev.startDate.slice(0, 4)) || 2026;
      const mo = Number(prev.startDate.slice(5, 7)) || 1;
      let computed;
      if (mode === "Monthly") {
        computed = buildMonthlyPeriod(yr, mo, prev.compareOption);
      } else if (mode === "Quarterly") {
        const q = Math.floor((mo - 1) / 3) + 1;
        computed = buildQuarterlyPeriod(yr, q, prev.compareOption);
      } else if (mode === "Custom") {
        computed = buildCustomPeriod(prev.startDate, prev.endDate, prev.compareOption);
      } else {
        computed = buildAnnualPeriod(yr, prev.compareOption);
      }
      return { ...prev, ...computed };
    });
  };

  const handleMonthChange = (monthStr: string) => {
    const month = Number(monthStr);
    setDraftFilters((prev) => ({
      ...prev,
      ...buildMonthlyPeriod(selectedYear, month, prev.compareOption),
    }));
  };

  const handleQuarterChange = (quarterStr: string) => {
    const quarter = Number(quarterStr);
    setDraftFilters((prev) => ({
      ...prev,
      ...buildQuarterlyPeriod(selectedYear, quarter, prev.compareOption),
    }));
  };

  const handleYearChange = (yearStr: string) => {
    const year = Number(yearStr);
    setDraftFilters((prev) => {
      if (prev.viewBy === "Monthly") {
        return { ...prev, ...buildMonthlyPeriod(year, selectedMonth, prev.compareOption) };
      }
      if (prev.viewBy === "Quarterly") {
        return { ...prev, ...buildQuarterlyPeriod(year, selectedQuarter, prev.compareOption) };
      }
      return { ...prev, ...buildAnnualPeriod(year, prev.compareOption) };
    });
  };

  const handleCustomStartChange = (newStart: string) => {
    if (!newStart) return;
    setDraftFilters((prev) => {
      const nextEnd = prev.endDate < newStart ? newStart : prev.endDate;
      return { ...prev, ...buildCustomPeriod(newStart, nextEnd, prev.compareOption) };
    });
  };

  const handleCustomEndChange = (newEnd: string) => {
    if (!newEnd) return;
    setDraftFilters((prev) => {
      const nextStart = prev.startDate > newEnd ? newEnd : prev.startDate;
      return { ...prev, ...buildCustomPeriod(nextStart, newEnd, prev.compareOption) };
    });
  };

  const handleCompareOptionChange = (val: string) => {
    const option = val as CFSCompareOption;
    setDraftFilters((prev) => {
      const comp = computeCFSComparison(prev.viewBy, prev.startDate, prev.endDate, option);
      return {
        ...prev,
        compareOption: option,
        ...comp,
      };
    });
  };

  const handleApplyFilter = () => {
    applyFilters(draftFilters);
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-sm">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-end">
        {/* VIEW BY TOGGLE */}
        <div className="flex flex-col gap-1.5 lg:col-span-4">
          <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
            VIEW BY
          </Label>
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            {(["Monthly", "Quarterly", "Annually", "Custom"] as CFSViewBy[]).map((mode) => (
              <Button
                key={mode}
                type="button"
                variant={draftFilters.viewBy === mode ? "default" : "ghost"}
                size="sm"
                className={`h-8 flex-1 text-xs font-medium px-2 ${
                  draftFilters.viewBy === mode ? "bg-primary text-primary-foreground shadow-sm" : "hover:bg-muted"
                }`}
                onClick={() => handleViewByChange(mode)}
              >
                {mode}
              </Button>
            ))}
          </div>
        </div>

        {/* GRANULARITY-AWARE PERIOD PICKER */}
        {draftFilters.viewBy !== "Custom" && (
          <div className="flex flex-col gap-1.5 lg:col-span-4">
            <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
              {draftFilters.viewBy === "Monthly"
                ? "MONTH & YEAR"
                : draftFilters.viewBy === "Quarterly"
                ? "QUARTER & YEAR"
                : "FISCAL YEAR"}
            </Label>
            <div className="flex items-center gap-2">
              {draftFilters.viewBy === "Monthly" && (
                <div className="flex-1 min-w-0">
                  <SearchableSelect
                    options={monthOptions}
                    value={String(selectedMonth)}
                    onValueChange={handleMonthChange}
                    placeholder="Select month"
                    className="h-9 bg-background border-muted font-medium text-xs"
                  />
                </div>
              )}

              {draftFilters.viewBy === "Quarterly" && (
                <div className="flex-1 min-w-0">
                  <SearchableSelect
                    options={quarterOptions}
                    value={String(selectedQuarter)}
                    onValueChange={handleQuarterChange}
                    placeholder="Select quarter"
                    className="h-9 bg-background border-muted font-medium text-xs"
                  />
                </div>
              )}

              <div className={draftFilters.viewBy === "Annually" ? "flex-1 min-w-0" : "w-[110px] shrink-0"}>
                <SearchableSelect
                  options={yearOptions}
                  value={String(selectedYear)}
                  onValueChange={handleYearChange}
                  placeholder="Year"
                  className="h-9 bg-background border-muted font-medium text-xs"
                />
              </div>
            </div>
          </div>
        )}

        {/* DATE RANGE (READ-ONLY DERIVED OR EDITABLE CUSTOM) */}
        <div
          className={`flex flex-col gap-1.5 ${
            draftFilters.viewBy === "Custom" ? "lg:col-span-8" : "lg:col-span-4"
          }`}
        >
          <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
            {draftFilters.viewBy === "Custom" ? "CUSTOM DATE RANGE" : "DATE RANGE"}
          </Label>
          {draftFilters.viewBy === "Custom" ? (
            <div className="flex items-center gap-2">
              <Input
                type="date"
                value={draftFilters.startDate}
                max={draftFilters.endDate}
                onChange={(e) => handleCustomStartChange(e.target.value)}
                className="h-9 flex-1 bg-background border-muted text-xs font-medium"
                aria-label="Start date"
              />
              <span className="text-xs text-muted-foreground font-medium">to</span>
              <Input
                type="date"
                value={draftFilters.endDate}
                min={draftFilters.startDate}
                onChange={(e) => handleCustomEndChange(e.target.value)}
                className="h-9 flex-1 bg-background border-muted text-xs font-medium"
                aria-label="End date"
              />
            </div>
          ) : (
            <div className="flex h-9 items-center gap-2 rounded-md border border-muted bg-background/50 px-3 text-xs text-foreground">
              <Calendar className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="font-medium truncate">{draftFilters.dateRangeLabel}</span>
            </div>
          )}
        </div>
      </div>

      {/* COMPARISON ROW & APPLY FILTER BUTTON */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-muted/50 pt-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
              COMPARISON
            </Label>
            <div className="flex items-center gap-2">
              <Switch
                id="cfs-compare-toggle"
                checked={draftFilters.compare}
                onCheckedChange={(checked) =>
                  setDraftFilters((prev) => ({ ...prev, compare: checked }))
                }
              />
              <Label htmlFor="cfs-compare-toggle" className="text-xs font-semibold cursor-pointer">
                Compare
              </Label>
            </div>
          </div>

          {draftFilters.compare && (
            <div className="flex items-center gap-2 animate-in fade-in duration-200">
              <Select
                value={draftFilters.compareOption}
                onValueChange={handleCompareOptionChange}
              >
                <SelectTrigger className="h-8 w-[240px] bg-background border-muted text-xs font-medium">
                  <SelectValue placeholder="Compare with..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="previous_year">
                    Previous year ({draftFilters.viewBy === "Annually" ? `FY ${selectedYear - 1}` : "Same period last year"})
                  </SelectItem>
                  <SelectItem value="previous_period">
                    Previous period ({draftFilters.viewBy === "Annually" ? `FY ${selectedYear - 1}` : "Prior period"})
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {/* APPLY FILTER ACTION BUTTON */}
        <div className="flex items-center gap-2">
          {isDirty && (
            <span className="text-[11px] text-amber-500 font-medium">
              Unapplied filter changes
            </span>
          )}
          <Button
            type="button"
            onClick={handleApplyFilter}
            disabled={isLoading || !isDirty}
            className="h-8 px-4 text-xs font-semibold gap-1.5 shadow-sm transition-all"
          >
            <Filter className="h-3.5 w-3.5" />
            Apply Filter
          </Button>
        </div>
      </div>
    </div>
  );
}
