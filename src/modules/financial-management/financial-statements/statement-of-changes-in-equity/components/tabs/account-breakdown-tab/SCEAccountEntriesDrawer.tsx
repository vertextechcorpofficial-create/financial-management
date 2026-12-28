"use client";

import React, { useMemo } from "react";
import { useStatementOfChangesInEquity } from "../../../hooks/useStatementOfChangesInEquity";
import { formatCurrency } from "../../../utils/format";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

export function SCEAccountEntriesDrawer() {
  const {
    selectedDrillDownAccount,
    drillDownLines,
    isDrillDownLoading,
    closeDrillDown,
    filters,
    data,
  } = useStatementOfChangesInEquity();

  const isOpen = !!selectedDrillDownAccount;
  const glCode = selectedDrillDownAccount?.glCode || "";

  // Lookup the account from the report summary
  const accountInfo = useMemo(() => {
    return data?.accounts.find((a) => a.glCode === glCode);
  }, [data, glCode]);

  const beginningBalance = accountInfo?.beginningBalance || 0;
  const isDebitNormal = glCode === "3410" || glCode === "3510";

  // Compute Running Balance for each line
  const linesWithBalance = useMemo(() => {
    let running = beginningBalance;
    const computed = [];
    for (const line of drillDownLines) {
      const net = isDebitNormal
        ? (line.debit || 0) - (line.credit || 0)
        : (line.credit || 0) - (line.debit || 0);
      running += net;
      computed.push({
        ...line,
        runningBalance: running,
      });
    }
    return computed;
  }, [drillDownLines, beginningBalance, isDebitNormal]);

  const totalDebit = drillDownLines.reduce((acc, l) => acc + (l.debit || 0), 0);
  const totalCredit = drillDownLines.reduce((acc, l) => acc + (l.credit || 0), 0);

  // Reconcile KPI cards and footer strictly with the displayed ledger entries once loaded
  const netMovement = isDrillDownLoading
    ? (accountInfo?.netMovement || 0)
    : (isDebitNormal ? totalDebit - totalCredit : totalCredit - totalDebit);
  const endingBalance = isDrillDownLoading
    ? (accountInfo?.endingBalance || 0)
    : (linesWithBalance.length > 0
        ? linesWithBalance[linesWithBalance.length - 1].runningBalance
        : beginningBalance);

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && closeDrillDown()}>
      <SheetContent
        side="right"
        className="w-full sm:!max-w-3xl lg:!max-w-5xl flex flex-col p-6 sm:p-8 overflow-y-auto"
      >
        <SheetHeader className="border-b pb-4 text-left">
          <div className="text-xs uppercase font-semibold text-muted-foreground tracking-wider">
            GL {glCode} · {accountInfo?.category || "EQUITY"}
          </div>
          <SheetTitle className="text-xl font-bold text-foreground">
            {selectedDrillDownAccount?.title}
          </SheetTitle>
          <p className="text-xs text-muted-foreground">
            Posted journal entries ({filters.periodLabel}: {filters.startDate} – {filters.endDate})
          </p>
        </SheetHeader>

        {/* 3 Metric Summary Boxes */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 my-4">
          <div className="rounded-lg border bg-muted/20 p-3">
            <div className="text-[10px] font-semibold text-muted-foreground uppercase">
              BEGINNING
            </div>
            <div className="text-sm sm:text-base font-bold font-mono text-foreground mt-1">
              {formatCurrency(beginningBalance)}
            </div>
          </div>
          <div className="rounded-lg border bg-muted/20 p-3">
            <div className="text-[10px] font-semibold text-muted-foreground uppercase">
              NET MOVEMENT
            </div>
            <div className="text-sm sm:text-base font-bold font-mono text-foreground mt-1">
              {formatCurrency(netMovement)}
            </div>
          </div>
          <div className="rounded-lg border bg-muted/20 p-3">
            <div className="text-[10px] font-semibold text-muted-foreground uppercase">
              ENDING
            </div>
            <div className="text-sm sm:text-base font-bold font-mono text-foreground mt-1">
              {formatCurrency(endingBalance)}
            </div>
          </div>
        </div>

        {/* Running Balance Journal Table */}
        <div className="flex-1 overflow-x-auto border rounded-lg">
          {isDrillDownLoading ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              Loading entries...
            </div>
          ) : (
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b bg-muted/40 font-semibold text-muted-foreground">
                  <th className="py-2.5 px-3 whitespace-nowrap">DATE</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">JE NO.</th>
                  <th className="py-2.5 px-3 min-w-[240px]">DESCRIPTION</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">DEBIT</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">CREDIT</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">BALANCE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono">
                {/* Row 1: Beginning Balance */}
                <tr className="bg-muted/10 font-sans">
                  <td className="py-2 px-3 text-muted-foreground whitespace-nowrap">{filters.startDate}</td>
                  <td className="py-2 px-3 text-muted-foreground whitespace-nowrap">—</td>
                  <td className="py-2 px-3 font-medium text-foreground">Beginning balance</td>
                  <td className="py-2 px-3 text-right text-muted-foreground whitespace-nowrap">—</td>
                  <td className="py-2 px-3 text-right text-muted-foreground whitespace-nowrap">—</td>
                  <td className="py-2 px-3 text-right font-mono font-medium text-foreground whitespace-nowrap">
                    {formatCurrency(beginningBalance)}
                  </td>
                </tr>

                {/* In-period transaction rows */}
                {linesWithBalance.map((line) => (
                  <tr key={line.id} className="hover:bg-muted/20">
                    <td className="py-2 px-3 text-muted-foreground whitespace-nowrap">
                      {line.date.slice(0, 10)}
                    </td>
                    <td className="py-2 px-3 font-medium text-foreground whitespace-nowrap">
                      {line.jeNo}
                    </td>
                    <td className="py-2 px-3 font-sans text-foreground">{line.description}</td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {line.debit > 0 ? formatCurrency(line.debit) : "—"}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {line.credit > 0 ? formatCurrency(line.credit) : "—"}
                    </td>
                    <td className="py-2 px-3 text-right font-medium text-foreground whitespace-nowrap">
                      {formatCurrency(line.runningBalance)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {/* Final Row: Total Activity / Ending */}
                <tr className="border-t-2 font-bold bg-muted/30 font-sans">
                  <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">{filters.endDate}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap" colSpan={2}>
                    Total activity / ending
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                    {totalDebit > 0 ? formatCurrency(totalDebit) : "₱0.00"}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                    {totalCredit > 0 ? formatCurrency(totalCredit) : "₱0.00"}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-foreground whitespace-nowrap">
                    {formatCurrency(endingBalance)}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
