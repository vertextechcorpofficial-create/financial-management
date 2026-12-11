"use client";

import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/utils";

import { phtDate, toPhtDateString } from "../pht";
import { assetBlockReason } from "../eligibility";
import { DepositPreview } from "./DepositPreview";
import { DateField } from "./DateField";
import { OptionCombobox } from "./OptionCombobox";
import type { DepositAccountOption, DepositAccountTotals } from "../providers/depositApi";
import type { UndepositedAsset } from "../types";

export type SlipSubmitResult =
  | { ok: true }
  | { ok: false; message: string; fieldErrors: Record<string, string>; blockedDocuments: string[] };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: DepositAccountOption[];
  accountTotals: DepositAccountTotals;
  assets: UndepositedAsset[];
  isSaving: boolean;
  onSubmit: (payload: {
    bankAccountId: number;
    depositDate: string;
    slipNo: string;
    remarks: string | null;
    cashIds: number[];
    overageDetailIds?: number[];
    checkIds: number[];
  }) => Promise<SlipSubmitResult>;
};

/**
 * Deposit slip creation. The FSD validates slip number uniqueness per account on the
 * server; this dialog only enforces what it can see (required fields, not a future date).
 */
export function NewDepositDialog({ open, onOpenChange, accounts, accountTotals, assets, isSaving, onSubmit }: Props) {
  const today = phtDate();
  const [bankAccountId, setBankAccountId] = useState<string>("");
  const [depositDate, setDepositDate] = useState(today);
  const [slipNo, setSlipNo] = useState("");
  const [remarks, setRemarks] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<Extract<SlipSubmitResult, { ok: false }> | null>(null);

  const totals = useMemo(() => {
    const cash = assets.filter((asset) => asset.assetType === "CASH").reduce((sum, asset) => sum + asset.amount, 0);
    const checks = assets.filter((asset) => asset.assetType === "CHECK").reduce((sum, asset) => sum + asset.amount, 0);
    return { cash, checks, total: cash + checks };
  }, [assets]);
  const cashCount = assets.filter((asset) => asset.assetType === "CASH").length;
  const checkCount = assets.length - cashCount;

  // Only accounts with a linked GL can post a deposit, so say why the list is short.
  const accountsHint =
    accountTotals.active > accountTotals.eligible
      ? `${accountTotals.eligible} of ${accountTotals.active} active accounts can take a deposit. Link a GL account on the rest to offer them here.`
      : null;

  const accountOptions = accounts.map((account) => ({
    value: String(account.bankId),
    // QA3: account number over bank name; the one-line label is the fallback for a bare record.
    label: account.accountNumber ?? account.label,
    description: account.bankName ?? undefined,
    searchText: [account.accountNumber, account.bankName, account.label].filter(Boolean).join(" "),
  }));

  // What this dialog can already see is wrong, so the row is marked before the round trip.
  // Same predicate as the queue checkbox and "Select all ready", judged at the slip date.
  const rowIssues = useMemo(() => {
    const issues = new Map<string, string>();
    for (const asset of assets) {
      const reason = assetBlockReason(asset, depositDate);
      if (reason) issues.set(asset.rowKey, reason);
    }
    return issues;
  }, [assets, depositDate]);

  const blockedDocs = new Set(serverError?.blockedDocuments ?? []);

  const errors = {
    bankAccountId: bankAccountId ? "" : "Choose the account being deposited into.",
    depositDate: depositDate ? (depositDate > today ? "The deposit date cannot be in the future." : "") : "Pick the deposit date.",
    slipNo: slipNo.trim() ? "" : "Enter the slip or validation number.",
  };
  // A server field error only shows once the local check passes, so "required" wins over "duplicate".
  const fieldErrors = { ...errors, slipNo: errors.slipNo || (serverError?.fieldErrors.slipNo ?? "") };
  const hasErrors = Object.values(fieldErrors).some(Boolean) || rowIssues.size > 0;
  // Save stays disabled until the required fields carry a value; the footer names what is missing.
  const missingFields = [
    errors.bankAccountId ? "a bank account" : "",
    errors.depositDate ? "the deposit date" : "",
    errors.slipNo ? "the slip / validation no." : "",
  ].filter(Boolean);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    setServerError(null);
    if (hasErrors || assets.length === 0) return;

    const result = await onSubmit({
      bankAccountId: Number(bankAccountId),
      depositDate,
      slipNo: slipNo.trim(),
      remarks: remarks.trim() || null,
      cashIds: assets
        .filter((asset) => asset.assetType === "CASH" && asset.collectionInvoiceId !== null)
        .map((asset) => asset.collectionInvoiceId as number),
      overageDetailIds: assets
        .filter((asset) => asset.assetType === "CASH" && asset.collectionDetailId !== null)
        .map((asset) => asset.collectionDetailId as number),
      checkIds: assets
        .filter((asset) => asset.assetType === "CHECK" && asset.collectionInvoiceId !== null)
        .map((asset) => asset.collectionInvoiceId as number),
    });
    if (!result.ok) {
      setServerError(result);
      return;
    }
    setSlipNo("");
    setRemarks("");
    setTouched(false);
    setServerError(null);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="w-[95vw] p-0 sm:max-w-[800px] rounded-2xl">
        <form onSubmit={handleSubmit} className="flex max-h-[88vh] flex-col overflow-hidden">
          <DialogHeader className="border-b px-6 py-4">
            <DialogTitle className="line-clamp-1">
              Deposit {assets.length} collection{assets.length === 1 ? "" : "s"}
            </DialogTitle>
            <DialogDescription className="line-clamp-2 max-w-md">
              Total {formatCurrency(totals.total)} · {cashCount} cash, {checkCount} check
              {checkCount === 1 ? "" : "s"}
            </DialogDescription>
          </DialogHeader>

          {serverError ? (
            <div role="alert" className="mx-6 mt-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <p className="font-semibold">The slip was not saved.</p>
              <p className="mt-0.5">{serverError.message}</p>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-4">
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="deposit-account">
                    Deposit to bank account <span className="text-destructive">*</span>
                  </Label>
                  <OptionCombobox
                    id="deposit-account"
                    options={accountOptions}
                    value={bankAccountId}
                    onChange={setBankAccountId}
                    placeholder="Select account"
                    searchPlaceholder="Search bank accounts"
                    emptyLabel="No account matches that search."
                    aria-invalid={touched && Boolean(fieldErrors.bankAccountId)}
                    aria-describedby={touched && fieldErrors.bankAccountId ? "deposit-account-error" : undefined}
                  />
                  {accountsHint && (
                    <p className="text-[11px] leading-4 text-muted-foreground">{accountsHint}</p>
                  )}
                  {touched && fieldErrors.bankAccountId && (
                    <p id="deposit-account-error" className="text-xs text-destructive">
                      {fieldErrors.bankAccountId}
                    </p>
                  )}
                </div>

                <div className="grid items-end gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="deposit-date" className="whitespace-nowrap">
                      Deposit date <span className="text-destructive">*</span>
                    </Label>
                    <DateField
                      id="deposit-date"
                      inDialog
                      maxDate={today}
                      value={depositDate}
                      onChange={(value) => setDepositDate(value)}
                      aria-invalid={touched && Boolean(fieldErrors.depositDate)}
                      aria-describedby={touched && fieldErrors.depositDate ? "deposit-date-error" : undefined}
                    />
                    {touched && fieldErrors.depositDate && (
                      <p id="deposit-date-error" className="text-xs text-destructive">
                        {fieldErrors.depositDate}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="deposit-slip-no" className="whitespace-nowrap">
                      Slip / validation no. <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="deposit-slip-no"
                      value={slipNo}
                      maxLength={40}
                      placeholder="As printed or validated by the bank"
                      onChange={(event) => setSlipNo(event.target.value)}
                      aria-invalid={touched && Boolean(fieldErrors.slipNo)}
                      aria-describedby={touched && fieldErrors.slipNo ? "deposit-slip-no-error" : undefined}
                    />
                    {touched && fieldErrors.slipNo && (
                      <p id="deposit-slip-no-error" className="text-xs text-destructive">
                        {fieldErrors.slipNo}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="deposit-remarks">Remarks</Label>
                  <Textarea
                    id="deposit-remarks"
                    rows={3}
                    maxLength={500}
                    className="min-h-[92px] resize-none"
                    placeholder="Optional, e.g. deposited by armored car"
                    value={remarks}
                    onChange={(event) => setRemarks(event.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <DepositPreview
                  bankAccountId={bankAccountId ? Number(bankAccountId) : null}
                  cashTotal={totals.cash}
                  checkTotal={totals.checks}
                />
                {checkCount > 0 ? (
                  <p className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
                    {checkCount} check{checkCount === 1 ? "" : "s"} totalling {formatCurrency(totals.checks)}{" "}
                    {checkCount === 1 ? "posts" : "post"} E12 to check clearing, and the bank GL is debited when the bank
                    clears {checkCount === 1 ? "it" : "them"}.
                  </p>
                ) : null}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-semibold">Deposit slip contents</p>
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[90px]">Type</TableHead>
                      <TableHead className="max-w-[140px]">Reference</TableHead>
                      <TableHead className="max-w-[160px]">Customer</TableHead>
                      <TableHead className="w-[120px]">Collected</TableHead>
                      <TableHead className="w-[120px] text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {assets.map((asset) => {
                      const issue = rowIssues.get(asset.rowKey);
                      const flagged = Boolean(issue) || blockedDocs.has(asset.documentNumber);
                      return (
                        <TableRow key={asset.rowKey} className={flagged ? "bg-destructive/10" : undefined}>
                          <TableCell className="text-sm">{asset.methodLabel}</TableCell>
                          <TableCell className="max-w-[140px]">
                            <p className="truncate font-mono text-sm" title={asset.documentNumber}>
                              {asset.documentNumber}
                            </p>
                            {asset.checkNo ? (
                              <p className="truncate text-[11px] text-muted-foreground">Check {asset.checkNo}</p>
                            ) : null}
                            {issue ? <p className="text-[11px] font-medium text-destructive">{issue}</p> : null}
                          </TableCell>
                          <TableCell className="max-w-[160px] text-sm">
                            <p className="truncate" title={asset.customer ?? undefined}>
                              {asset.customer ?? "—"}
                            </p>
                            {asset.customerCode && asset.customerCode !== asset.customer ? (
                              <p className="truncate font-mono text-[11px] text-muted-foreground">{asset.customerCode}</p>
                            ) : null}
                          </TableCell>
                          <TableCell className="whitespace-nowrap font-mono text-sm">
                            {asset.collectionDate ? toPhtDateString(asset.collectionDate) : "—"}
                          </TableCell>
                          <TableCell className="w-[120px] whitespace-nowrap text-right text-sm tabular-nums">
                            {formatCurrency(asset.amount)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={4} className="text-xs text-muted-foreground">
                        Cash {formatCurrency(totals.cash)} · Checks {formatCurrency(totals.checks)}
                      </TableCell>
                      <TableCell className="text-right text-sm font-medium tabular-nums">
                        {formatCurrency(totals.total)}
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
            </div>
          </div>

          <DialogFooter className="border-t bg-muted/20 px-6 py-4">
            {rowIssues.size > 0 ? (
              <p className="mr-auto self-center text-xs text-destructive">
                Fix the {rowIssues.size} highlighted {rowIssues.size === 1 ? "row" : "rows"} first.
              </p>
            ) : missingFields.length > 0 ? (
              <p className="mr-auto self-center text-xs text-muted-foreground">
                Choose {missingFields.join(" and ")} to save.
              </p>
            ) : null}
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={isSaving}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              type="submit"
              disabled={isSaving || assets.length === 0 || rowIssues.size > 0 || missingFields.length > 0}
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save slip
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
