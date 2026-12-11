"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn, formatNumber } from "@/lib/utils";

export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;
export const ALL_PAGE_SIZE = 0;

export function pageCountFor(total: number, pageSize: number): number {
  return pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
}

export function pageSlice<T>(rows: T[], page: number, pageSize: number): T[] {
  if (pageSize <= 0) return rows;
  const safe = Math.min(Math.max(page, 1), pageCountFor(rows.length, pageSize));
  const start = (safe - 1) * pageSize;
  return rows.slice(start, start + pageSize);
}

export function TablePager({ page, pageCount, total, pageSize, onPageChange, onPageSizeChange, pageSizeOptions = PAGE_SIZE_OPTIONS, allowAll = true, isLoading, className }: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
  allowAll?: boolean;
  isLoading?: boolean;
  className?: string;
}) {
  const safePage = Math.min(Math.max(page, 1), Math.max(pageCount, 1));
  if (total === 0) return null;

  const effectiveSize = pageSize > 0 ? pageSize : total;
  const first = (safePage - 1) * effectiveSize + 1;
  const last = Math.min(safePage * effectiveSize, total);
  const sizes = [...pageSizeOptions];
  if (pageSize > 0 && !sizes.includes(pageSize)) sizes.push(pageSize);
  sizes.sort((a, b) => a - b);

  function commit(raw: string, input: HTMLInputElement) {
    const wanted = Number(raw);
    if (!Number.isFinite(wanted) || wanted < 1) {
      input.value = String(safePage);
      return;
    }
    const target = Math.min(Math.round(wanted), pageCount);
    input.value = String(target);
    if (target !== safePage) onPageChange(target);
  }

  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground", className)}>
      <span aria-live="polite">Showing {formatNumber(first)}–{formatNumber(last)} of {formatNumber(total)}</span>
      <div className="flex flex-wrap items-center gap-3">
        {onPageSizeChange ? (
          <label className="flex items-center gap-2 text-xs">
            <span className="whitespace-nowrap">Rows per page</span>
            <Select value={pageSize === ALL_PAGE_SIZE ? "all" : String(pageSize)} onValueChange={(value) => onPageSizeChange(value === "all" ? ALL_PAGE_SIZE : Number(value))}>
              <SelectTrigger className="h-8 w-[84px]" aria-label="Rows per page"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-60">
                {sizes.map((size) => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}
                {allowAll ? <SelectItem value="all">All</SelectItem> : null}
              </SelectContent>
            </Select>
          </label>
        ) : null}
        {pageCount > 1 ? (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Previous page" disabled={safePage <= 1 || isLoading} onClick={() => onPageChange(safePage - 1)}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <span className="flex items-center gap-1">
              <Input
                key={safePage}
                inputMode="numeric"
                aria-label="Page number"
                className="h-8 w-12 px-1 text-center tabular-nums"
                defaultValue={safePage}
                disabled={isLoading}
                onChange={(event) => { event.currentTarget.value = event.currentTarget.value.replace(/[^\d]/g, ""); }}
                onBlur={(event) => commit(event.currentTarget.value, event.currentTarget)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commit(event.currentTarget.value, event.currentTarget);
                  }
                }}
              />
              <span className="whitespace-nowrap tabular-nums">of {pageCount}</span>
            </span>
            <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Next page" disabled={safePage >= pageCount || isLoading} onClick={() => onPageChange(safePage + 1)}>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
