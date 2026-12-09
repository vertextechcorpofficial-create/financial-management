"use client";

import React from "react";
import { RotateCcw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useEmployeeClearance,
  type AssetsHeldFilter,
} from "./hooks/useEmployeeClearance";
import EmployeeClearanceKPICards from "./components/EmployeeClearanceKPICards";
import EmployeeClearanceTable from "./components/EmployeeClearanceTable";
import { SearchableSelect } from "./components/SearchableSelect";

const STATUS_OPTIONS = [
  { label: "All statuses", value: "all" },
  { label: "Active", value: "Active" },
  { label: "In clearance", value: "In clearance" },
  { label: "Cleared", value: "Cleared" },
];

const ASSETS_HELD_OPTIONS = [
  { label: "All asset holdings", value: "all" },
  { label: "With assets", value: "with_assets" },
  { label: "No assets", value: "no_assets" },
];

export default function EmployeeClearanceModule() {
  const {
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
  } = useEmployeeClearance();

  if (isLoading) {
    return (
      <div className="p-6 md:p-8 space-y-6 max-w-[1400px] mx-auto min-h-screen">
        <div className="space-y-2">
          <Skeleton className="h-9 w-56" />
          <Skeleton className="h-3.5 w-96" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-card border rounded-xl p-4 space-y-3 shadow-2xs">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-20" />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          <Skeleton className="h-9 w-64 rounded-md" />
          <Skeleton className="h-9 w-44 rounded-md" />
          <Skeleton className="h-9 w-40 rounded-md" />
          <Skeleton className="h-9 w-44 rounded-md" />
        </div>
        <div className="bg-card border rounded-xl p-5 space-y-3 shadow-2xs">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full rounded-md" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-8 text-center space-y-4">
        <div className="p-4 rounded-xl bg-destructive/10 text-destructive border border-destructive/20 inline-block max-w-md">
          <p className="font-semibold text-sm">{error || "Failed to load employee clearance."}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-[1400px] mx-auto min-h-screen">
      {/* Title & Description */}
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          Employee clearance
        </h1>
        <p className="text-xs text-muted-foreground mt-1">
          Before an employee leaves, every asset they hold must be returned, reassigned, or reported lost.
        </p>
      </div>

      {/* Top 4 KPI Metric Cards */}
      <EmployeeClearanceKPICards kpis={data.kpis} />

      {/* Search & Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search employee, department, or status..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 h-9 text-xs bg-background"
          />
        </div>

        <div className="w-48">
          <SearchableSelect
            options={departmentOptions}
            value={departmentFilter}
            onChange={setDepartmentFilter}
            placeholder="Department"
            searchPlaceholder="Search department..."
            className="h-9"
          />
        </div>

        <div className="w-40">
          <SearchableSelect
            options={STATUS_OPTIONS}
            value={statusFilter}
            onChange={setStatusFilter}
            placeholder="Status"
            searchPlaceholder="Search status..."
            className="h-9"
          />
        </div>

        <div className="w-44">
          <SearchableSelect
            options={ASSETS_HELD_OPTIONS}
            value={assetsHeldFilter}
            onChange={(val) => setAssetsHeldFilter(val as AssetsHeldFilter)}
            placeholder="Assets held"
            searchPlaceholder="Filter assets..."
            className="h-9"
          />
        </div>

        {hasActiveFilters && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={resetFilters}
            className="h-9 text-xs gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset filters
          </Button>
        )}
      </div>

      {/* Main Table */}
      <EmployeeClearanceTable
        employees={filteredEmployees}
        sortKey={sortKey}
        sortDir={sortDir}
        onSort={toggleSort}
      />
    </div>
  );
}
