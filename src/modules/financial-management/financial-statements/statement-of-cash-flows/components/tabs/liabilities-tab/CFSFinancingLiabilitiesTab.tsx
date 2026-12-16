"use client";

import React from "react";
import { useCashFlowStudio } from "../../../providers/CashFlowStudioProvider";
import { formatPHP } from "../../../utils/cfs-format";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function CFSFinancingLiabilitiesTab() {
  const { data, filters } = useCashFlowStudio();
  const rows = data.financingLiabilities;
  const supplierFinance = data.supplierFinance;

  const hasNewLeases = rows.some((r) => (r.newLeases ?? 0) !== 0);
  const hasNotes = rows.some((r) => (r.ppeAcquiredNotes ?? 0) !== 0);
  const hasDebtToEquity = rows.some((r) => (r.debtConvertedEquity ?? 0) !== 0);
  const hasFx = rows.some((r) => (r.foreignExchange ?? 0) !== 0);
  const hasDividends = rows.some((r) => (r.dividendsDeclared ?? 0) !== 0);
  const hasInterest = rows.some((r) => (r.interestAccrued ?? 0) !== 0);
  const hasOther = rows.some((r) => (r.otherChanges ?? 0) !== 0);

  return (
    <div className="flex flex-col gap-6">
      {/* 1. Reconciliation of liabilities arising from financing activities (PAS 7.44A-44E) */}
      <div className="rounded-xl border border-border/80 bg-card p-6 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between pb-3 border-b border-muted">
          <h3 className="text-sm font-bold text-foreground">
            Reconciliation of liabilities arising from financing activities
          </h3>
          <span className="text-xs text-muted-foreground font-mono">
            PAS 7.44A–44E
          </span>
        </div>

        {rows.length > 0 ? (
          <div className="mt-5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
              PERIOD {filters.startDate} TO {filters.endDate}
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-b border-border/80">
                    <TableHead className="text-[11px] font-bold uppercase text-muted-foreground w-[220px]">
                      LIABILITY
                    </TableHead>
                    <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground">
                      OPENING
                    </TableHead>
                    <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground">
                      FINANCING CASH FLOWS
                    </TableHead>
                    {hasNewLeases && (
                      <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground">
                        NEW LEASES
                      </TableHead>
                    )}
                    {hasNotes && (
                      <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground">
                        PPE VIA NOTES
                      </TableHead>
                    )}
                    {hasDebtToEquity && (
                      <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground">
                        DEBT TO EQUITY
                      </TableHead>
                    )}
                    {hasFx && (
                      <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground">
                        FX
                      </TableHead>
                    )}
                    {hasDividends && (
                      <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground">
                        DIVIDENDS DECLARED
                      </TableHead>
                    )}
                    {hasInterest && (
                      <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground">
                        INTEREST ACCRUED
                      </TableHead>
                    )}
                    {hasOther && (
                      <TableHead className="text-right text-[11px] font-bold uppercase text-amber-500">
                        OTHER CHANGES
                      </TableHead>
                    )}
                    <TableHead className="text-right text-[11px] font-bold uppercase text-foreground">
                      CLOSING
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r, idx) => (
                    <TableRow
                      key={`${r.liabilityName}-${idx}`}
                      className="border-b border-border/40 text-xs hover:bg-muted/10"
                    >
                      <TableCell className="py-2.5 pl-2 font-medium">{r.liabilityName}</TableCell>
                      <TableCell className="text-right font-mono py-2.5">
                        {formatPHP(r.openingBalance)}
                      </TableCell>
                      <TableCell className="text-right font-mono py-2.5">
                        {formatPHP(r.financingCashFlows)}
                      </TableCell>
                      {hasNewLeases && (
                        <TableCell className="text-right font-mono py-2.5">
                          {formatPHP(r.newLeases)}
                        </TableCell>
                      )}
                      {hasNotes && (
                        <TableCell className="text-right font-mono py-2.5">
                          {formatPHP(r.ppeAcquiredNotes)}
                        </TableCell>
                      )}
                      {hasDebtToEquity && (
                        <TableCell className="text-right font-mono py-2.5">
                          {formatPHP(r.debtConvertedEquity)}
                        </TableCell>
                      )}
                      {hasFx && (
                        <TableCell className="text-right font-mono py-2.5">
                          {formatPHP(r.foreignExchange)}
                        </TableCell>
                      )}
                      {hasDividends && (
                        <TableCell className="text-right font-mono py-2.5">
                          {formatPHP(r.dividendsDeclared)}
                        </TableCell>
                      )}
                      {hasInterest && (
                        <TableCell className="text-right font-mono py-2.5">
                          {formatPHP(r.interestAccrued)}
                        </TableCell>
                      )}
                      {hasOther && (
                        <TableCell className="text-right font-mono py-2.5 text-amber-600">
                          {formatPHP(r.otherChanges)}
                        </TableCell>
                      )}
                      <TableCell className="text-right font-mono font-bold text-foreground py-2.5">
                        {formatPHP(r.closingBalance)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : (
          <div className="py-10 text-center text-xs text-muted-foreground">
            No financing liabilities reconciliation data returned by the API for {data.entity.name} ({filters.startDate} to {filters.endDate}).
          </div>
        )}
      </div>

      {/* 2. Supplier finance arrangements (PAS 7.44F-44H) — Shown only when the system sends supplier finance data */}
      {supplierFinance && supplierFinance.length > 0 && (
        <div className="rounded-xl border border-border/80 bg-card p-6 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between pb-3 border-b border-muted">
            <h3 className="text-sm font-bold text-foreground">
              Supplier finance arrangements
            </h3>
            <span className="text-xs text-muted-foreground font-mono">
              PAS 7.44F–44H
            </span>
          </div>

          <div className="mt-4 space-y-6">
            {supplierFinance.map((arr, idx) => (
              <div key={`sf-${idx}`} className="space-y-4">
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {arr.arrangementDescription}
                </p>

                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="border-b border-border/80">
                        <TableHead className="text-[11px] font-bold uppercase text-muted-foreground">
                          ARRANGEMENT DETAILS
                        </TableHead>
                        <TableHead className="text-right text-[11px] font-bold uppercase text-muted-foreground w-[160px]">
                          OPENING
                        </TableHead>
                        <TableHead className="text-right text-[11px] font-bold uppercase text-foreground w-[160px]">
                          CLOSING
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow className="border-b border-border/40 text-xs">
                        <TableCell className="py-2.5 pl-2 font-medium">
                          Carrying amount of financial liabilities under the arrangement
                        </TableCell>
                        <TableCell className="text-right font-mono py-2.5">
                          {formatPHP(arr.carryingAmountOpening)}
                        </TableCell>
                        <TableCell className="text-right font-mono font-semibold py-2.5 text-foreground">
                          {formatPHP(arr.carryingAmountClosing)}
                        </TableCell>
                      </TableRow>
                      <TableRow className="border-b border-border/40 text-xs">
                        <TableCell className="py-2.5 pl-4 text-muted-foreground">
                          — of which suppliers have already received payment from the finance provider
                        </TableCell>
                        <TableCell className="text-right font-mono py-2.5 text-muted-foreground">
                          —
                        </TableCell>
                        <TableCell className="text-right font-mono py-2.5 font-semibold text-foreground">
                          {formatPHP(arr.portionSuppliersPaidByProvider)}
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>

                <div className="space-y-2 text-xs border-t border-muted/80 pt-4">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground w-[240px] shrink-0">
                      Payment due dates vs comparable payables
                    </span>
                    <span className="font-semibold text-foreground">
                      {arr.paymentDueRangeAgainstComparable}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
                    <span className="text-muted-foreground w-[240px] shrink-0">
                      Non-cash changes
                    </span>
                    <span className="font-mono text-foreground">
                      {formatPHP(arr.nonCashChanges)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
