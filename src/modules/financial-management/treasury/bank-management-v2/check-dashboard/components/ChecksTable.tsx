"use client";

import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn, formatCurrency, formatNumber } from "@/lib/utils";

import { TablePager } from "../../check-clearing-management/components/TablePager";
import { STALE_DAYS, statusDotClass, statusLabel } from "../constants";
import { phtDisplayDate } from "../../check-clearing-management/pht";
import type { CheckRow } from "../types";

const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

function StatusBadge({ status }: { status: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium">
      <span className={cn("size-1.5 rounded-full", statusDotClass(status))} aria-hidden="true" />
      {statusLabel(status)}
    </span>
  );
}

function Days({ days }: { days: number | null }) {
  if (days === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="tabular-nums">
      {days} d{days > STALE_DAYS ? <span className="text-muted-foreground"> · stale</span> : null}
    </span>
  );
}

/**
 * The individual checks. The table is a drilldown target: the charts, the status legend
 * and the bank list all narrow it, and the chips above it say why it is narrower than the
 * period. Below `xl` the same rows render as cards, because eight columns at 375 px is
 * illegible however small the font.
 */
export function ChecksTable({
  rows,
  total,
  page,
  pageSize,
  isLoading,
  truncated,
  filters,
  headerActions,
  hasFilters,
  onOpen,
  onClearFilters,
  onPageChange,
  onPageSizeChange,
}: {
  rows: CheckRow[];
  total: number;
  page: number;
  pageSize: number;
  isLoading: boolean;
  truncated?: boolean;
  /** The table's own filter strip, rendered between the header and the rows. */
  filters?: ReactNode;
  headerActions?: ReactNode;
  hasFilters: boolean;
  onOpen: (row: CheckRow) => void;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  const pageCount = pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;

  return (
    <section
      aria-label="Check dashboard register"
      className="overflow-hidden rounded-2xl border border-border/50 border-t-[3px] border-t-amber-500/70 bg-card shadow-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Checks</h2>
          <p className="text-xs text-muted-foreground">
            {truncated
              ? "The register is longer than one bounded read, so the counts may undercount. Narrow the period to see all of it."
              : "Click a row for its details. The charts above read the same period."}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Badge variant="outline" className="tabular-nums text-[11px]">
            {formatNumber(total)} {total === 1 ? "check" : "checks"}
          </Badge>
          {headerActions}
        </div>
      </header>

      {filters}

      <div className="hidden xl:block">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Check</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Payee / payor</TableHead>
                <TableHead>Bank</TableHead>
                <TableHead>Deposit</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4 text-right">Days out</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && rows.length === 0 ? (
                Array.from({ length: 5 }).map((_, index) => (
                  <TableRow key={`skeleton-${index}`}>
                    <TableCell colSpan={8} className="pl-4">
                      <div className="h-6 w-full animate-pulse rounded bg-muted/60" aria-hidden="true" />
                    </TableCell>
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="pl-4">
                    <div className="flex flex-col items-center gap-2 py-10 text-center">
                      <p className="text-sm font-medium">No checks match this view</p>
                      <p className="max-w-sm text-xs text-muted-foreground">
                        {hasFilters
                          ? "The period and the drilldown leave nothing to show. Clear the filters to see the whole register for this period."
                          : "No check is dated inside this period. Widen the dates in the filter bar."}
                      </p>
                      {hasFilters ? (
                        <Button variant="outline" size="sm" onClick={onClearFilters}>
                          Clear filters
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow
                    key={row.id}
                    className="cursor-pointer"
                    tabIndex={0}
                    aria-label={`Open check ${row.checkNo}`}
                    onClick={() => onOpen(row)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onOpen(row);
                      }
                    }}
                  >
                    <TableCell className="pl-4">
                      <div className="font-medium tabular-nums">{row.checkNo}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {row.direction === "ISSUED" ? "Issued" : "Received"}
                        {row.receiptNo ? ` \u00b7 ${row.receiptNo}` : ""}
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">{phtDisplayDate(row.checkDate)}</TableCell>
                    <TableCell className="max-w-[220px] truncate">{(row.direction === "ISSUED" ? row.payee : row.payor) ?? "Unknown"}</TableCell>
                    <TableCell className="max-w-[200px]">
                      <div className="truncate font-medium text-foreground">{row.bankName ?? row.bank}</div>
                      {row.accountNumber ? (
                        <div className="truncate text-[11px] tabular-nums text-muted-foreground">{row.accountNumber}</div>
                      ) : row.origin === "COLLECTION" ? (
                        <div className="truncate text-[11px] text-muted-foreground">Drawee bank</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-[140px] truncate text-xs text-muted-foreground">{row.depositNo ?? "\u2014"}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCurrency(row.amount)}</TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <Days days={row.daysOutstanding} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {/* Mobile and tablet */}
        <div className="space-y-2 px-3 xl:hidden">
          {isLoading && rows.length === 0 ? (
            Array.from({ length: 4 }).map((_, index) => (
              <div key={`card-skeleton-${index}`} className="h-24 animate-pulse rounded-lg bg-muted/50" aria-hidden="true" />
            ))
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-10 text-center">
              <p className="text-sm font-medium">No checks match this view</p>
              <p className="text-xs text-muted-foreground">
                {hasFilters ? "Clear the filters to see the whole register for this period." : "Widen the dates in the filter bar."}
              </p>
              {hasFilters ? (
                <Button variant="outline" size="sm" onClick={onClearFilters}>
                  Clear filters
                </Button>
              ) : null}
            </div>
          ) : (
            rows.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onOpen(row)}
                aria-label={`Open check ${row.checkNo}`}
                className="w-full rounded-lg border border-border p-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {row.checkNo} · {row.direction === "ISSUED" ? "issued" : "received"}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {phtDisplayDate(row.checkDate)} · {(row.direction === "ISSUED" ? row.payee : row.payor) ?? "Unknown"}
                    </p>
                  </div>
                  <StatusBadge status={row.status} />
                </div>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {row.bank}
                  {row.depositNo ? ` \u00b7 ${row.depositNo}` : ""}
                </p>
                <div className="mt-2 flex items-center justify-between text-sm">
                  <span className="font-medium tabular-nums">{formatCurrency(row.amount)}</span>
                  <span className="text-xs text-muted-foreground">
                    <Days days={row.daysOutstanding} />
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      <div className="border-t border-border/50 px-4 py-3">
        <TablePager
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={pageSize}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          pageSizeOptions={PAGE_SIZE_OPTIONS}
          allowAll={false}
          isLoading={isLoading}
          className="border-0 px-0 py-0"
        />
      </div>
    </section>
  );
}
