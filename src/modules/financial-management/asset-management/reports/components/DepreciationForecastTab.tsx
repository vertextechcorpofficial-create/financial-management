"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, RotateCcw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "./SearchableSelect";
import type { ForecastReport } from "../types";

const fmtNum = (val?: number | null) => {
  if (val === null || val === undefined || Math.abs(val) < 0.005) return "—";
  const abs = Math.abs(val).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `(${abs})` : abs;
};

type SortDir = "asc" | "desc";

function SortIcon({
  columnKey,
  activeKey,
  direction,
}: {
  columnKey: string;
  activeKey: string;
  direction: SortDir;
}) {
  if (activeKey !== columnKey) {
    return <ArrowUpDown className="h-3 w-3 opacity-40 shrink-0" />;
  }
  return direction === "asc" ? (
    <ArrowUp className="h-3 w-3 text-primary shrink-0" />
  ) : (
    <ArrowDown className="h-3 w-3 text-primary shrink-0" />
  );
}

interface DepreciationForecastTabProps {
  report: ForecastReport;
}

export default function DepreciationForecastTab({ report }: DepreciationForecastTabProps) {
  const [search, setSearch] = useState("");
  const [classification, setClassification] = useState("ALL");
  const [horizon, setHorizon] = useState("ALL");
  const [sortKey, setSortKey] = useState<string>("classification");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const classificationOptions = useMemo(() => {
    const uniq = Array.from(new Set(report.rows.map((r) => r.classification).filter(Boolean))).sort();
    return [
      { label: "All classifications", value: "ALL" },
      ...uniq.map((v) => ({ label: v, value: v })),
    ];
  }, [report.rows]);

  const horizonOptions = useMemo(() => {
    const opts = [
      { label: `All years (${report.years.length}-year horizon)`, value: "ALL" },
      ...(report.years.length >= 3
        ? [{ label: "Next 3 years", value: "HORIZON_3" }]
        : []),
      ...(report.years.length >= 2
        ? [{ label: "Next 2 years", value: "HORIZON_2" }]
        : []),
      ...report.years.map((fy) => ({ label: `FY ${fy} only`, value: `FY_${fy}` })),
    ];
    return opts;
  }, [report.years]);

  const visibleYears = useMemo(() => {
    if (horizon === "HORIZON_3") return report.years.slice(0, 3);
    if (horizon === "HORIZON_2") return report.years.slice(0, 2);
    if (horizon.startsWith("FY_")) {
      const yr = horizon.slice(3);
      return report.years.includes(yr) ? [yr] : report.years;
    }
    return report.years;
  }, [report.years, horizon]);

  const hasActiveFilters = Boolean(
    search.trim() || classification !== "ALL" || horizon !== "ALL"
  );

  const handleResetFilters = () => {
    setSearch("");
    setClassification("ALL");
    setHorizon("ALL");
  };

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const filteredAndSortedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = report.rows.filter((r) => {
      if (classification !== "ALL" && r.classification !== classification) return false;
      if (q && !r.classification.toLowerCase().includes(q)) return false;
      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    return filtered.slice().sort((a, b) => {
      if (sortKey === "classification") {
        return a.classification.localeCompare(b.classification) * mult;
      }
      return (Number(a.years[sortKey] || 0) - Number(b.years[sortKey] || 0)) * mult;
    });
  }, [report.rows, search, classification, sortKey, sortDir]);

  const filteredTotals = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const fy of visibleYears) {
      totals[fy] = filteredAndSortedRows.reduce((sum, r) => sum + Number(r.years[fy] || 0), 0);
    }
    return totals;
  }, [filteredAndSortedRows, visibleYears]);

  return (
    <div className="space-y-4">
      {/* Standardized Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search classification..."
              className="h-8 pl-8 text-xs bg-background"
            />
          </div>

          <div className="w-48">
            <SearchableSelect
              options={classificationOptions}
              value={classification}
              onChange={setClassification}
              placeholder="All classifications"
              searchPlaceholder="Search classification..."
              className="h-8"
            />
          </div>

          <div className="w-52">
            <SearchableSelect
              options={horizonOptions}
              value={horizon}
              onChange={setHorizon}
              placeholder="Fiscal year / horizon"
              searchPlaceholder="Search year or horizon..."
              className="h-8"
            />
          </div>

          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleResetFilters}
              className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </Button>
          )}
        </div>

        <span className="text-xs font-mono text-muted-foreground shrink-0">
          {filteredAndSortedRows.length}
          {hasActiveFilters ? ` of ${report.rows.length}` : ""}{" "}
          {filteredAndSortedRows.length === 1 ? "classification" : "classifications"}
        </span>
      </div>

      {/* Table */}
      <div className="bg-card border rounded-xl shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="border-b font-semibold text-muted-foreground bg-muted/40 uppercase tracking-wider text-[10px]">
              <tr>
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => handleSort("classification")}
                    className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-foreground transition-colors"
                  >
                    <span>Classification</span>
                    <SortIcon columnKey="classification" activeKey={sortKey} direction={sortDir} />
                  </button>
                </th>
                {visibleYears.map((fy) => (
                  <th key={fy} className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort(fy)}
                      className="inline-flex flex-row-reverse items-center gap-1 uppercase tracking-wider hover:text-foreground transition-colors"
                    >
                      <span>FY {fy}</span>
                      <SortIcon columnKey={fy} activeKey={sortKey} direction={sortDir} />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {filteredAndSortedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={visibleYears.length + 1}
                    className="py-10 text-center text-muted-foreground"
                  >
                    {hasActiveFilters
                      ? "No classifications match the current filters."
                      : "No depreciable assets found for forecast."}
                  </td>
                </tr>
              ) : (
                <>
                  {filteredAndSortedRows.map((row) => (
                    <tr key={row.classification} className="hover:bg-muted/20 transition-colors">
                      <td className="py-2.5 px-4 font-medium text-foreground">
                        {row.classification}
                      </td>
                      {visibleYears.map((fy) => (
                        <td key={fy} className="py-2.5 px-4 text-right font-mono text-foreground">
                          {fmtNum(row.years[fy])}
                        </td>
                      ))}
                    </tr>
                  ))}

                  <tr className="bg-muted/30 font-bold border-t-2 border-border/80">
                    <td className="py-3 px-4 text-foreground">Total depreciation</td>
                    {visibleYears.map((fy) => (
                      <td key={fy} className="py-3 px-4 text-right font-mono text-foreground">
                        {fmtNum(filteredTotals[fy])}
                      </td>
                    ))}
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
