"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, RotateCcw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "./SearchableSelect";
import type { MaintenanceLogReport, MaintenanceLogRow } from "../types";

const fmtNum = (val?: number | null) => {
  if (val === null || val === undefined || Math.abs(val) < 0.005) return "—";
  return Math.abs(val).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const fmtPeso = (val: number) =>
  `₱${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

type MaintSortKey =
  | "date"
  | "assetTag"
  | "assetName"
  | "department"
  | "type"
  | "description"
  | "vendor"
  | "downtimeDays"
  | "cost"
  | "treatment"
  | "nextDue";

type SortDir = "asc" | "desc";

const NUMERIC_KEYS = new Set<MaintSortKey>(["downtimeDays", "cost"]);

function SortIcon({
  columnKey,
  activeKey,
  direction,
}: {
  columnKey: MaintSortKey;
  activeKey: MaintSortKey;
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

interface MaintenanceLogTabProps {
  report: MaintenanceLogReport;
}

export default function MaintenanceLogTab({ report }: MaintenanceLogTabProps) {
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [treatment, setTreatment] = useState("ALL");
  const [vendor, setVendor] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortKey, setSortKey] = useState<MaintSortKey>("date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const departmentOptions = useMemo(() => {
    const uniq = Array.from(new Set(report.rows.map((r) => r.department).filter(Boolean))).sort();
    return [{ label: "All departments", value: "ALL" }, ...uniq.map((v) => ({ label: v, value: v }))];
  }, [report.rows]);

  const typeOptions = useMemo(() => {
    const uniq = Array.from(new Set(report.rows.map((r) => r.type).filter(Boolean))).sort();
    return [{ label: "All types", value: "ALL" }, ...uniq.map((v) => ({ label: v, value: v }))];
  }, [report.rows]);

  const treatmentOptions = useMemo(() => {
    const uniq = Array.from(new Set(report.rows.map((r) => r.treatment).filter(Boolean))).sort();
    return [{ label: "All treatments", value: "ALL" }, ...uniq.map((v) => ({ label: v, value: v }))];
  }, [report.rows]);

  const vendorOptions = useMemo(() => {
    const uniq = Array.from(new Set(report.rows.map((r) => r.vendor).filter(Boolean))).sort();
    return [{ label: "All vendors", value: "ALL" }, ...uniq.map((v) => ({ label: v, value: v }))];
  }, [report.rows]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      department !== "ALL" ||
      typeFilter !== "ALL" ||
      treatment !== "ALL" ||
      vendor !== "ALL" ||
      dateFrom ||
      dateTo
  );

  const handleResetFilters = () => {
    setSearch("");
    setDepartment("ALL");
    setTypeFilter("ALL");
    setTreatment("ALL");
    setVendor("ALL");
    setDateFrom("");
    setDateTo("");
  };

  const handleSort = (key: MaintSortKey) => {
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
      if (department !== "ALL" && r.department !== department) return false;
      if (typeFilter !== "ALL" && r.type !== typeFilter) return false;
      if (treatment !== "ALL" && r.treatment !== treatment) return false;
      if (vendor !== "ALL" && r.vendor !== vendor) return false;
      if (dateFrom) {
        if (!r.date || r.date === "—" || r.date < dateFrom) return false;
      }
      if (dateTo) {
        if (!r.date || r.date === "—" || r.date > dateTo) return false;
      }
      if (q) {
        const hay = `${r.assetTag} ${r.assetName} ${r.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    return filtered.slice().sort((a: MaintenanceLogRow, b: MaintenanceLogRow) => {
      if (NUMERIC_KEYS.has(sortKey)) {
        return (Number(a[sortKey] ?? -1) - Number(b[sortKey] ?? -1)) * mult;
      }
      return String(a[sortKey] || "").localeCompare(String(b[sortKey] || "")) * mult;
    });
  }, [
    report.rows,
    search,
    department,
    typeFilter,
    treatment,
    vendor,
    dateFrom,
    dateTo,
    sortKey,
    sortDir,
  ]);

  const filteredSummary = useMemo(() => {
    return filteredAndSortedRows.reduce(
      (acc, r) => {
        const c = r.cost ?? 0;
        if (!Number.isNaN(c)) {
          acc.totalCost += c;
          const tLower = r.treatment.toLowerCase();
          if (tLower.includes("expense")) acc.expensedTotal += c;
          else if (tLower.includes("capital")) acc.capitalisedTotal += c;
        }
        return acc;
      },
      { expensedTotal: 0, capitalisedTotal: 0, totalCost: 0 }
    );
  }, [filteredAndSortedRows]);

  const columns: { key: MaintSortKey; label: string; numeric?: boolean }[] = [
    { key: "date", label: "Date" },
    { key: "assetTag", label: "Tag" },
    { key: "assetName", label: "Asset" },
    { key: "department", label: "Department" },
    { key: "type", label: "Type" },
    { key: "description", label: "Description" },
    { key: "vendor", label: "Vendor" },
    { key: "downtimeDays", label: "Downtime (d)", numeric: true },
    { key: "cost", label: "Cost", numeric: true },
    { key: "treatment", label: "Treatment" },
    { key: "nextDue", label: "Next Due" },
  ];

  return (
    <div className="space-y-4">
      {/* Standardized Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tag, asset, or description..."
              className="h-8 pl-8 text-xs bg-background"
            />
          </div>

          <div className="w-40">
            <SearchableSelect
              options={departmentOptions}
              value={department}
              onChange={setDepartment}
              placeholder="All departments"
              searchPlaceholder="Search department..."
              className="h-8"
            />
          </div>

          <div className="w-40">
            <SearchableSelect
              options={typeOptions}
              value={typeFilter}
              onChange={setTypeFilter}
              placeholder="All types"
              searchPlaceholder="Search type..."
              className="h-8"
            />
          </div>

          <div className="w-40">
            <SearchableSelect
              options={treatmentOptions}
              value={treatment}
              onChange={setTreatment}
              placeholder="All treatments"
              searchPlaceholder="Search treatment..."
              className="h-8"
            />
          </div>

          <div className="w-40">
            <SearchableSelect
              options={vendorOptions}
              value={vendor}
              onChange={setVendor}
              placeholder="All vendors"
              searchPlaceholder="Search vendor..."
              className="h-8"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground whitespace-nowrap">Date:</span>
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="Maintenance from date"
              className="h-8 w-36 text-xs font-mono bg-background"
            />
            <span className="text-[11px] text-muted-foreground">&ndash;</span>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="Maintenance to date"
              className="h-8 w-36 text-xs font-mono bg-background"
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
          {filteredAndSortedRows.length === 1 ? "record" : "records"}
        </span>
      </div>

      {/* Table */}
      <div className="bg-card border rounded-xl shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="border-b font-semibold text-muted-foreground bg-muted/40 uppercase tracking-wider text-[10px]">
              <tr>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className={`py-3 px-3 ${col.numeric ? "text-right" : "text-left"}`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(col.key)}
                      className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-foreground transition-colors ${
                        col.numeric ? "flex-row-reverse" : ""
                      }`}
                    >
                      <span>{col.label}</span>
                      <SortIcon columnKey={col.key} activeKey={sortKey} direction={sortDir} />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {filteredAndSortedRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-10 text-center text-muted-foreground">
                    {hasActiveFilters
                      ? "No maintenance records match the current filters."
                      : "No maintenance log records found."}
                  </td>
                </tr>
              ) : (
                <>
                  {filteredAndSortedRows.map((r) => (
                    <tr key={r.id} className="hover:bg-muted/20 transition-colors">
                      <td className="py-2.5 px-3 font-mono text-muted-foreground">{r.date}</td>
                      <td className="py-2.5 px-3 font-mono font-medium text-foreground">
                        {r.assetTag}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-foreground">{r.assetName}</td>
                      <td className="py-2.5 px-3 text-foreground">{r.department}</td>
                      <td className="py-2.5 px-3 text-foreground">{r.type}</td>
                      <td
                        className="py-2.5 px-3 text-foreground max-w-[260px] truncate"
                        title={r.description}
                      >
                        {r.description}
                      </td>
                      <td className="py-2.5 px-3 text-muted-foreground">{r.vendor}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-foreground">
                        {r.downtimeDays !== null ? r.downtimeDays : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-foreground">
                        {fmtNum(r.cost)}
                      </td>
                      <td className="py-2.5 px-3 text-foreground">{r.treatment}</td>
                      <td className="py-2.5 px-3 font-mono text-muted-foreground">{r.nextDue}</td>
                    </tr>
                  ))}

                  <tr className="bg-muted/30 font-bold border-t-2 border-border/80">
                    <td colSpan={5} className="py-3 px-3 text-foreground">
                      Total
                    </td>
                    <td colSpan={3} className="py-3 px-3 text-foreground">
                      Expensed {fmtPeso(filteredSummary.expensedTotal)} &middot; Capitalised{" "}
                      {fmtPeso(filteredSummary.capitalisedTotal)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-foreground">
                      {fmtNum(filteredSummary.totalCost)}
                    </td>
                    <td colSpan={2} className="py-3 px-3"></td>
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
