"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertTriangle, ExternalLink } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { PeriodCloseData } from "../types";

interface PeriodCloseKPICardsProps {
  data: PeriodCloseData;
}

const formatPeso = (val: number) =>
  `₱${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function PeriodCloseKPICards({ data }: PeriodCloseKPICardsProps) {
  const [variancesOpen, setVariancesOpen] = useState(false);
  const variances = data.variances || [];

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* 1. Closed Through */}
        <div className="rounded-xl p-5 shadow-2xs bg-primary text-primary-foreground border border-primary space-y-1">
          <span className="text-[10px] font-bold tracking-wider uppercase opacity-80 block">
            CLOSED THROUGH
          </span>
          <div className="text-2xl font-bold font-mono tracking-tight">
            {data.closedThroughLabel || "None"}
          </div>
        </div>

        {/* 2. Open Period */}
        <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-1">
          <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase block">
            OPEN PERIOD
          </span>
          <div className="text-2xl font-bold font-mono tracking-tight text-foreground">
            {data.openPeriodLabel || "Nov 2026"}
          </div>
        </div>

        {/* 3. Last Closed By */}
        <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-1">
          <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase block">
            LAST CLOSED BY
          </span>
          <div className="text-sm font-semibold text-foreground pt-1 truncate">
            {data.lastClosedBy || "—"}
          </div>
        </div>

        {/* 4. Posted vs Register with Variances Drill-Down */}
        <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-1">
          <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase block">
            POSTED VS REGISTER
          </span>
          <div className="pt-1 flex items-center justify-between gap-2">
            {data.postedVsRegister === "Reconciled" ? (
              <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                RECONCILED &#10003;
              </span>
            ) : (
              <>
                <span className="text-sm font-bold text-destructive">
                  {data.varianceCount} VARIANCE(S)
                </span>
                <button
                  type="button"
                  onClick={() => setVariancesOpen(true)}
                  className="text-xs font-semibold text-primary hover:underline cursor-pointer shrink-0"
                >
                  Variances &rarr;
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Variances Drill-Down Dialog */}
      <Dialog open={variancesOpen} onOpenChange={setVariancesOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-destructive" />
              Posted vs. Register Variances ({variances.length})
            </DialogTitle>
            <DialogDescription className="text-xs">
              Assets whose closed-period posted carrying amount differs from the current register.
              Review each item to verify whether a backdated registration or post-posting edit
              occurred.
            </DialogDescription>
          </DialogHeader>

          <ScrollArea className="min-h-0 flex-1 rounded-xl border">
            <table className="w-full text-xs text-left">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur border-b font-semibold text-muted-foreground uppercase text-[10px]">
                <tr>
                  <th className="py-2.5 px-3">Asset</th>
                  <th className="py-2.5 px-3">Month</th>
                  <th className="py-2.5 px-3 text-right">Posted</th>
                  <th className="py-2.5 px-3 text-right">Current</th>
                  <th className="py-2.5 px-3 text-right">Variance</th>
                  <th className="py-2.5 px-3">Cause</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {variances.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-muted-foreground">
                      No variances found.
                    </td>
                  </tr>
                ) : (
                  variances.map((v) => (
                    <tr key={v.id} className="hover:bg-muted/20">
                      <td className="py-2.5 px-3">
                        <Link
                          href={`/fm/asset-management/registration/${v.assetId}`}
                          className="inline-flex items-center gap-1 font-mono font-bold text-primary hover:underline"
                        >
                          {v.assetTag}
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                        <div className="text-[11px] text-muted-foreground truncate max-w-[180px]">
                          {v.itemName}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap">{v.periodLabel}</td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {formatPeso(v.postedAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {formatPeso(v.currentAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-destructive">
                        {v.varianceAmount >= 0 ? "+" : "-"}
                        {formatPeso(Math.abs(v.varianceAmount))}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-muted-foreground">{v.cause}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </>
  );
}
