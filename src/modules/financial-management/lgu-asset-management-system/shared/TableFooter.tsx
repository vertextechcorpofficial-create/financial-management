"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * One footer for every long list and table, so the whole module pages and reads the same way.
 * The register, custody, counts, disposal, reports and the admin lists all use this.
 */
export function TableFooter({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  selectedCount,
  noun = "row",
  pageSizes = [20, 50, 100],
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  /** When given, the left side reads like the register: how many rows are ticked. */
  selectedCount?: number;
  noun?: string;
  pageSizes?: number[];
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const sizes = pageSizes.includes(pageSize) ? pageSizes : [pageSize, ...pageSizes];

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        {selectedCount !== undefined
          ? selectedCount + " of " + total + " " + noun + "(s) selected."
          : total + " " + noun + "(s)."}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Rows per page</span>
          <select
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={String(pageSize)}
            onChange={(e) => onPageSizeChange && onPageSizeChange(Number(e.target.value))}
            disabled={!onPageSizeChange}
            aria-label="Rows per page"
          >
            {sizes.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <p className="text-sm">
          Page {page} of {pages}
        </p>
        <div className="flex gap-1">
          <Button variant="outline" size="icon" disabled={page <= 1} onClick={() => onPageChange(1)} aria-label="First page">
            <ChevronsLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" disabled={page >= pages} onClick={() => onPageChange(page + 1)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="icon" disabled={page >= pages} onClick={() => onPageChange(pages)} aria-label="Last page">
            <ChevronsRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
