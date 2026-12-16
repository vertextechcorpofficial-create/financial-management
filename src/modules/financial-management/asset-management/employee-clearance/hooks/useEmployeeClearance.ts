"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { toast } from "sonner";
import type { EmployeeClearanceData, EmployeeClearanceRecord } from "../types";
import { fetchEmployeeClearances } from "../providers/fetchProvider";

export type ClearanceSortKey =
  | "employee_name"
  | "department_name"
  | "assets_held_count"
  | "total_carrying_amount"
  | "status";

export type SortDirection = "asc" | "desc";
export type AssetsHeldFilter = "all" | "with_assets" | "no_assets";

export function useEmployeeClearance() {
  const [data, setData] = useState<EmployeeClearanceData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filter states
  const [searchQuery, setSearchQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [assetsHeldFilter, setAssetsHeldFilter] = useState<AssetsHeldFilter>("all");

  // Sort states
  const [sortKey, setSortKey] = useState<ClearanceSortKey>("employee_name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");

  const [selectedRecord, setSelectedRecord] = useState<EmployeeClearanceRecord | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await fetchEmployeeClearances();
      setData(res);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load employee clearance.";
      setError(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    departmentFilter !== "all" ||
    statusFilter !== "all" ||
    assetsHeldFilter !== "all";

  const resetFilters = useCallback(() => {
    setSearchQuery("");
    setDepartmentFilter("all");
    setStatusFilter("all");
    setAssetsHeldFilter("all");
  }, []);

  const toggleSort = useCallback(
    (key: ClearanceSortKey) => {
      if (sortKey === key) {
        setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
      } else {
        setSortKey(key);
        setSortDir("asc");
      }
    },
    [sortKey]
  );

  const departmentOptions = useMemo(() => {
    const names = new Set<string>();
    (data?.employees || []).forEach((e) => {
      if (e.department_name) names.add(e.department_name);
    });
    (data?.departments || []).forEach((d) => {
      if (d.department_name) names.add(d.department_name);
    });
    return [
      { label: "All departments", value: "all" },
      ...Array.from(names)
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ label: name, value: name })),
    ];
  }, [data]);

  const filteredEmployees = useMemo(() => {
    const list = (data?.employees || []).filter((emp) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesSearch =
          emp.employee_name.toLowerCase().includes(q) ||
          emp.department_name.toLowerCase().includes(q) ||
          emp.status.toLowerCase().includes(q);
        if (!matchesSearch) return false;
      }

      if (departmentFilter !== "all" && emp.department_name !== departmentFilter) {
        return false;
      }

      if (statusFilter !== "all" && emp.status.toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }

      if (assetsHeldFilter === "with_assets" && emp.assets_held_count <= 0) {
        return false;
      }
      if (assetsHeldFilter === "no_assets" && emp.assets_held_count > 0) {
        return false;
      }

      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortKey) {
        case "employee_name":
          return a.employee_name.localeCompare(b.employee_name) * mult;
        case "department_name":
          return a.department_name.localeCompare(b.department_name) * mult;
        case "assets_held_count":
          return (a.assets_held_count - b.assets_held_count) * mult;
        case "total_carrying_amount":
          return (a.total_carrying_amount - b.total_carrying_amount) * mult;
        case "status":
          return a.status.localeCompare(b.status) * mult;
        default:
          return 0;
      }
    });
  }, [
    data,
    searchQuery,
    departmentFilter,
    statusFilter,
    assetsHeldFilter,
    sortKey,
    sortDir,
  ]);

  const openEmployee = (record: EmployeeClearanceRecord) => {
    setSelectedRecord(record);
    setIsDetailOpen(true);
  };

  return {
    data,
    filteredEmployees,
    isLoading,
    error,
    searchQuery,
    setSearchQuery,
    departmentFilter,
    setDepartmentFilter,
    departmentOptions,
    statusFilter,
    setStatusFilter,
    assetsHeldFilter,
    setAssetsHeldFilter,
    hasActiveFilters,
    resetFilters,
    sortKey,
    sortDir,
    toggleSort,
    selectedRecord,
    setSelectedRecord,
    isDetailOpen,
    setIsDetailOpen,
    openEmployee,
    refresh: loadData,
  };
}
