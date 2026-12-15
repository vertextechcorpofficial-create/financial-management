"use client";

import * as React from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { BIR2307ScheduleRow } from "../types";
import { formatAmount, formatDateMMDDYYYY, formatPeso } from "../utils/formatters";

interface BIR2307ScheduleTableProps {
  rows: BIR2307ScheduleRow[];
  totalPostedTaxWithheld: number;
  verifyingCollectionNo: string | null;
  onVerify: (collectionNo: string) => Promise<boolean>;
}

function getStatusPillStyle(status: string) {
  const lower = status.toLowerCase();
  if (lower.includes("verif")) {
    return {
      pill: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
      dot: "bg-emerald-500",
    };
  }
  if (lower.includes("invalid") || lower.includes("void") || lower.includes("bounce")) {
    return {
      pill: "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300",
      dot: "bg-red-500",
    };
  }
  return {
    pill: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
    dot: "bg-indigo-500",
  };
}

export function BIR2307ScheduleTable({
  rows,
  totalPostedTaxWithheld,
  verifyingCollectionNo,
  onVerify,
}: BIR2307ScheduleTableProps) {
  const [confirmRow, setConfirmRow] = React.useState<BIR2307ScheduleRow | null>(
    null,
  );

  const handleConfirmVerify = async () => {
    if (!confirmRow) return;
    const colNo = confirmRow.collectionNo;
    setConfirmRow(null);
    await onVerify(colNo);
  };

  return (
    <>
      <Card className="overflow-hidden border-border/70 shadow-xs">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableHead className="w-[100px] pl-5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Quarter
                  </TableHead>
                  <TableHead className="w-[140px] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    CR
                  </TableHead>
                  <TableHead className="min-w-[210px] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Customer (Withholding Agent)
                  </TableHead>
                  <TableHead className="w-[145px] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    TIN
                  </TableHead>
                  <TableHead className="w-[90px] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    ATC
                  </TableHead>
                  <TableHead className="w-[135px] text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Income Payment
                  </TableHead>
                  <TableHead className="w-[125px] text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Tax Withheld
                  </TableHead>
                  <TableHead className="w-[180px] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    2307 Ref.
                  </TableHead>
                  <TableHead className="w-[165px] pr-5 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Certificate
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className="h-28 text-center text-sm text-muted-foreground"
                    >
                      No BIR Form 2307 certificates found for the selected
                      filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => {
                    const style = getStatusPillStyle(row.certificateStatus);
                    const isVerifying =
                      verifyingCollectionNo === row.collectionNo;
                    return (
                      <TableRow key={row.id}>
                        <TableCell className="pl-5 text-xs font-medium text-foreground">
                          {row.quarterLabel}
                        </TableCell>
                        <TableCell>
                          <div className="space-y-0.5">
                            <div className="font-mono text-xs text-foreground">
                              {row.collectionNo || "—"}
                            </div>
                            <div className="text-[11px] tabular-nums text-muted-foreground">
                              {formatDateMMDDYYYY(row.receiptDate)}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs font-medium text-foreground">
                          {row.customerName || "—"}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {row.tin || "—"}
                        </TableCell>
                        <TableCell>
                          <div className="space-y-0.5">
                            <div className="text-xs font-semibold text-foreground">
                              {row.atc || "—"}
                            </div>
                            {row.rateLabel ? (
                              <div className="text-[11px] text-muted-foreground">
                                {row.rateLabel}
                              </div>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums text-foreground">
                          {formatAmount(row.incomePayment)}
                        </TableCell>
                        <TableCell className="text-right text-xs font-semibold tabular-nums text-foreground">
                          {formatAmount(row.taxWithheld)}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {row.referenceNo || "—"}
                        </TableCell>
                        <TableCell className="pr-5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${style.pill}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${style.dot}`}
                              />
                              {row.certificateStatus}
                            </span>
                            {row.canVerify && row.collectionNo ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 cursor-pointer px-2 text-[11px] text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950/60"
                                disabled={isVerifying}
                                onClick={() => setConfirmRow(row)}
                              >
                                {isVerifying ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <>
                                    <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                                    Verify
                                  </>
                                )}
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
              <TableFooter className="bg-muted/20">
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="pl-5 text-xs font-semibold text-foreground"
                  >
                    Total creditable withholding tax (posted receipts)
                  </TableCell>
                  <TableCell className="text-right text-xs font-bold tabular-nums text-foreground">
                    {formatAmount(totalPostedTaxWithheld)}
                  </TableCell>
                  <TableCell colSpan={2} />
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        </CardContent>
      </Card>

      <AlertDialog
        open={Boolean(confirmRow)}
        onOpenChange={(open) => {
          if (!open) setConfirmRow(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Verify BIR Form 2307 certificate?</AlertDialogTitle>
            <AlertDialogDescription>
              Mark certificate{" "}
              <span className="font-mono font-medium text-foreground">
                {confirmRow?.referenceNo || confirmRow?.collectionNo}
              </span>{" "}
              from{" "}
              <span className="font-medium text-foreground">
                {confirmRow?.customerName}
              </span>{" "}
              ({formatPeso(confirmRow?.taxWithheld)}) as Verified against the
              original BIR Form 2307?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="cursor-pointer bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => void handleConfirmVerify()}
            >
              Mark as Verified
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
