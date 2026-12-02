"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/utils";

import type { ReconciliationRow } from "../types";
import { formatDateMDY } from "../pht";
import { Notice } from "./Notice";

type Props = {
  row: ReconciliationRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (row: ReconciliationRow, remarks: string, closeBooks: boolean) => Promise<ReconciliationRow | null>;
};

/**
 * Signing freezes the figures a period reported and optionally closes the books through period_end.
 * A period that still shows a difference cannot be signed: the server refuses it too.
 */
export function SignOffDialog({ row, open, onOpenChange, onConfirm }: Props) {
  const [remarks, setRemarks] = useState("");
  const [closeBooks, setCloseBooks] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open) {
      setRemarks("");
      setCloseBooks(false);
    }
  }, [open]);

  if (!row) return null;

  const reconciled = row.result === "RECONCILED" && Math.abs(row.difference) < 0.005;

  const submit = async () => {
    setIsSaving(true);
    try {
      const signed = await onConfirm(row, remarks, closeBooks);
      if (signed) {
        toast.success(
          closeBooks
            ? `Signed off and closed books through ${formatDateMDY(signed.periodEnd)}.`
            : `Signed off period ending ${formatDateMDY(signed.periodEnd)}.`,
        );
        onOpenChange(false);
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[85vh] w-[95vw] flex-col overflow-hidden rounded-2xl p-0 sm:max-w-[560px]"
      >
        <DialogHeader className="border-b border-border px-6 py-4">
          <DialogTitle className="text-base">
            Sign off {formatDateMDY(row.periodStart)} → {formatDateMDY(row.periodEnd)}
          </DialogTitle>
          <DialogDescription>
            Locks the saved balances for this period.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Closing balance</dt>
              <dd className="tabular-nums font-medium">{formatCurrency(row.closingBalance)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Difference</dt>
              <dd className={reconciled ? "tabular-nums font-medium" : "tabular-nums font-medium text-destructive"}>
                {formatCurrency(row.difference)}
              </dd>
            </div>
          </dl>

          {reconciled ? null : (
            <Notice tone="danger" title="Unresolved variance">
              This period has a variance of {formatCurrency(row.difference)}. Resolve it before signing off.
            </Notice>
          )}

          <div>
            <Label htmlFor="sign-off-remarks" className="mb-1.5 block text-xs font-medium text-muted-foreground">
              Remarks
            </Label>
            <Textarea
              id="sign-off-remarks"
              value={remarks}
              onChange={(event) => setRemarks(event.target.value)}
              placeholder="Optional sign-off notes"
              rows={3}
              className="resize-none"
              disabled={!reconciled || isSaving}
            />
          </div>

          <div className="rounded-lg border border-border/70 bg-muted/20 p-3.5">
            <div className="flex items-start gap-2.5">
              <Checkbox
                id="sign-off-close-books"
                checked={closeBooks}
                onCheckedChange={(checked) => setCloseBooks(checked === true)}
                disabled={!reconciled || isSaving}
                className="mt-0.5"
              />
              <div className="min-w-0 space-y-1">
                <Label htmlFor="sign-off-close-books" className="cursor-pointer text-xs font-semibold text-foreground">
                  Close books through {formatDateMDY(row.periodEnd)}
                </Label>
                <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                  Prevents posting or editing loan transactions dated on or before {formatDateMDY(row.periodEnd)}
                  {" "}(payments, reversals, encashments, prepayments, restructurings, payoffs, term edits, PAS 23, and
                  holidays).
                </p>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="border-t border-border bg-muted/20 px-6 py-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
            Cancel
          </Button>
          <span title={reconciled ? undefined : "Resolve variance before signing off"} className="inline-flex">
            <Button type="button" onClick={() => void submit()} disabled={!reconciled || isSaving}>
              {isSaving ? "Signing..." : closeBooks ? "Sign off & close books" : "Sign off"}
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
