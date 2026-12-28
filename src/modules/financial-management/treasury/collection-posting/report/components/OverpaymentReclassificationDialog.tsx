"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/utils";

interface OverpaymentOverageRow {
    collectionDetailId: number;
    collectionId: number;
    collectionDocNo: string | null;
    collectionReceiptNo: string | null;
    collectionDocument: string;
    collectionDate: string | null;
    ageDays: number | null;
    amount: number;
    source: string;
    invoiceId: number | null;
    invoiceNo: string | null;
    customerCode: string | null;
    customerName: string | null;
    eligible: boolean;
    eligibleByHoldingPeriod: boolean;
    eligibleBySmallAmount: boolean;
    alreadyReclassified: boolean;
}

interface OverpaymentReclassificationDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

const formatPeso = (value: number) =>
    `\u20B1${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const eligibilityReason = (row: OverpaymentOverageRow): string => {
    if (row.alreadyReclassified) return "Already reclassified to other income";
    if (row.eligibleByHoldingPeriod && row.eligibleBySmallAmount) return "Held 90+ days and at or below \u20B11,000.00";
    if (row.eligibleByHoldingPeriod) return "Held 90+ days";
    if (row.eligibleBySmallAmount) return "At or below \u20B11,000.00";
    const age = row.ageDays == null ? "collection date missing" : `${row.ageDays} day${row.ageDays === 1 ? "" : "s"} held`;
    return `Not eligible: ${age}, above \u20B11,000.00`;
};

export function OverpaymentReclassificationDialog({ open, onOpenChange }: OverpaymentReclassificationDialogProps) {
    const [rows, setRows] = useState<OverpaymentOverageRow[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [activeDetailId, setActiveDetailId] = useState<number | null>(null);
    const [approvalReference, setApprovalReference] = useState("");
    const [reason, setReason] = useState("");
    const [actionError, setActionError] = useState<string | null>(null);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const loadRows = useCallback(async () => {
        setIsLoading(true);
        setLoadError(null);
        try {
            const response = await fetch(
                "/api/fm/treasury/collection-posting/overpayment-reclassifications/overages",
                { cache: "no-store" },
            );
            const body = await response.json().catch(() => ({})) as {
                success?: boolean;
                data?: OverpaymentOverageRow[];
                message?: string;
                error?: string;
            };
            if (!response.ok || body.success === false) {
                throw new Error(body.message || body.error || `Could not load overpayments (HTTP ${response.status}).`);
            }
            setRows(Array.isArray(body.data) ? body.data : []);
        } catch (error) {
            setRows([]);
            setLoadError(error instanceof Error ? error.message : "Customer deposit overages could not be loaded.");
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!open) return;
        setActiveDetailId(null);
        setApprovalReference("");
        setReason("");
        setActionError(null);
        setSuccessMessage(null);
        void loadRows();
    }, [open, loadRows]);

    const activeRow = activeDetailId == null ? null : rows.find((row) => row.collectionDetailId === activeDetailId) ?? null;
    const eligibleCount = rows.filter((row) => row.eligible && !row.alreadyReclassified).length;
    const reclassifiedCount = rows.filter((row) => row.alreadyReclassified).length;

    const selectRow = (row: OverpaymentOverageRow) => {
        setActiveDetailId(row.collectionDetailId);
        setApprovalReference("");
        setReason("");
        setActionError(null);
        setSuccessMessage(null);
    };

    const closeAction = () => {
        setActiveDetailId(null);
        setApprovalReference("");
        setReason("");
        setActionError(null);
    };

    const submitReclassification = async () => {
        if (!activeRow) return;
        const reference = approvalReference.trim();
        const why = reason.trim();
        if (!reference) {
            setActionError("Enter the approval reference for this reclassification.");
            return;
        }
        if (!why) {
            setActionError("Enter the reason for moving this overpayment to other income.");
            return;
        }
        setIsSubmitting(true);
        setActionError(null);
        setSuccessMessage(null);
        try {
            const response = await fetch(
                "/api/fm/treasury/collection-posting/overpayment-reclassifications",
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        collectionDetailId: activeRow.collectionDetailId,
                        approvalReference: reference,
                        reason: why,
                    }),
                },
            );
            const body = await response.json().catch(() => ({})) as {
                success?: boolean;
                data?: { journalNumber?: string | null; reference?: string | null };
                message?: string;
                error?: string;
            };
            if (!response.ok || body.success === false) {
                throw new Error(body.message || body.error || `Reclassification failed (HTTP ${response.status}).`);
            }
            const journalNumber = body.data?.journalNumber;
            const notice = `Moved ${formatPeso(activeRow.amount)} from customer deposits to other income.${journalNumber ? ` Journal ${journalNumber}.` : ""}`;
            toast.success("Overpayment reclassified", { description: notice });
            setSuccessMessage(notice);
            setActiveDetailId(null);
            setApprovalReference("");
            setReason("");
            await loadRows();
        } catch (error) {
            setActionError(error instanceof Error ? error.message : "The overpayment could not be reclassified.");
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent showCloseButton={false} className="w-[95vw] rounded-2xl p-0 sm:max-w-[1040px]">
                <div className="flex max-h-[88vh] flex-col overflow-hidden">
                    <DialogHeader className="border-b px-6 py-4">
                        <DialogTitle>Customer deposit reclassification</DialogTitle>
                        <DialogDescription className="max-w-3xl">
                            Posted check overpayments held as customer deposits. An overpayment can move to other income
                            once it has been held 90 days or when it is &#8369;1,000.00 or less. Each move needs an
                            approval reference; ineligible rows stay read-only.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-muted-foreground">
                                {isLoading
                                    ? "Loading overpayments..."
                                    : `${rows.length} overpayment${rows.length === 1 ? "" : "s"} \u00B7 ${eligibleCount} eligible \u00B7 ${reclassifiedCount} reclassified`}
                            </p>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1.5 text-xs"
                                onClick={() => void loadRows()}
                                disabled={isLoading}
                            >
                                <RefreshCw className={`size-3.5 ${isLoading ? "animate-spin" : ""}`} />
                                Refresh
                            </Button>
                        </div>

                        {loadError ? (
                            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                                <span className="flex items-center gap-2">
                                    <AlertTriangle className="size-4 shrink-0" />
                                    {loadError}
                                </span>
                                <Button type="button" variant="outline" size="sm" onClick={() => void loadRows()}>
                                    Retry
                                </Button>
                            </div>
                        ) : null}

                        {successMessage ? (
                            <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">
                                {successMessage}
                            </div>
                        ) : null}

                        <div className="overflow-x-auto rounded-xl border border-border/60">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="min-w-[170px]">Collection</TableHead>
                                        <TableHead className="min-w-[160px]">Customer / invoice</TableHead>
                                        <TableHead className="min-w-[100px] text-right">Amount</TableHead>
                                        <TableHead className="min-w-[190px]">Eligibility</TableHead>
                                        <TableHead className="min-w-[110px] text-right">Action</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {isLoading && rows.length === 0 ? (
                                        <TableRow>
                                            <TableCell colSpan={5} className="py-10 text-center text-xs text-muted-foreground">
                                                Loading customer deposit overpayments...
                                            </TableCell>
                                        </TableRow>
                                    ) : rows.length === 0 ? (
                                        <TableRow>
                                            <TableCell colSpan={5} className="py-10 text-center text-xs text-muted-foreground">
                                                {loadError ? "Overpayments are unavailable." : "No posted customer-overpayment overages are waiting."}
                                            </TableCell>
                                        </TableRow>
                                    ) : rows.map((row) => {
                                        const isActive = activeDetailId === row.collectionDetailId;
                                        const canAct = row.eligible && !row.alreadyReclassified;
                                        return (
                                            <TableRow key={row.collectionDetailId} data-state={isActive ? "selected" : undefined}>
                                                <TableCell className="align-top">
                                                    <p className="font-mono text-xs font-semibold">{row.collectionDocument}</p>
                                                    {row.collectionDocNo && row.collectionDocNo !== row.collectionDocument ? (
                                                        <p className="font-mono text-[11px] text-muted-foreground">{row.collectionDocNo}</p>
                                                    ) : null}
                                                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                                                        {row.collectionDate ?? "No collection date"}
                                                        {row.ageDays != null ? ` \u00B7 ${row.ageDays} day${row.ageDays === 1 ? "" : "s"}` : ""}
                                                    </p>
                                                </TableCell>
                                                <TableCell className="align-top">
                                                    <p className="text-xs font-medium">{row.customerName ?? row.customerCode ?? "\u2014"}</p>
                                                    {row.customerName && row.customerCode ? (
                                                        <p className="font-mono text-[11px] text-muted-foreground">{row.customerCode}</p>
                                                    ) : null}
                                                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                                                        {row.invoiceNo ? `Invoice ${row.invoiceNo}` : row.invoiceId ? `Invoice #${row.invoiceId}` : "No invoice"}
                                                        {` \u00B7 detail #${row.collectionDetailId}`}
                                                    </p>
                                                </TableCell>
                                                <TableCell className="align-top text-right font-mono text-xs font-semibold tabular-nums">
                                                    {formatCurrency(row.amount)}
                                                </TableCell>
                                                <TableCell className="align-top">
                                                    <Badge
                                                        variant="outline"
                                                        className={
                                                            row.alreadyReclassified
                                                                ? "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-300"
                                                                : row.eligible
                                                                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300"
                                                                    : "border-border bg-muted text-muted-foreground"
                                                        }
                                                    >
                                                        {row.alreadyReclassified ? "Reclassified" : row.eligible ? "Eligible" : "Not eligible"}
                                                    </Badge>
                                                    <p className="mt-1 text-[11px] text-muted-foreground">{eligibilityReason(row)}</p>
                                                </TableCell>
                                                <TableCell className="align-top text-right">
                                                    {canAct ? (
                                                        <Button
                                                            type="button"
                                                            variant={isActive ? "default" : "outline"}
                                                            size="sm"
                                                            className="h-8 text-xs"
                                                            onClick={() => selectRow(row)}
                                                            disabled={isSubmitting}
                                                        >
                                                            {isActive ? "Selected" : "Reclassify"}
                                                        </Button>
                                                    ) : (
                                                        <span className="text-[11px] text-muted-foreground">
                                                            {row.alreadyReclassified ? "Complete" : "Read-only"}
                                                        </span>
                                                    )}
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        </div>

                        {activeRow ? (
                            <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
                                <div>
                                    <p className="text-sm font-semibold">
                                        Reclassify {activeRow.collectionDocument} &#183; {formatPeso(activeRow.amount)}
                                    </p>
                                    <p className="text-xs text-muted-foreground">
                                        {activeRow.customerName ?? activeRow.customerCode ?? "Customer"} &#183;{" "}
                                        {activeRow.invoiceNo ? `Invoice ${activeRow.invoiceNo}` : "No invoice"} &#183; detail #{activeRow.collectionDetailId}
                                    </p>
                                    <p className="mt-1 text-[11px] text-muted-foreground">
                                        Posts Dr Customer deposits / Cr Other income as a separate approved step. This cannot be posted twice.
                                    </p>
                                </div>
                                {actionError ? (
                                    <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                                        {actionError}
                                    </p>
                                ) : null}
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="overpayment-approval-reference" className="text-xs">
                                            Approval reference <span className="text-destructive">*</span>
                                        </Label>
                                        <Input
                                            id="overpayment-approval-reference"
                                            value={approvalReference}
                                            onChange={(event) => setApprovalReference(event.target.value)}
                                            maxLength={255}
                                            placeholder="e.g. APPROVAL-2026-001"
                                            disabled={isSubmitting}
                                            aria-invalid={Boolean(actionError && !approvalReference.trim())}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="overpayment-reason" className="text-xs">
                                            Reason <span className="text-destructive">*</span>
                                        </Label>
                                        <Textarea
                                            id="overpayment-reason"
                                            value={reason}
                                            onChange={(event) => setReason(event.target.value)}
                                            maxLength={1000}
                                            rows={2}
                                            placeholder="Why this unclaimed overpayment moves to other income"
                                            disabled={isSubmitting}
                                            className="min-h-[60px] resize-none text-xs"
                                            aria-invalid={Boolean(actionError && !reason.trim())}
                                        />
                                    </div>
                                </div>
                                <div className="flex flex-wrap items-center justify-end gap-2">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={closeAction}
                                        disabled={isSubmitting}
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        onClick={() => void submitReclassification()}
                                        disabled={isSubmitting}
                                    >
                                        {isSubmitting ? <Loader2 className="mr-2 size-3.5 animate-spin" /> : null}
                                        Move to other income
                                    </Button>
                                </div>
                            </div>
                        ) : null}
                    </div>

                    <DialogFooter className="border-t bg-muted/20 px-6 py-3">
                        <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
                            Close
                        </Button>
                    </DialogFooter>
                </div>
            </DialogContent>
        </Dialog>
    );
}
