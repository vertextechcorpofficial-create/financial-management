"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { SearchableSelect, type SelectOption } from "./SearchableSelect";

export type CustomerOption = {
  id: number;
  customer_code: string;
  customer_name: string;
  store_name?: string | null;
  isVAT: number;
  payment_term: number | null;
};

export type InvoiceOption = {
  invoice_id: number;
  invoice_no: string | null;
  customer_code: string | null;
  total_amount: number | null;
};

const CREDIT_CATEGORIES = [
  "Billing correction (overcharge)",
  "SLA credit",
  "Mid-cycle downgrade",
  "Pricing adjustment (decrease)",
  "Returned goods",
];

const DEBIT_CATEGORIES = [
  "Undercharge / billing correction",
  "Additional goods or services",
  "Price adjustment (increase)",
  "Reimbursable charges (freight, delivery)",
  "Late-payment interest / penalty",
  "Returned check charges",
  "Early termination fee",
];

const MEMO_TYPE_OPTIONS: SelectOption[] = [
  { value: "credit", label: "Credit Memo", sublabel: "Reduces customer balance" },
  { value: "debit", label: "Debit Memo", sublabel: "Adds to customer balance" },
];

function RequiredMark() {
  return <span className="ml-0.5 text-destructive">*</span>;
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

  function handleMemoTypeChange(nextType: string) {
    const typed = nextType === "debit" ? "debit" : "credit";
    setMemoType(typed);
    setCategory(typed === "credit" ? CREDIT_CATEGORIES[0] : DEBIT_CATEGORIES[0]);
  }

  function handleCustomerChange(val: string) {
    setCustomerId(val);
    setInvoiceId("");
    const found = mergedCustomers.find((c) => String(c.id) === val) || null;
    setSelectedCustomer(found);
  }

  const amountCentavos = Math.round((Number(amountPesos) || 0) * 100);
  const requiresFinanceManager = memoType === "credit" && amountCentavos > 5000000;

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
        setError(json.error || "Failed to create memo.");
        return;
      }
      onCreated();
    } catch {
      setError("Network error while creating memo.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-lg rounded-lg border bg-background p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between border-b pb-3">
          <div>
            <h2 className="text-base font-semibold">New Memo</h2>
            <p className="text-xs text-muted-foreground">
              Fields marked with <span className="text-destructive">*</span> are required.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted"
          >
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">
              Memo Type <RequiredMark />
            </label>
            <SearchableSelect
              options={MEMO_TYPE_OPTIONS}
              value={memoType}
              onChange={handleMemoTypeChange}
              placeholder="Select memo type..."
              searchPlaceholder="Search memo type..."
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">
              Customer <RequiredMark />
            </label>
            <SearchableSelect
              options={customerOptions}
              value={customerId}
              onChange={handleCustomerChange}
              onSearchChange={searchCustomers}
              loading={customersLoading}
              placeholder="Select customer..."
              searchPlaceholder="Search customer name, store, or code..."
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">
              Related Invoice
            </label>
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
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">
              Category <RequiredMark />
            </label>
            <SearchableSelect
              options={categoryOptions}
              value={category}
              onChange={setCategory}
              placeholder="Select category..."
              searchPlaceholder="Search category..."
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">
                Amount (₱, VAT-inclusive) <RequiredMark />
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={amountPesos}
                onChange={(e) => setAmountPesos(e.target.value)}
                placeholder="0.00"
                className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs"
              />
            </div>
            {memoType === "debit" ? (
              <div>
                <label className="mb-1 block text-xs font-medium">
                  Due Date
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs"
                />
              </div>
            ) : null}
          </div>

          {requiresFinanceManager ? (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              Credit memos above ₱50,000.00 require Finance Manager approval.
            </div>
          ) : null}

          <div>
            <label className="mb-1 block text-xs font-medium">
              Reason <RequiredMark />
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why this memo is being issued..."
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs"
            />
          </div>

          {error ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 border-t pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border px-4 py-2 text-sm hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? "Submitting..." : "Submit for Approval"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
