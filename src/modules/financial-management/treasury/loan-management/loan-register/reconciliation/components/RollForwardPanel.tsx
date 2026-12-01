"use client";

import { useState } from "react";
import { Loader2, Save } from "lucide-react";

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
import { formatCurrency, cn } from "@/lib/utils";

import { formatDateMDY, phtDisplayStamp } from "../pht";
import type { ReconciliationRow, RollForward } from "../types";
import { RESULT_LABEL, RESULT_TONE } from "../constants";
import { DateField } from "./DateField";
import { Notice } from "./Notice";
import { StatusBadge } from "./StatusBadge";

type Props = {
  rollForward: RollForward | null;
  period: { periodStart: string; periodEnd: string };
  onPeriodChange: (next: { periodStart: string; periodEnd: string }) => void;
  onBuild: () => void;
  onSave: (remarks: string, closeBooks: boolean) => Promise<ReconciliationRow | null>;
  isBuilding: boolean;
  isSaving: boolean;
  today: string;
  lockedPeriodStart: string | null;
  lastReconciliationEnd: string | null;
};

const LOAN_STATUS_LABEL: Record<string, string> = {
  CURRENT: "Current",
  OVERDUE: "Overdue",
  PAID_OFF: "Paid off",
  PREPAID: "Prepaid",
};

function fmtSigned(value: number): string {
  if (Math.abs(value) < 0.005) return "—";
  return formatCurrency(value);
}

