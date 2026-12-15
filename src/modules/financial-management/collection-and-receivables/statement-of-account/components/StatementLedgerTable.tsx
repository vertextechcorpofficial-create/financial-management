"use client";

import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { StatementLedgerLine } from "../types";
import { formatAmount, formatDateMMDDYYYY } from "../utils/formatters";

interface StatementLedgerTableProps {
  lines: StatementLedgerLine[];
}

export function StatementLedgerTable({ lines }: StatementLedgerTableProps) {
  return (
    <div className="space-y-2">
      <Card className="overflow-hidden border-border/70 shadow-xs">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableHead className="w-[120px] pl-5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Date
                  </TableHead>
                  <TableHead className="w-[155px] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Document
                  </TableHead>
                  <TableHead className="min-w-[260px] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Description
                  </TableHead>
                  <TableHead className="w-[140px] text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Charges
                  </TableHead>
                  <TableHead className="w-[160px] text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Payments / Credits
                  </TableHead>
                  <TableHead className="w-[150px] pr-5 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Running Balance
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="h-28 text-center text-sm text-muted-foreground"
                    >
                      No statement transactions found for this customer.
                    </TableCell>
                  </TableRow>
                ) : (
                  lines.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell className="pl-5 text-xs tabular-nums text-foreground">
                        {formatDateMMDDYYYY(line.date)}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {line.documentNo || "—"}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-0.5 py-0.5">
                          <div className="text-xs font-medium text-foreground">
                            {line.title || "—"}
                          </div>
                          {line.subtitle ? (
                            <div className="text-[11px] text-muted-foreground">
                              {line.subtitle}
                            </div>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums text-foreground">
                        {line.charges !== null ? formatAmount(line.charges) : ""}
                      </TableCell>
                      <TableCell className="text-right text-xs tabular-nums text-foreground">
                        {line.paymentsCredits !== null
                          ? formatAmount(line.paymentsCredits)
                          : ""}
                      </TableCell>
                      <TableCell className="pr-5 text-right text-xs font-semibold tabular-nums text-foreground">
                        {formatAmount(line.runningBalance)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <p className="px-1 text-[11px] text-muted-foreground">
        Customer-credit lines: a credit adds to the unapplied credit and a debit
        is its use, so the running balance is net of credits.
      </p>
    </div>
  );
}
