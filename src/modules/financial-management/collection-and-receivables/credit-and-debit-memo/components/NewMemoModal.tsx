"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CreditCard,
  FilePlus2,
  Loader2,
  Receipt,
  Save,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { SearchableSelect, type SelectOption } from "./SearchableSelect";

export type CustomerOption = {
  id: number;
  customer_code: string;
  customer_name: string;
  store_name?: string | null;
  isVAT: unknown;
  payment_term: number | null;
};

export type InvoiceOption = {
  invoice_id: number;
  invoice_no: string | null;
  customer_code: string | null;
  total_amount: number | null;
};

export const CREDIT_CATEGORIES = [
  "Billing correction (overcharge)",
  "SLA credit",
  "Mid-cycle downgrade",
  "Pricing adjustment (decrease)",
  "Returned goods",
];

export const DEBIT_CATEGORIES = [
  "Undercharge / billing correction",
  "Additional goods or services",
  "Price adjustment (increase)",
  "Reimbursable charges (freight, delivery)",
  "Late-payment interest / penalty",
  "Returned check charges",
  "Early termination fee",
];

const DEBIT_ACCOUNT_PREVIEW: Record<string, { account: string; vat: "invoice" | "none" }> = {
  "Undercharge / billing correction": { account: "4110 Sales", vat: "invoice" },
  "Additional goods or services": { account: "4110 Sales", vat: "invoice" },
  "Price adjustment (increase)": { account: "4110 Sales", vat: "invoice" },
  "Reimbursable charges (freight, delivery)": { account: "4110 Sales", vat: "invoice" },
  "Late-payment interest / penalty": { account: "4200 Penalty Income", vat: "none" },
  "Returned check charges": { account: "4210 Returned Check Charges", vat: "none" },
  "Early termination fee": { account: "4220 Termination Fees", vat: "invoice" },
};

function parseCustomerVatFlag(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val === 1;
  if (typeof val === "string") return val.trim() === "1" || val.trim().toLowerCase() === "true";
  if (typeof val === "object") {
    const rec = val as { type?: unknown; data?: unknown };
    if (rec.type === "Buffer" && Array.isArray(rec.data)) {
      return rec.data.some((b) => Number(b) !== 0);
    }
  }
  return false;
}

function formatPhp(centavos: number) {
  return (centavos / 100).toLocaleString("en-PH", {
    style: "currency",
    currency: "PHP",
  });
}

function RequiredMark() {
  return <span className="ml-0.5 text-red-500">*</span>;
}

