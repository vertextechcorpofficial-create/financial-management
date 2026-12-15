"use client";

import * as React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DailyCollectionReceipt, TurnoverRow } from "../types";
import { formatAmount, formatPeso } from "../utils/formatters";

interface DailyCollectionsBottomRowProps {
  turnoverItems: TurnoverRow[];
  turnoverCwtAmount: number;
  receipts: DailyCollectionReceipt[];
}

function getReceiptStatusStyle(status: string) {
  const lower = status.toLowerCase();
  if (lower.includes("void") || lower.includes("dishonor") || lower.includes("revers")) {
    return {
      pill: "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300",
      dot: "bg-red-500",
    };
  }
  return {
    pill: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    dot: "bg-emerald-500",
  };
}

export function DailyCollectionsBottomRow({
  turnoverItems,
  turnoverCwtAmount,
  receipts,
}: DailyCollectionsBottomRowProps) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Turnover to other modules */}
      <Card className="border-border/70 shadow-xs">
        <CardHeader className="space-y-1 pb-3">
          <CardTitle className="text-sm font-semibold">
            Turnover to other modules
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            What today&apos;s receipts hand off — reconciliation happens in those
            modules.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="divide-y divide-border/60">
            {turnoverItems.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: item.dotColor }}
                  />
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-foreground">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-semibold tabular-nums text-foreground">
                  {formatPeso(item.amount)}
                </span>
              </div>
            ))}
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-3 pt-1 text-xs">
            <span className="text-muted-foreground">
              CWT certificates (non-cash) — BIR 2307 Schedule
            </span>
            <span className="font-semibold tabular-nums text-foreground">
              {formatPeso(turnoverCwtAmount)}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Receipts */}
      <Card className="border-border/70 shadow-xs">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">Receipts</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-lg border border-border/70">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Customer
                  </TableHead>
                  <TableHead className="w-[100px] text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Cash
                  </TableHead>
                  <TableHead className="w-[90px] text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    CWT
                  </TableHead>
                  <TableHead className="w-[105px] text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Status
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {receipts.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      No receipts posted on this date.
                    </TableCell>
                  </TableRow>
                ) : (
                  receipts.map((rcpt) => {
                    const style = getReceiptStatusStyle(rcpt.status);
                    return (
                      <TableRow key={rcpt.id}>
                        <TableCell>
                          <div className="space-y-0.5">
                            <div className="text-xs font-medium text-foreground">
                              {rcpt.customerName || "—"}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              <span className="font-mono">
                                {rcpt.collectionNo || "—"}
                              </span>
                              {rcpt.channel ? ` · ${rcpt.channel}` : ""}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums text-foreground">
                          {formatAmount(rcpt.cashAmount)}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                          {rcpt.cwtAmount > 0 ? formatAmount(rcpt.cwtAmount) : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${style.pill}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${style.dot}`}
                            />
                            {rcpt.status}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
