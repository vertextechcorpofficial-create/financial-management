"use client";

import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatCurrency } from "@/lib/utils";

import { phtDisplayDate } from "../../check-clearing-management/pht";
import { statusLabel } from "../constants";
import type { CheckRow } from "../types";

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words">{children}</dd>
    </div>
  );
}

/**
 * Read-only detail for one check, opened from the table row. Everything here ships with
 * the row, so opening a check never triggers another read of the register.
 */
export function CheckDetailDialog({ row, onClose }: { row: CheckRow | null; onClose: () => void }) {
  const counterpartyLabel = row?.direction === "ISSUED" ? "Payee" : "Payor";
  const counterparty = (row?.direction === "ISSUED" ? row?.payee : row?.payor) ?? "Unknown";

  return (
    <Dialog open={row !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent showCloseButton={false} className="w-[95vw] rounded-2xl p-0 sm:max-w-[720px]">
        {row ? (
          <div className="flex max-h-[85vh] flex-col overflow-hidden">
            <DialogHeader className="border-b px-6 py-4">
              <DialogTitle className="line-clamp-1 font-mono text-base tabular-nums">
                {row.checkNo || "Check detail"}
              </DialogTitle>
              <DialogDescription className="line-clamp-2 max-w-md">
                {row.direction === "ISSUED" ? "Issued" : "Received"} · {counterparty}
              </DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
              <dl className="grid grid-cols-1 gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
                <Detail label="Direction">
                  <Badge variant="outline" className="text-[11px] font-semibold">
                    {row.direction === "ISSUED" ? "Issued" : "Received"}
                  </Badge>
                </Detail>
                <Detail label="Status">
                  <Badge variant="outline" className="text-[11px] font-semibold">
                    {statusLabel(row.status)}
                  </Badge>
                </Detail>
                <Detail label="Check date">{row.checkDate ? phtDisplayDate(row.checkDate) : "—"}</Detail>
                <Detail label="Amount">
                  <span className="font-medium tabular-nums">{formatCurrency(row.amount)}</span>
                </Detail>
                <Detail label={counterpartyLabel}>{counterparty}</Detail>
                <Detail label="Bank">{row.bank || "—"}</Detail>
                <Detail label="Deposit slip">{row.depositNo ?? "—"}</Detail>
                <Detail label="Slip date">{row.depositDate ? phtDisplayDate(row.depositDate) : "—"}</Detail>
                <Detail label="Slip status">{row.depositStatus ? statusLabel(row.depositStatus) : "—"}</Detail>
                <Detail label="Source">{row.sourceRef || "—"}</Detail>
                {row.releasedAt ? <Detail label="Released">{phtDisplayDate(row.releasedAt)}</Detail> : null}
                {row.depositedAt ? <Detail label="Deposited">{phtDisplayDate(row.depositedAt)}</Detail> : null}
                {row.clearedAt ? <Detail label="Cleared">{phtDisplayDate(row.clearedAt)}</Detail> : null}
              </dl>
            </div>

            <DialogFooter className="border-t bg-muted/20 px-6 py-4">
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Close
                </Button>
              </DialogClose>
            </DialogFooter>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
