"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, RotateCcw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "./SearchableSelect";
import type { AssetRegisterReport, AssetRegisterRow } from "../types";

const fmtNum = (val?: number | null) => {
  if (val === null || val === undefined || Math.abs(val) < 0.005) return "—";
  const abs = Math.abs(val).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `(${abs})` : abs;
};

type RegisterSortKey =
  | "assetTag"
  | "rfid"
  | "assetName"
  | "itemType"
  | "classification"
  | "department"
  | "assignedTo"
  | "condition"
  | "acquired"
  | "cost"
  | "accumDep"
  | "accumImp"
  | "projectedValue"
  | "status";

type SortDir = "asc" | "desc";

const NUMERIC_KEYS = new Set<RegisterSortKey>([
  "cost",
  "accumDep",
  "accumImp",
  "projectedValue",
]);

function SortIcon({
  columnKey,
  activeKey,
  direction,
}: {
  columnKey: RegisterSortKey;
  activeKey: RegisterSortKey;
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

interface AssetRegisterTabProps {
  report: AssetRegisterReport;
}

export default function AssetRegisterTab({ report }: AssetRegisterTabProps) {
  const [search, setSearch] = useState("");
  const [classification, setClassification] = useState("ALL");
  const [department, setDepartment] = useState("ALL");
  const [condition, setCondition] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [acquiredFrom, setAcquiredFrom] = useState("");
  const [acquiredTo, setAcquiredTo] = useState("");
  const [sortKey, setSortKey] = useState<RegisterSortKey>("assetTag");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const classificationOptions = useMemo(() => {
    const uniq = Array.from(new Set(report.rows.map((r) => r.classification).filter(Boolean))).sort();
    return [{ label: "All classifications", value: "ALL" }, ...uniq.map((v) => ({ label: v, value: v }))];
  }, [report.rows]);

  const departmentOptions = useMemo(() => {
    const uniq = Array.from(new Set(report.rows.map((r) => r.department).filter(Boolean))).sort();
    return [{ label: "All departments", value: "ALL" }, ...uniq.map((v) => ({ label: v, value: v }))];
  }, [report.rows]);

  const conditionOptions = useMemo(() => {
    const uniq = Array.from(
      new Set(report.rows.map((r) => r.condition).filter((v) => Boolean(v) && v !== "—"))
    ).sort();
    return [{ label: "All conditions", value: "ALL" }, ...uniq.map((v) => ({ label: v, value: v }))];
  }, [report.rows]);

  const statusOptions = useMemo(() => {
    const uniq = Array.from(new Set(report.rows.map((r) => r.status).filter(Boolean))).sort();
    return [{ label: "All statuses", value: "ALL" }, ...uniq.map((v) => ({ label: v, value: v }))];
  }, [report.rows]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      classification !== "ALL" ||
      department !== "ALL" ||
      condition !== "ALL" ||
      status !== "ALL" ||
      acquiredFrom ||
      acquiredTo
  );

  const handleResetFilters = () => {
    setSearch("");
    setClassification("ALL");
    setDepartment("ALL");
    setCondition("ALL");
    setStatus("ALL");
    setAcquiredFrom("");
    setAcquiredTo("");
  };

  const handleSort = (key: RegisterSortKey) => {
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
      if (department !== "ALL" && r.department !== department) return false;
      if (condition !== "ALL" && r.condition !== condition) return false;
      if (status !== "ALL" && r.status !== status) return false;
      if (acquiredFrom) {
        if (!r.acquired || r.acquired === "—" || r.acquired < acquiredFrom) return false;
      }
      if (acquiredTo) {
        if (!r.acquired || r.acquired === "—" || r.acquired > acquiredTo) return false;
      }
      if (q) {
        const hay = `${r.assetTag} ${r.rfid} ${r.assetName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    return filtered.slice().sort((a: AssetRegisterRow, b: AssetRegisterRow) => {
      if (NUMERIC_KEYS.has(sortKey)) {
        return (Number(a[sortKey] || 0) - Number(b[sortKey] || 0)) * mult;
      }
      return String(a[sortKey] || "").localeCompare(String(b[sortKey] || "")) * mult;
    });
  }, [
    report.rows,
    search,
    classification,
    department,
    condition,
    status,
    acquiredFrom,
    acquiredTo,
    sortKey,
    sortDir,
  ]);

  const filteredTotals = useMemo(() => {
    return filteredAndSortedRows.reduce(
      (acc, r) => {
        if (!r.isInUse) return acc;
        acc.cost += r.cost;
        acc.accumDep += r.accumDep;
        acc.accumImp += r.accumImp;
        acc.projectedValue += r.projectedValue;
        return acc;
      },
      { cost: 0, accumDep: 0, accumImp: 0, projectedValue: 0 }
    );
  }, [filteredAndSortedRows]);

  const columns: { key: RegisterSortKey; label: string; numeric?: boolean }[] = [
    { key: "assetTag", label: "Asset Tag" },
    { key: "rfid", label: "RFID" },
    { key: "assetName", label: "Asset" },
    { key: "itemType", label: "Item Type" },
    { key: "classification", label: "Classification" },
    { key: "department", label: "Department" },
    { key: "assignedTo", label: "Assigned To" },
    { key: "condition", label: "Condition" },
    { key: "acquired", label: "Acquired" },
    { key: "cost", label: "Cost", numeric: true },
    { key: "accumDep", label: "Accum. Dep.", numeric: true },
    { key: "accumImp", label: "Accum. Imp.", numeric: true },
    { key: "projectedValue", label: "Projected Value", numeric: true },
    { key: "status", label: "Status" },
  ];

  return (
    <div className="space-y-4">
      {/* Standardized Filter Bar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search asset tag, RFID, or asset name..."
                className="h-8 pl-8 text-xs bg-background"
              />
            </div>

            <div className="w-44">
              <SearchableSelect
                options={classificationOptions}
                value={classification}
                onChange={setClassification}
                placeholder="All classifications"
                searchPlaceholder="Search classification..."
                className="h-8"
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

            <div className="w-36">
              <SearchableSelect
                options={conditionOptions}
                value={condition}
                onChange={setCondition}
                placeholder="All conditions"
                searchPlaceholder="Search condition..."
                className="h-8"
              />
            </div>

            <div className="w-36">
              <SearchableSelect
                options={statusOptions}
                value={status}
                onChange={setStatus}
                placeholder="All statuses"
                searchPlaceholder="Search status..."
                className="h-8"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground whitespace-nowrap">Acquired:</span>
              <Input
                type="date"
                value={acquiredFrom}
                onChange={(e) => setAcquiredFrom(e.target.value)}
                aria-label="Acquired from date"
                className="h-8 w-36 text-xs font-mono bg-background"
              />
              <span className="text-[11px] text-muted-foreground">&ndash;</span>
              <Input
                type="date"
                value={acquiredTo}
                onChange={(e) => setAcquiredTo(e.target.value)}
                aria-label="Acquired to date"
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
            {filteredAndSortedRows.length === 1 ? "asset" : "assets"}
          </span>
        </div>
      </div>

      {/* Table */}
      <div className="bg-card border rounded-xl shadow-2xs overflow-hidden w-full">
        <div className="w-full overflow-x-auto">
          <table className="w-full text-xs text-left whitespace-nowrap">
            <thead className="border-b font-semibold text-muted-foreground bg-muted/40 uppercase tracking-wider text-[10px]">
              <tr>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className={`py-2.5 px-2.5 ${col.numeric ? "text-right" : "text-left"}`}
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
                  <td colSpan={14} className="py-10 text-center text-muted-foreground">
                    {hasActiveFilters
                      ? "No assets match the current filters."
                      : "No assets found in the database."}
                  </td>
                </tr>
              ) : (
                <>
                  {filteredAndSortedRows.map((r) => (
                    <tr key={r.id} className="hover:bg-muted/20 transition-colors">
                      <td className="py-2.5 px-2.5 font-mono font-medium text-foreground">
                        {r.assetTag}
                      </td>
                      <td className="py-2.5 px-2.5 font-mono text-[11px] text-muted-foreground max-w-[140px] truncate" title={r.rfid}>
                        {r.rfid}
                      </td>
                      <td className="py-2.5 px-2.5 font-medium text-foreground max-w-[160px] truncate" title={r.assetName}>
                        {r.assetName}
                      </td>
                      <td className="py-2.5 px-2.5 text-muted-foreground">{r.itemType}</td>
                      <td className="py-2.5 px-2.5 text-muted-foreground">{r.classification}</td>
                      <td className="py-2.5 px-2.5 text-foreground">{r.department}</td>
                      <td className="py-2.5 px-2.5 text-foreground">{r.assignedTo}</td>
                      <td className="py-2.5 px-2.5 text-foreground">{r.condition}</td>
                      <td className="py-2.5 px-2.5 font-mono text-muted-foreground">{r.acquired}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono text-foreground">
                        {fmtNum(r.cost)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono text-foreground">
                        {fmtNum(r.accumDep)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono text-foreground">
                        {fmtNum(r.accumImp)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono font-medium text-foreground">
                        {fmtNum(r.projectedValue)}
                      </td>
                      <td className="py-2.5 px-2.5 pr-4 text-foreground whitespace-nowrap">{r.status}</td>
                    </tr>
                  ))}

                  {/* Total (in use) footer row */}
                  <tr className="bg-muted/30 font-bold border-t-2 border-border/80">
                    <td colSpan={9} className="py-3 px-2.5 text-foreground">
                      Total (in use)
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono text-foreground">
                      {fmtNum(filteredTotals.cost)}
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono text-foreground">
                      {fmtNum(filteredTotals.accumDep)}
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono text-foreground">
                      {fmtNum(filteredTotals.accumImp)}
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono text-foreground">
                      {fmtNum(filteredTotals.projectedValue)}
                    </td>
                    <td className="py-3 px-2.5 pr-4"></td>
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