export function NewMemoModal({
  initialCustomers,
  onClose,
  onCreated,
}: {
  initialCustomers: CustomerOption[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [memoType, setMemoType] = useState<"credit" | "debit">("credit");
  const [customers, setCustomers] = useState<CustomerOption[]>(initialCustomers);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerOption | null>(null);
  const [customerId, setCustomerId] = useState<string>("");

  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [invoicesLoading, setInvoicesLoading] = useState(false);
  const [invoiceId, setInvoiceId] = useState<string>("");

  const [category, setCategory] = useState<string>(CREDIT_CATEGORIES[0]);
  const [reason, setReason] = useState("");
  const [amountPesos, setAmountPesos] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const searchCustomers = useCallback(async (q: string) => {
    setCustomersLoading(true);
    try {
      const params = q ? `?search=${encodeURIComponent(q)}` : "";
      const res = await fetch(
        `/api/fm/collection-and-receivables/credit-and-debit-memo/customers${params}`,
      );
      const json = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(json.data)) {
        setCustomers(json.data);
      }
    } finally {
      setCustomersLoading(false);
    }
  }, []);

  useEffect(() => {
    const code = selectedCustomer?.customer_code?.trim();
    if (!code) {
      setInvoices([]);
      return;
    }
    let active = true;
    setInvoicesLoading(true);
    fetch(
      `/api/fm/collection-and-receivables/credit-and-debit-memo/invoices?customerCode=${encodeURIComponent(code)}`,
    )
      .then((r) => r.json())
      .then((json) => {
        if (active) {
          setInvoices(Array.isArray(json.data) ? json.data : []);
        }
      })
      .catch(() => {
        if (active) setInvoices([]);
      })
      .finally(() => {
        if (active) setInvoicesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedCustomer?.customer_code]);

  const mergedCustomers = useMemo(() => {
    if (!selectedCustomer) return customers;
    if (customers.some((c) => c.id === selectedCustomer.id)) return customers;
    return [selectedCustomer, ...customers];
  }, [customers, selectedCustomer]);

  const customerOptions: SelectOption[] = useMemo(
    () =>
      mergedCustomers.map((c) => ({
        value: String(c.id),
        label: c.customer_name,
        sublabel: [c.customer_code, c.store_name && c.store_name !== "0" ? c.store_name : ""]
          .filter(Boolean)
          .join(" · "),
      })),
    [mergedCustomers],
  );

  const invoiceOptions: SelectOption[] = useMemo(() => {
    if (!selectedCustomer) return [{ value: "", label: "None" }];
    const list = invoices.map((inv) => ({
      value: String(inv.invoice_id),
      label: inv.invoice_no || `INV-${inv.invoice_id}`,
      sublabel: `₱${Number(inv.total_amount || 0).toLocaleString("en-PH", {
        minimumFractionDigits: 2,
      })}`,
    }));
    return [{ value: "", label: "None" }, ...list];
  }, [invoices, selectedCustomer]);

  const categoryOptions: SelectOption[] = useMemo(() => {
    const list = memoType === "credit" ? CREDIT_CATEGORIES : DEBIT_CATEGORIES;
    return list.map((cat) => ({ value: cat, label: cat }));
  }, [memoType]);

  function handleMemoTypeChange(typed: "credit" | "debit") {
    setMemoType(typed);
    setCategory(typed === "credit" ? CREDIT_CATEGORIES[0] : DEBIT_CATEGORIES[0]);
  }

  function handleCustomerChange(val: string) {
    setCustomerId(val);
    setInvoiceId("");
    const found = mergedCustomers.find((c) => String(c.id) === val) || null;
    setSelectedCustomer(found);
  }

  const amountCentavos = Math.max(0, Math.round((Number(amountPesos) || 0) * 100));
  const requiresFinanceManager = memoType === "credit" && amountCentavos > 5000000;

  const custIsVat = selectedCustomer ? parseCustomerVatFlag(selectedCustomer.isVAT) : false;
  const debitPreview = DEBIT_ACCOUNT_PREVIEW[category];
  const isVatable =
    memoType === "credit"
      ? custIsVat
      : debitPreview?.vat !== "none" && custIsVat;
  const netCentavos = isVatable
    ? Math.round((amountCentavos * 100) / 112)
    : amountCentavos;
  const vatCentavos = amountCentavos - netCentavos;
  const targetAccountLabel =
    memoType === "credit"
      ? "4190 Returns & Allowances"
      : debitPreview?.account || "4110 Sales";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!customerId) {
      setError("Please select a customer.");
      return;
    }
    if (!category) {
      setError("Please select a category.");
      return;
    }
    if (amountCentavos <= 0) {
      setError("Please enter a valid positive amount.");
      return;
    }
    if (!reason.trim()) {
      setError("Please enter a reason.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        "/api/fm/collection-and-receivables/credit-and-debit-memo/create-memo",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            memoType,
            customerId: Number(customerId),
            invoiceId: invoiceId ? Number(invoiceId) : null,
            category,
            reason: reason.trim(),
            amountCentavos,
            dueDate: memoType === "debit" && dueDate ? dueDate : null,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json.error || "Failed to create memo.";
        setError(msg);
        toast.error(msg);
        return;
      }
      toast.success(
        `${memoType === "credit" ? "Credit" : "Debit"} Memo submitted for approval.`,
      );
      onCreated();
    } catch {
      const msg = "Network error while creating memo.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  const isCredit = memoType === "credit";

  return (
    <Dialog open={true} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="w-[95vw] sm:max-w-3xl overflow-hidden rounded-[2rem] border-none p-0 shadow-2xl"
      >
        <div
          className={cn(
            "relative p-8 text-white transition-colors duration-500",
            isCredit
              ? "bg-gradient-to-br from-blue-600 to-indigo-700"
              : "bg-gradient-to-br from-rose-600 to-red-700",
          )}
        >
          <DialogHeader>
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-card/20 backdrop-blur-md">
                <CreditCard className="h-6 w-6 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <DialogTitle className="text-2xl font-black tracking-tight text-white">
                    New {isCredit ? "Credit" : "Debit"} Memo
                  </DialogTitle>
                  <Badge className="border-none bg-white/20 px-2.5 text-[9px] font-black uppercase tracking-widest text-white">
                    Pending Approval
                  </Badge>
                </div>
                <DialogDescription className="mt-0.5 text-xs font-bold uppercase tracking-widest text-white/80">
                  Creation Engine · Fields marked with * are required
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>
          <div className="pointer-events-none absolute right-0 top-0 p-6 opacity-10">
            <FilePlus2 className="h-28 w-28" />
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <div className="max-h-[70vh] space-y-6 overflow-y-auto bg-muted/40 p-8">
            <div className="rounded-[1.75rem] border border-border/60 bg-card p-6 shadow-sm space-y-6">
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                  Memo Type <RequiredMark />
                </Label>
                <div className="flex w-full rounded-[1rem] border border-border bg-muted/50 p-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleMemoTypeChange("credit")}
                    className={cn(
                      "h-11 flex-1 rounded-xl text-xs font-black uppercase tracking-wider transition-all",
                      isCredit
                        ? "bg-card text-blue-700 shadow-md dark:text-blue-300"
                        : "text-muted-foreground hover:bg-card/50 hover:text-foreground",
                    )}
                  >
                    Credit Memo (Reduces AR)
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleMemoTypeChange("debit")}
                    className={cn(
                      "h-11 flex-1 rounded-xl text-xs font-black uppercase tracking-wider transition-all",
                      !isCredit
                        ? "bg-card text-rose-700 shadow-md dark:text-rose-300"
                        : "text-muted-foreground hover:bg-card/50 hover:text-foreground",
                    )}
                  >
                    Debit Memo (Adds to AR)
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Target Customer <RequiredMark />
                  </Label>
                  <SearchableSelect
                    options={customerOptions}
                    value={customerId}
                    onChange={handleCustomerChange}
                    onSearchChange={searchCustomers}
                    loading={customersLoading}
                    placeholder="Select customer..."
                    searchPlaceholder="Search customer name, store, or code..."
                    dropdownWithinDialog
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Related Invoice
                  </Label>
                  <SearchableSelect
                    options={invoiceOptions}
                    value={invoiceId}
                    onChange={setInvoiceId}
                    loading={invoicesLoading}
                    placeholder={
                      !selectedCustomer
                        ? "Select a customer first"
                        : invoicesLoading
                          ? "Loading invoices..."
                          : "None (optional)"
                    }
                    searchPlaceholder="Search invoice no..."
                    disabled={!selectedCustomer}
                    dropdownWithinDialog
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Memo Category <RequiredMark />
                  </Label>
                  <SearchableSelect
                    options={categoryOptions}
                    value={category}
                    onChange={setCategory}
                    placeholder="Select category..."
                    searchPlaceholder="Search category..."
                    dropdownWithinDialog
                  />
                </div>

                <div
                  className={cn(
                    "grid gap-4",
                    memoType === "debit" ? "grid-cols-2" : "grid-cols-1",
                  )}
                >
                  <div className="space-y-1.5">
                    <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                      Amount (₱, VAT-Inc) <RequiredMark />
                    </Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={amountPesos}
                      onChange={(e) => setAmountPesos(e.target.value)}
                      placeholder="0.00"
                      className="h-11 rounded-xl bg-card font-black tabular-nums text-sm"
                    />
                  </div>
                  {memoType === "debit" ? (
                    <div className="space-y-1.5">
                      <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                        Due Date
                      </Label>
                      <Input
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        className="h-11 rounded-xl bg-card text-xs font-bold"
                      />
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                  Reason / Remarks <RequiredMark />
                </Label>
                <Textarea
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Explain why this memo is being issued..."
                  className="min-h-[90px] rounded-2xl border-border bg-card text-sm font-medium"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
                <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">
                  Net Amount
                </span>
                <p className="mt-1 text-base font-black tabular-nums text-foreground">
                  {formatPhp(netCentavos)}
                </p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
                <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">
                  Output VAT (12%)
                </span>
                <p className="mt-1 text-base font-black tabular-nums text-foreground">
                  {formatPhp(vatCentavos)}
                </p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
                <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground">
                  Total Value
                </span>
                <p
                  className={cn(
                    "mt-1 text-base font-black tabular-nums",
                    isCredit ? "text-blue-600" : "text-rose-600",
                  )}
                >
                  {formatPhp(amountCentavos)}
                </p>
              </div>
              <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs">
                <div className="flex items-center gap-1 text-muted-foreground">
                  <Receipt className="h-3 w-3" />
                  <span className="text-[9px] font-black uppercase tracking-widest">
                    GL Account
                  </span>
                </div>
                <p className="mt-1 truncate text-xs font-black text-foreground">
                  {targetAccountLabel}
                </p>
              </div>
            </div>

            {requiresFinanceManager ? (
              <div className="flex items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Credit memos above ₱50,000.00 require Finance Manager approval.
                </span>
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-bold text-rose-600"
              >
                {error}
              </div>
            ) : null}
          </div>

          <DialogFooter className="flex items-center justify-end gap-3 border-t border-border bg-card p-6">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl font-bold text-muted-foreground hover:text-foreground"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className={cn(
                "h-11 rounded-xl px-7 font-black tracking-tight text-white shadow-lg transition-all active:scale-95",
                isCredit
                  ? "bg-blue-600 shadow-blue-500/25 hover:bg-blue-700"
                  : "bg-rose-600 shadow-rose-500/25 hover:bg-rose-700",
              )}
            >
              {submitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Submitting...
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <Save className="h-4 w-4" />
                  Submit for Approval
                </span>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
