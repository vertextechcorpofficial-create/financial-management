"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatCurrency } from "@/lib/utils";

import { phtDisplayDate } from "../../check-clearing-management/pht";
import { statusLabel } from "../constants";
import type { CheckRow } from "../types";

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border/50 py-1.5 last:border-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="max-w-[65%] truncate text-right text-sm tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * Read-only detail for one check, opened from the table row. Everything here ships with
 * the row, so opening a check never triggers another read of the register.
 */
export function CheckDetailDialog({ row, onClose }: { row: CheckRow | null; onClose: () => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="tabular-nums">{row?.checkNo ?? ""}</DialogTitle>
          <DialogDescription>
            {row ? `${row.direction === "ISSUED" ? "Issued" : "Received"} \u00b7 ${statusLabel(row.status)}` : ""}
          </DialogDescription>
        </DialogHeader>
        {row ? (
          <dl className="mt-1">
            <Field label="Check date" value={row.checkDate ? phtDisplayDate(row.checkDate) : "\u2014"} />
            <Field label="Bank" value={row.bank} />
            <Field label="Amount" value={formatCurrency(row.amount)} />
            <Field label={row.direction === "ISSUED" ? "Payee" : "Payor"} value={(row.direction === "ISSUED" ? row.payee : row.payor) ?? "Unknown"} />
            <Field label="Status" value={statusLabel(row.status)} />
            <Field label="Deposit slip" value={row.depositNo ?? "\u2014"} />
            <Field label="Slip date" value={row.depositDate ? phtDisplayDate(row.depositDate) : "\u2014"} />
            <Field
              label="Slip status"
              value={row.depositStatus ? statusLabel(row.depositStatus) : "\u2014"}
            />
            <Field label="Source" value={row.sourceRef} />
            {row.releasedAt ? <Field label="Released" value={phtDisplayDate(row.releasedAt)} /> : null}
            {row.depositedAt ? <Field label="Deposited" value={phtDisplayDate(row.depositedAt)} /> : null}
            {row.clearedAt ? <Field label="Cleared" value={phtDisplayDate(row.clearedAt)} /> : null}
          </dl>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