/** Build → verify Sub-ledger, 5-column Roll-Forward, and Cash Movements → save. */
export function RollForwardPanel({
  rollForward,
  period,
  onPeriodChange,
  onBuild,
  onSave,
  isBuilding,
  isSaving,
  today,
  lockedPeriodStart,
  lastReconciliationEnd,
}: Props) {
  const [remarks, setRemarks] = useState("");
  const [closeBooks, setCloseBooks] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saved, setSaved] = useState<ReconciliationRow | null>(null);

  const alreadyCaughtUp = Boolean(lockedPeriodStart && today && lockedPeriodStart > today);
  const periodValid =
    !alreadyCaughtUp &&
    Boolean(period.periodStart && period.periodEnd) &&
    period.periodStart <= period.periodEnd &&
    (!today || period.periodEnd <= today);
  const readOnly = rollForward?.readOnly ?? false;
  const reconciled = Boolean(
    rollForward && rollForward.result === "RECONCILED" && Math.abs(rollForward.difference) < 0.005,
  );

  async function handleSave() {
    const row = await onSave(remarks, reconciled && closeBooks);
    if (row) {
      setSaved(row);
      setRemarks("");
      setCloseBooks(false);
      setConfirmOpen(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border/60 bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0">
            <Label htmlFor="period-start" className="mb-1.5 block text-xs font-medium text-muted-foreground">
              Period from
              {lockedPeriodStart ? (
                <span className="ml-1.5 font-normal text-[11px] text-muted-foreground">(locked)</span>
              ) : null}
            </Label>
            <DateField
              id="period-start"
              value={period.periodStart}
              onChange={(value) => {
                if (lockedPeriodStart) return;
                onPeriodChange({
                  periodStart: value,
                  periodEnd: period.periodEnd && period.periodEnd < value ? value : period.periodEnd,
                });
              }}
              disabled={Boolean(lockedPeriodStart)}
              maxDate={today || undefined}
              placeholder="Start date"
              aria-label="Period start"
              className="w-full sm:w-[164px]"
            />
          </div>
          <div className="min-w-0">
            <Label htmlFor="period-end" className="mb-1.5 block text-xs font-medium text-muted-foreground">
              Period to
            </Label>
            <DateField
              id="period-end"
              value={period.periodEnd}
              onChange={(value) => onPeriodChange({ ...period, periodEnd: value })}
              disabled={alreadyCaughtUp}
              minDate={period.periodStart || undefined}
              maxDate={today || undefined}
              placeholder="End date"
              aria-label="Period end"
              className="w-full sm:w-[164px]"
            />
          </div>
          <Button
            type="button"
            onClick={onBuild}
            disabled={!periodValid || isBuilding}
            className="min-h-11 md:min-h-9"
          >
            {isBuilding ? <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" /> : null}
            {isBuilding ? "Building..." : "Build roll-forward"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {lockedPeriodStart && lastReconciliationEnd
            ? `Starts ${formatDateMDY(lockedPeriodStart)} (day after last reconciliation on ${formatDateMDY(lastReconciliationEnd)}). Select an end date up to ${formatDateMDY(today)}.`
            : "Calculates opening balances, period activity, sub-ledger totals, and cash movements. Nothing is saved until you click Save roll-forward."}
        </p>
        {alreadyCaughtUp ? (
          <Notice tone="info" title="Up to date" className="mt-2">
            All periods are reconciled through {formatDateMDY(lastReconciliationEnd)}.
          </Notice>
        ) : !periodValid ? (
          <Notice tone="danger" title="Invalid date range" className="mt-2">
            End date must be between {formatDateMDY(period.periodStart)} and {formatDateMDY(today)}.
          </Notice>
        ) : null}
        {readOnly ? (
          <Notice tone="warning" title={`Closed through ${formatDateMDY(rollForward?.lockedThrough)}`} className="mt-2">
            This period is closed and read-only. You can view it, but cannot save or sign off.
          </Notice>
        ) : null}
      </div>

      {rollForward ? (
        <div className="space-y-4">
          {/* 1. Multi-Column Period Roll-Forward */}
          <div className="overflow-hidden rounded-lg border border-border/60 bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">
                  Period Roll-Forward · {formatDateMDY(rollForward.periodStart)} to {formatDateMDY(rollForward.periodEnd)}
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {rollForward.accounts.map((account) => account.title ?? `Account ${account.coaId}`).join(" · ")}
                </p>
              </div>
              <StatusBadge tone={RESULT_TONE[rollForward.result]}>{RESULT_LABEL[rollForward.result]}</StatusBadge>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-xs">
                <thead>
                  <tr className="border-b border-border/60 bg-muted/25 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2.5">Movement / Balance</th>
                    <th className="px-3 py-2.5 text-right">Principal Payable</th>
                    <th className="px-3 py-2.5 text-right">Accrued Interest</th>
                    <th className="px-3 py-2.5 text-right">Unamortized Costs</th>
                    <th className="px-3 py-2.5 text-right">Carrying Amount</th>
                    <th className="px-4 py-2.5 text-right">Advance w/ Lender</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {rollForward.matrix.map((row) => {
                    const isVariance = row.kind === "variance";
                    const isBold = row.kind === "opening" || row.kind === "closing" || row.kind === "subledger" || isVariance;
                    const ties =
                      isVariance &&
                      Math.abs(row.principalPayable) < 0.005 &&
                      Math.abs(row.accruedInterest) < 0.005 &&
                      Math.abs(row.unamortizedCosts) < 0.005 &&
                      Math.abs(row.carryingAmount) < 0.005 &&
                      Math.abs(row.advanceWithLender) < 0.005;

                    return (
                      <tr
                        key={row.key}
                        className={cn(
                          row.kind === "closing" && "bg-muted/30",
                          isVariance && (ties ? "bg-success/10" : "bg-destructive/10"),
                        )}
                      >
                        <td className={cn("px-4 py-2", isBold && "font-semibold")}>
                          <span>{isVariance && ties ? "Difference (TIES)" : row.label}</span>
                          {row.kind === "movement" && row.count > 0 ? (
                            <span className="ml-2 font-normal text-[11px] text-muted-foreground tabular-nums">
                              {row.count} {row.count === 1 ? "entry" : "entries"}
                            </span>
                          ) : null}
                        </td>
                        <td className={cn("px-3 py-2 text-right font-mono tabular-nums", isBold && "font-semibold")}>
                          {isVariance ? formatCurrency(row.principalPayable) : fmtSigned(row.principalPayable)}
                        </td>
                        <td className={cn("px-3 py-2 text-right font-mono tabular-nums", isBold && "font-semibold")}>
                          {isVariance ? formatCurrency(row.accruedInterest) : fmtSigned(row.accruedInterest)}
                        </td>
                        <td className={cn("px-3 py-2 text-right font-mono tabular-nums", isBold && "font-semibold")}>
                          {isVariance ? formatCurrency(row.unamortizedCosts) : fmtSigned(row.unamortizedCosts)}
                        </td>
                        <td className={cn("px-3 py-2 text-right font-mono tabular-nums", isBold && "font-semibold")}>
                          {isVariance ? formatCurrency(row.carryingAmount) : fmtSigned(row.carryingAmount)}
                        </td>
                        <td className={cn("px-4 py-2 text-right font-mono tabular-nums", isBold && "font-semibold")}>
                          {isVariance ? formatCurrency(row.advanceWithLender) : fmtSigned(row.advanceWithLender)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="border-t border-border/60 px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Ledger variance
                </span>
                <span
                  className={cn(
                    "text-sm font-semibold tabular-nums",
                    Math.abs(rollForward.difference) < 0.005 ? "text-foreground" : "text-destructive",
                  )}
                >
                  {formatCurrency(rollForward.difference)}
                </span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{rollForward.sentence}</p>
              {rollForward.notes.length > 0 ? (
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                  {rollForward.notes.map((note) => (
                    <li key={note} className="flex gap-2">
                      <span aria-hidden="true">•</span>
                      <span className="min-w-0">{note}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>

          {/* 2. Sub-Ledger Balances (As of Period End) */}
          <div className="overflow-hidden rounded-lg border border-border/60 bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold">
                  Sub-Ledger Balances (As of {formatDateMDY(rollForward.periodEnd)})
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Approved loans as of period end, split into current (≤12 months + overdue) and non-current portions.
                </p>
              </div>
              <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                {rollForward.subLedger.length} approved {rollForward.subLedger.length === 1 ? "loan" : "loans"}
              </span>
            </div>

            {rollForward.subLedger.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                No active approved loans as of {formatDateMDY(rollForward.periodEnd)}.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1040px] text-xs">
                  <thead>
                    <tr className="border-b border-border/60 bg-muted/25 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2.5">Loan</th>
                      <th className="px-2.5 py-2.5">Status</th>
                      <th className="px-2.5 py-2.5 text-right">Days Overdue</th>
                      <th className="px-2.5 py-2.5 text-right">Principal Payable</th>
                      <th className="px-2.5 py-2.5 text-right">Accrued Interest</th>
                      <th className="px-2.5 py-2.5 text-right">Unamortized Costs</th>
                      <th className="px-2.5 py-2.5 text-right">Carrying Amount</th>
                      <th className="px-2.5 py-2.5 text-right">Current Portion</th>
                      <th className="px-2.5 py-2.5 text-right">Non-Current</th>
                      <th className="px-4 py-2.5 text-right">Advance w/ Lender</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {rollForward.subLedger.map((loan) => (
                      <tr key={loan.loanId} className="hover:bg-muted/25">
                        <td className="px-4 py-2">
                          <span className="font-mono font-medium text-foreground">{loan.loanNo}</span>
                          <span className="block max-w-[180px] truncate text-[11px] text-muted-foreground">
                            {loan.lenderName}
                          </span>
                        </td>
                        <td className="px-2.5 py-2">
                          <StatusBadge
                            tone={loan.status === "OVERDUE" ? "danger" : loan.status === "CURRENT" ? "success" : "neutral"}
                          >
                            {LOAN_STATUS_LABEL[loan.status] ?? loan.status}
                          </StatusBadge>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          {loan.daysOverdue > 0 ? (
                            <span className="font-semibold text-destructive">{loan.daysOverdue}</span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          {formatCurrency(loan.principalPayable)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          {fmtSigned(loan.accruedInterest)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          {fmtSigned(loan.unamortizedCosts)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono font-medium tabular-nums">
                          {formatCurrency(loan.carryingAmount)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          {formatCurrency(loan.currentPortion)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                          {formatCurrency(loan.nonCurrentPortion)}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                          {fmtSigned(loan.advanceWithLender)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-border bg-muted/30 font-semibold">
                      <td className="px-4 py-2.5" colSpan={3}>
                        Totals ({rollForward.subLedger.length} loans)
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.subLedgerTotals.principalPayable)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.subLedgerTotals.accruedInterest)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.subLedgerTotals.unamortizedCosts)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.subLedgerTotals.carryingAmount)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.subLedgerTotals.currentPortion)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.subLedgerTotals.nonCurrentPortion)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.subLedgerTotals.advanceWithLender)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* 3. Cash, Bank & E-Wallet Account Movements */}
          <div className="overflow-hidden rounded-lg border border-border/60 bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold">Cash, Bank &amp; E-Wallet Account Movements</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Loan-related inflows and outflows by account for bank reconciliation.
                </p>
              </div>
              <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                {rollForward.cashMovements.length} {rollForward.cashMovements.length === 1 ? "account" : "accounts"}
              </span>
            </div>

            {rollForward.cashMovements.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                No payment accounts with GL mappings configured in Loan Settings.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1060px] text-xs">
                  <thead>
                    <tr className="border-b border-border/60 bg-muted/25 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2.5">Account</th>
                      <th className="px-2.5 py-2.5 text-right">Opening</th>
                      <th className="px-2.5 py-2.5 text-right">Loan Proceeds</th>
                      <th className="px-2.5 py-2.5 text-right">Costs &amp; DST</th>
                      <th className="px-2.5 py-2.5 text-right">Payments</th>
                      <th className="px-2.5 py-2.5 text-right">Prepayments</th>
                      <th className="px-2.5 py-2.5 text-right">Early Payoffs</th>
                      <th className="px-2.5 py-2.5 text-right">Checks Encashed</th>
                      <th className="px-2.5 py-2.5 text-right">Inv. Income (PAS 23)</th>
                      <th className="px-4 py-2.5 text-right">Closing</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {rollForward.cashMovements.map((acc) => (
                      <tr key={acc.accountId} className="hover:bg-muted/25">
                        <td className="px-4 py-2">
                          <span className="font-medium text-foreground">{acc.accountName}</span>
                          <span className="block text-[10.5px] uppercase text-muted-foreground">{acc.accountType}</span>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">{formatCurrency(acc.opening)}</td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">{fmtSigned(acc.loanProceeds)}</td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">{fmtSigned(acc.costsAndDst)}</td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">{fmtSigned(acc.paymentsToLenders)}</td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">{fmtSigned(acc.partialPrepayments)}</td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">{fmtSigned(acc.earlyPayoffs)}</td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">{fmtSigned(acc.checksEncashed)}</td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums">{fmtSigned(acc.investmentIncome)}</td>
                        <td className="px-4 py-2 text-right font-mono font-medium tabular-nums">
                          {formatCurrency(acc.closing)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-border bg-muted/30 font-semibold">
                      <td className="px-4 py-2.5">Totals</td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.cashMovementTotals.opening)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {fmtSigned(rollForward.cashMovementTotals.loanProceeds)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {fmtSigned(rollForward.cashMovementTotals.costsAndDst)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {fmtSigned(rollForward.cashMovementTotals.paymentsToLenders)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {fmtSigned(rollForward.cashMovementTotals.partialPrepayments)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {fmtSigned(rollForward.cashMovementTotals.earlyPayoffs)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {fmtSigned(rollForward.cashMovementTotals.checksEncashed)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {fmtSigned(rollForward.cashMovementTotals.investmentIncome)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(rollForward.cashMovementTotals.closing)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* 4. Save Roll-Forward */}
          <div className="overflow-hidden rounded-lg border border-border/60 bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold">Save Reconciliation</h3>
                <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                  {formatDateMDY(rollForward.periodStart)} – {formatDateMDY(rollForward.periodEnd)} · Closing{" "}
                  {formatCurrency(rollForward.closingBalance)} · Variance {formatCurrency(rollForward.difference)}
                </p>
              </div>
              <StatusBadge tone={RESULT_TONE[rollForward.result]}>{RESULT_LABEL[rollForward.result]}</StatusBadge>
            </div>

            <div className="space-y-4 p-4">
              <div>
                <Label htmlFor="reconciliation-remarks" className="mb-1.5 block text-xs font-medium text-foreground">
                  Remarks <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Textarea
                  id="reconciliation-remarks"
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value)}
                  placeholder="Add notes or reference details for this period..."
                  rows={2}
                  className="resize-none text-sm"
                  disabled={readOnly || isSaving}
                />
              </div>

              <div className="rounded-lg border border-border/70 bg-muted/20 p-3.5">
                <div className="flex items-start gap-2.5">
                  <Checkbox
                    id="save-close-books"
                    checked={reconciled && closeBooks}
                    onCheckedChange={(checked) => setCloseBooks(checked === true)}
                    disabled={!reconciled || readOnly || isSaving}
                    className="mt-0.5"
                  />
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="save-close-books" className="cursor-pointer text-xs font-semibold text-foreground">
                      Close books through {formatDateMDY(rollForward.periodEnd)}
                    </Label>
                    <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                      {reconciled
                        ? `Prevents posting or editing loan transactions dated on or before ${formatDateMDY(rollForward.periodEnd)} (payments, reversals, encashments, prepayments, restructurings, payoffs, term edits, PAS 23, and holidays).`
                        : "Resolve the ledger variance before closing books for this period."}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-muted/20 px-4 py-3">
              <p className="text-xs text-muted-foreground">
                {saved
                  ? `Saved ${formatDateMDY(saved.periodStart)} – ${formatDateMDY(saved.periodEnd)} (${phtDisplayStamp(saved.createdAt ?? today)}).`
                  : readOnly
                    ? `Read-only — books are closed through ${formatDateMDY(rollForward.lockedThrough)}.`
                    : "Saves this roll-forward snapshot to the list below."}
              </p>
              <Button
                type="button"
                size="sm"
                onClick={() => setConfirmOpen(true)}
                disabled={readOnly || isSaving}
                title={readOnly ? `Books closed through ${formatDateMDY(rollForward.lockedThrough)}` : undefined}
                className="h-9 px-4"
              >
                {isSaving ? (
                  <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="mr-1.5 size-4" aria-hidden="true" />
                )}
                {isSaving ? "Saving..." : reconciled && closeBooks ? "Save & close books" : "Save roll-forward"}
              </Button>
            </div>
          </div>

          <Dialog
            open={confirmOpen}
            onOpenChange={(open) => {
              if (!isSaving) setConfirmOpen(open);
            }}
          >
            <DialogContent showCloseButton={false} className="w-[95vw] rounded-2xl p-0 sm:max-w-[460px]">
              <DialogHeader className="border-b border-border px-6 py-4">
                <DialogTitle className="text-base">Confirm Save</DialogTitle>
                <DialogDescription>
                  Save reconciliation for {formatDateMDY(rollForward.periodStart)} – {formatDateMDY(rollForward.periodEnd)}?
                  Once saved, the next period will start on the following day.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 px-6 py-4 text-sm">
                <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border/60 bg-muted/20 p-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Closing balance</dt>
                    <dd className="font-mono font-semibold tabular-nums">{formatCurrency(rollForward.closingBalance)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Ledger variance</dt>
                    <dd
                      className={cn(
                        "font-mono font-semibold tabular-nums",
                        reconciled ? "text-foreground" : "text-destructive",
                      )}
                    >
                      {formatCurrency(rollForward.difference)}
                    </dd>
                  </div>
                </dl>

                {reconciled && closeBooks ? (
                  <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
                    Books will also be closed through {formatDateMDY(rollForward.periodEnd)}, preventing further edits
                    or postings on or before this date.
                  </p>
                ) : null}

                {remarks.trim() ? (
                  <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
                    <span className="font-medium text-muted-foreground">Remarks: </span>
                    <span className="whitespace-pre-line text-foreground">{remarks.trim()}</span>
                  </div>
                ) : null}
              </div>

              <DialogFooter className="border-t border-border bg-muted/20 px-6 py-3">
                <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)} disabled={isSaving}>
                  Cancel
                </Button>
                <Button type="button" onClick={() => void handleSave()} disabled={isSaving}>
                  {isSaving ? <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" /> : null}
                  {isSaving ? "Saving..." : reconciled && closeBooks ? "Confirm & close books" : "Confirm save"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      ) : null}
    </div>
  );
}
