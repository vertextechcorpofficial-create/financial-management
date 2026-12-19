"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/utils";

import { phtToday } from "../pht";
import { ApiError, fetchGatewayPayouts } from "../providers/transactionsApi";
import type { GatewayPayoutBody } from "../schemas";
import type { AccountOption, GatewayPaymentCandidate, GatewayPayoutsPayload } from "../types";
import { DateField } from "./DateField";
import { InlineAlert } from "./InlineAlert";
import { OptionCombobox } from "./OptionCombobox";

const GATEWAY_METHODS = [
  { value: "2", label: "Credit Card (gateway)", provider: "Credit Card" },
  { value: "5", label: "Online Payment (gateway)", provider: "Online Payment" },
] as const;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function parseMoneyInput(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    const firstFieldError = Object.values(error.fieldErrors)[0];
    if (error.message === "Some fields need attention." && firstFieldError) return firstFieldError;
    return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return "The gateway payout could not be saved. Try again.";
}

interface GatewayPayoutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: AccountOption[];
  isSaving: boolean;
  onCreate: (body: GatewayPayoutBody) => Promise<unknown>;
  onPosted: () => void;
}

/** Records a payment-gateway payout and matches it to the collections it covers. */
export function GatewayPayoutDialog({
  open,
  onOpenChange,
  accounts,
  isSaving,
  onCreate,
  onPosted,
}: GatewayPayoutDialogProps) {
  const [overview, setOverview] = useState<GatewayPayoutsPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [paymentMethodId, setPaymentMethodId] = useState<string>("2");
  const [provider, setProvider] = useState("Credit Card");
  const [bankAccountId, setBankAccountId] = useState("");
  const [payoutDate, setPayoutDate] = useState(phtToday());
  const [payoutNo, setPayoutNo] = useState("");
  const [grossInput, setGrossInput] = useState("");
  const [feeInput, setFeeInput] = useState("");
  const [remarks, setRemarks] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const data = await fetchGatewayPayouts();
        if (!cancelled) setOverview(data);
      } catch (error) {
        if (!cancelled) setLoadError(errorText(error));
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, reloadKey]);

  const candidates = useMemo(
    () => (overview?.candidates ?? []).filter((candidate) => candidate.paymentMethodId === Number(paymentMethodId)),
    [overview, paymentMethodId],
  );
  const selectedCandidates = useMemo(
    () => candidates.filter((candidate) => selectedIds.has(candidate.collectionDetailId)),
    [candidates, selectedIds],
  );
  const selectedTotal = roundMoney(
    selectedCandidates.reduce((sum, candidate) => sum + candidate.amount, 0),
  );

  const parsedGross = parseMoneyInput(grossInput);
  const parsedFee = feeInput.trim() === "" ? 0 : parseMoneyInput(feeInput);
  const grossAmount = parsedGross === null ? null : roundMoney(parsedGross);
  const feeAmount = parsedFee === null ? null : roundMoney(parsedFee);
  const netAmount =
    grossAmount !== null && feeAmount !== null && feeAmount >= 0 ? roundMoney(grossAmount - feeAmount) : null;

  const validationMessage = useMemo(() => {
    if (!payoutNo.trim()) return "Enter the payout reference number.";
    if (!payoutDate) return "Choose the payout date.";
    if (!bankAccountId) return "Choose the receiving bank account.";
    if (!provider.trim()) return "Enter the gateway provider.";
    if (grossAmount === null || grossAmount <= 0) return "Enter a gross amount greater than zero.";
    if (feeAmount === null || feeAmount < 0) return "Enter a fee of zero or more.";
    if (feeAmount > grossAmount) return "The fee cannot exceed the gross amount.";
    if (selectedCandidates.length === 0) return "Select at least one uncovered gateway collection payment.";
    if (Math.abs(selectedTotal - grossAmount) > 0.005) {
      return `Selected payments total ${formatCurrency(selectedTotal)}; match the gross amount ${formatCurrency(grossAmount)}.`;
    }
    return null;
  }, [payoutNo, payoutDate, bankAccountId, provider, grossAmount, feeAmount, selectedCandidates.length, selectedTotal]);

  const summary = overview?.summary;
  const bankOptions = useMemo(
    () =>
      accounts.map((account) => ({
        value: String(account.bankId),
        label: account.label,
        description: account.bankName,
        searchText: [account.accountNumber, account.bankName, account.label].filter(Boolean).join(" "),
      })),
    [accounts],
  );
  const accountLabels = useMemo(
    () => new Map(accounts.map((account) => [account.bankId, account.label])),
    [accounts],
  );

  function toggleCandidate(candidate: GatewayPaymentCandidate, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(candidate.collectionDetailId);
      else next.delete(candidate.collectionDetailId);
      return next;
    });
    setSubmitError(null);
  }

  function handleMethodChange(value: string) {
    setPaymentMethodId(value);
    setSelectedIds(new Set());
    setSubmitError(null);
    const nextMethod = GATEWAY_METHODS.find((method) => method.value === value);
    const previousDefaults = GATEWAY_METHODS.map((method) => method.provider as string);
    if (nextMethod && (!provider.trim() || previousDefaults.includes(provider))) {
      setProvider(nextMethod.provider);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (validationMessage) {
      setSubmitError(validationMessage);
      return;
    }
    if (grossAmount === null || feeAmount === null || netAmount === null) return;

    setSubmitError(null);
    const body: GatewayPayoutBody = {
      payoutNo: payoutNo.trim(),
      provider: provider.trim(),
      paymentMethodId: Number(paymentMethodId) === 5 ? 5 : 2,
      bankAccountId: Number(bankAccountId),
      payoutDate,
      grossAmount,
      feeAmount,
      netAmount,
      remarks: remarks.trim() || undefined,
      items: selectedCandidates.map((candidate) => ({
        collectionInvoiceId: null,
        collectionDetailId: candidate.collectionDetailId,
        grossAmount: candidate.amount,
      })),
    };

    try {
      await onCreate(body);
      onPosted();
    } catch (error) {
      setSubmitError(errorText(error));
    }
  }

  const remainingDifference =
    grossAmount !== null && grossAmount > 0 ? roundMoney(grossAmount - selectedTotal) : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isSaving) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[88vh] w-[95vw] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[760px]"
      >
        <DialogHeader className="border-b border-border/50 px-6 py-4">
          <DialogTitle>Record gateway payout</DialogTitle>
          <DialogDescription>
            Match uncovered credit-card and online-payment collections to one payout. The ERP posts the payout
            journal entry.
          </DialogDescription>
        </DialogHeader>

        <form id="gateway-payout-form" onSubmit={handleSubmit} className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          <div className="space-y-4">
            {loadError ? (
              <InlineAlert>
                <span className="mr-2">{loadError}</span>
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0 text-destructive underline"
                  onClick={() => setReloadKey((key) => key + 1)}
                >
                  Try again
                </Button>
              </InlineAlert>
            ) : null}
            {overview?.notice ? <InlineAlert tone="warning">{overview.notice}</InlineAlert> : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Gateway collections in clearing
                </p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {isLoading ? "…" : formatCurrency(summary?.totalGatewayCollections ?? 0)}
                </p>
              </div>
              <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Gross payouts matched
                </p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {isLoading ? "…" : formatCurrency(summary?.grossPayoutsMatched ?? 0)}
                </p>
              </div>
              <div className="rounded-xl border border-border/60 bg-primary/5 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Remaining clearing balance
                </p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {isLoading ? "…" : formatCurrency(summary?.remainingClearingBalance ?? 0)}
                </p>
              </div>
            </div>

            {submitError ? <InlineAlert>{submitError}</InlineAlert> : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="gateway-payout-no">
                  Payout reference no <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="gateway-payout-no"
                  value={payoutNo}
                  onChange={(event) => setPayoutNo(event.target.value)}
                  placeholder="e.g. PAY-2026-001"
                  autoComplete="off"
                  disabled={isSaving}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="gateway-payout-date">
                  Payout date <span className="text-destructive">*</span>
                </Label>
                <DateField
                  id="gateway-payout-date"
                  value={payoutDate}
                  onChange={setPayoutDate}
                  inDialog
                  disabled={isSaving}
                  placeholder="Pick the payout date"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="gateway-payout-bank">
                  Receiving bank account <span className="text-destructive">*</span>
                </Label>
                <OptionCombobox
                  id="gateway-payout-bank"
                  options={bankOptions}
                  value={bankAccountId}
                  onChange={setBankAccountId}
                  placeholder="Choose the bank account"
                  searchPlaceholder="Search accounts…"
                  emptyLabel="No account matches."
                  disabled={isSaving}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="gateway-payment-method">
                  Payment method <span className="text-destructive">*</span>
                </Label>
                <Select value={paymentMethodId} onValueChange={handleMethodChange} disabled={isSaving}>
                  <SelectTrigger id="gateway-payment-method" className="w-full">
                    <SelectValue placeholder="Choose the payment method" />
                  </SelectTrigger>
                  <SelectContent>
                    {GATEWAY_METHODS.map((method) => (
                      <SelectItem key={method.value} value={method.value}>
                        {method.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="gateway-provider">
                  Provider <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="gateway-provider"
                  value={provider}
                  onChange={(event) => setProvider(event.target.value)}
                  placeholder="Gateway provider name"
                  autoComplete="off"
                  disabled={isSaving}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="gateway-gross">
                  Gross amount <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="gateway-gross"
                  value={grossInput}
                  onChange={(event) => {
                    setGrossInput(event.target.value);
                    setSubmitError(null);
                  }}
                  inputMode="decimal"
                  placeholder="0.00"
                  autoComplete="off"
                  disabled={isSaving}
                  className="text-right tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="gateway-fee">Fee amount</Label>
                <Input
                  id="gateway-fee"
                  value={feeInput}
                  onChange={(event) => setFeeInput(event.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  autoComplete="off"
                  disabled={isSaving}
                  className="text-right tabular-nums"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="gateway-net">Net amount (gross − fee)</Label>
                <Input
                  id="gateway-net"
                  value={netAmount === null ? "" : netAmount.toFixed(2)}
                  readOnly
                  disabled
                  className="text-right font-semibold tabular-nums"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="gateway-remarks">Remarks</Label>
                <Textarea
                  id="gateway-remarks"
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value)}
                  placeholder="Reference the bank advice or gateway statement, if any"
                  className="min-h-[72px] resize-none"
                  disabled={isSaving}
                />
              </div>
            </div>

            <section className="space-y-2" aria-label="Unmatched gateway collection payments">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold">Uncovered gateway collections</h3>
                  <p className="text-xs text-muted-foreground">
                    Select the lines the payout covers; they must total the gross amount.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="tabular-nums text-[11px]">
                    {candidates.length} line{candidates.length === 1 ? "" : "s"}
                  </Badge>
                  {selectedIds.size > 0 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8"
                      onClick={() => setSelectedIds(new Set())}
                      disabled={isSaving}
                    >
                      Clear
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
                <span className="font-semibold">
                  Selected: <span className="tabular-nums">{formatCurrency(selectedTotal)}</span>
                </span>
                {remainingDifference === null ? (
                  <span className="text-muted-foreground">Enter the gross amount to check the match.</span>
                ) : Math.abs(remainingDifference) <= 0.005 ? (
                  <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
                    Matches gross amount
                  </Badge>
                ) : (
                  <span className={remainingDifference < 0 ? "text-destructive" : "text-muted-foreground"}>
                    {remainingDifference > 0 ? "Still needed" : "Over by"}{" "}
                    <span className="font-semibold tabular-nums">{formatCurrency(Math.abs(remainingDifference))}</span>
                  </span>
                )}
              </div>

              {isLoading ? (
                <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-border py-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Loading unmatched gateway collections…
                </div>
              ) : candidates.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                  No uncovered {paymentMethodId === "2" ? "Credit Card" : "Online Payment"} collections remain.
                </div>
              ) : (
                <ul className="max-h-[260px] divide-y divide-border overflow-y-auto rounded-lg border border-border/60">
                  {candidates.map((candidate) => {
                    const checkboxId = `gateway-candidate-${candidate.collectionDetailId}`;
                    const checked = selectedIds.has(candidate.collectionDetailId);
                    return (
                      <li key={candidate.collectionDetailId} className="flex items-start gap-3 px-3 py-2.5">
                        <Checkbox
                          id={checkboxId}
                          checked={checked}
                          onCheckedChange={(value) => toggleCandidate(candidate, value === true)}
                          disabled={isSaving}
                          className="mt-0.5"
                        />
                        <label htmlFor={checkboxId} className="min-w-0 flex-1 cursor-pointer">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                            <span className="truncate font-mono text-xs font-semibold" title={candidate.reference}>
                              {candidate.reference}
                            </span>
                            <span className="text-sm font-semibold tabular-nums">
                              {formatCurrency(candidate.amount)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                            <span className="tabular-nums">{candidate.date || "No date"}</span>
                            <span>·</span>
                            <span>{candidate.customer || "Unassigned customer"}</span>
                            <span>·</span>
                            <span>{candidate.paymentMethodLabel}</span>
                          </div>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {overview && overview.payouts.length > 0 ? (
              <section className="space-y-2" aria-label="Posted gateway payouts">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Posted gateway payouts</h3>
                  <Badge variant="outline" className="tabular-nums text-[11px]">
                    {overview.payouts.length}
                  </Badge>
                </div>
                <ul className="max-h-[180px] divide-y divide-border overflow-y-auto rounded-lg border border-border/60">
                  {overview.payouts.slice(0, 20).map((payout) => (
                    <li key={payout.id} className="px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <span className="font-mono font-semibold">{payout.payoutNo}</span>
                        <span className="font-semibold tabular-nums">Net {formatCurrency(payout.netAmount)}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground">
                        <span className="tabular-nums">{payout.payoutDate || "No date"}</span>
                        <span>·</span>
                        <span>{payout.provider || "Gateway"}</span>
                        <span>·</span>
                        <span>{accountLabels.get(payout.bankAccountId) ?? `Account #${payout.bankAccountId}`}</span>
                        <span>·</span>
                        <span className="tabular-nums">
                          Gross {formatCurrency(payout.grossAmount)} / Fee {formatCurrency(payout.feeAmount)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </form>

        <DialogFooter className="border-t border-border/50 bg-muted/20 px-6 py-4">
          <div className="mr-auto hidden min-w-0 text-xs text-muted-foreground sm:block">
            {validationMessage ?? (isLoading ? "Loading unmatched collections…" : "Ready to record the payout.")}
          </div>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={isSaving}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="submit"
            form="gateway-payout-form"
            disabled={isSaving || isLoading || validationMessage !== null}
            className="min-h-11 md:min-h-0"
          >
            {isSaving ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                Recording
              </>
            ) : (
              "Record payout"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
