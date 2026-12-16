"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  NewMemoModal,
  type CustomerOption,
} from "./components/NewMemoModal";
import {
  MemoDetailDrawer,
  type MemoRecord,
} from "./components/MemoDetailDrawer";
import {
  SearchableSelect,
  type SelectOption,
} from "./components/SearchableSelect";

type DatePreset =
  | "all"
  | "today"
  | "this_week"
  | "this_month"
  | "this_year"
  | "custom";

const DATE_FILTER_OPTIONS: SelectOption[] = [
  { value: "all", label: "All Dates" },
  { value: "today", label: "Today" },
  { value: "this_week", label: "This Week" },
  { value: "this_month", label: "This Month" },
  { value: "this_year", label: "This Year" },
  { value: "custom", label: "Custom Range" },
];

function formatPhp(centavos: number) {
  return (centavos / 100).toLocaleString("en-PH", {
    style: "currency",
    currency: "PHP",
  });
}

function getDateRangeForPreset(preset: DatePreset, customFrom: string, customTo: string) {
  const now = new Date();
  const toIso = (d: Date) => d.toISOString().slice(0, 10);
  const today = toIso(now);

  if (preset === "today") return { from: today, to: today };
  if (preset === "this_week") {
    const start = new Date(now);
    start.setDate(now.getDate() - now.getDay());
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { from: toIso(start), to: toIso(end) };
  }
  if (preset === "this_month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { from: toIso(start), to: toIso(end) };
  }
  if (preset === "this_year") {
    return {
      from: `${now.getFullYear()}-01-01`,
      to: `${now.getFullYear()}-12-31`,
    };
  }
  if (preset === "custom") {
    return { from: customFrom, to: customTo };
  }
  return { from: "", to: "" };
}

export default function CreditDebitMemo({
  collector: _collector,
  date: _date,
}: {
  collector: string;
  date: string;
}) {
  const [memos, setMemos] = useState<MemoRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [filterCustomers, setFilterCustomers] = useState<CustomerOption[]>([]);
  const [filterCustLoading, setFilterCustLoading] = useState(false);
  const [selectedFilterCustomer, setSelectedFilterCustomer] =
    useState<CustomerOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [statusFilter, setStatusFilter] = useState("all");
  const [customerFilter, setCustomerFilter] = useState("all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [showNewModal, setShowNewModal] = useState(false);
  const [selectedMemo, setSelectedMemo] = useState<MemoRecord | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [mRes, cRes] = await Promise.all([
        fetch("/api/fm/collection-and-receivables/credit-and-debit-memo/memos"),
        fetch("/api/fm/collection-and-receivables/credit-and-debit-memo/customers"),
      ]);
      const [mJson, cJson] = await Promise.all([
        mRes.json().catch(() => ({})),
        cRes.json().catch(() => ({})),
      ]);
      if (!mRes.ok) throw new Error(mJson.error || "Failed to load memos.");
      setMemos(Array.isArray(mJson.data) ? mJson.data : []);
      const custList = Array.isArray(cJson.data) ? cJson.data : [];
      setCustomers(custList);
      setFilterCustomers(custList);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const searchFilterCustomers = useCallback(async (q: string) => {
    setFilterCustLoading(true);
    try {
      const params = q ? `?search=${encodeURIComponent(q)}` : "";
      const res = await fetch(
        `/api/fm/collection-and-receivables/credit-and-debit-memo/customers${params}`,
      );
      const json = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(json.data)) {
        setFilterCustomers(json.data);
      }
    } finally {
      setFilterCustLoading(false);
    }
  }, []);

  const mergedFilterCustomers = useMemo(() => {
    if (!selectedFilterCustomer) return filterCustomers;
    if (filterCustomers.some((c) => c.id === selectedFilterCustomer.id))
      return filterCustomers;
    return [selectedFilterCustomer, ...filterCustomers];
  }, [filterCustomers, selectedFilterCustomer]);

  const customerFilterOptions: SelectOption[] = useMemo(
    () => [
      { value: "all", label: "All Customers" },
      ...mergedFilterCustomers.map((c) => ({
        value: String(c.id),
        label: c.customer_name,
        sublabel: c.customer_code,
      })),
    ],
    [mergedFilterCustomers],
  );

  const hasFilters =
    statusFilter !== "all" ||
    customerFilter !== "all" ||
    datePreset !== "all" ||
    search.trim() !== "";

  function clearFilters() {
    setStatusFilter("all");
    setCustomerFilter("all");
    setSelectedFilterCustomer(null);
    setDatePreset("all");
    setDateFrom("");
    setDateTo("");
    setSearch("");
    setPage(1);
  }

  const filteredMemos = useMemo(() => {
    const q = search.trim().toLowerCase();
    const { from, to } = getDateRangeForPreset(datePreset, dateFrom, dateTo);
    return memos.filter((m) => {
      if (statusFilter !== "all" && m.status !== statusFilter) return false;
      if (customerFilter !== "all" && String(m.customer_id) !== customerFilter)
        return false;
      const createdDate = m.created_at ? m.created_at.slice(0, 10) : "";
      if (from && createdDate < from) return false;
      if (to && createdDate > to) return false;
      if (q) {
        const hay = [
          m.memo_no,
          m.customer_name,
          m.customer_code,
          m.invoice_no || "",
          m.category,
          m.reason,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [memos, statusFilter, customerFilter, datePreset, dateFrom, dateTo, search]);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, customerFilter, datePreset, dateFrom, dateTo, search, pageSize]);

  const totalCount = filteredMemos.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const paginatedMemos = filteredMemos.slice(startIdx, startIdx + pageSize);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Credit &amp; Debit Memos
          </h1>
          <p className="text-sm text-muted-foreground">
            Correct posted invoices with approval trail
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          New Memo
        </button>
      </div>

      <div className="space-y-3 rounded-lg border bg-card p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            placeholder="Search memo no., customer, invoice..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs lg:col-span-2"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs"
          >
            <option value="all">All Statuses</option>
            <option value="Pending Approval">Pending Approval</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Rejected</option>
          </select>
          <SearchableSelect
            options={customerFilterOptions}
            value={customerFilter}
            onChange={(val) => {
              setCustomerFilter(val);
              if (val === "all") {
                setSelectedFilterCustomer(null);
              } else {
                const found =
                  mergedFilterCustomers.find((c) => String(c.id) === val) || null;
                setSelectedFilterCustomer(found);
              }
            }}
            onSearchChange={searchFilterCustomers}
            loading={filterCustLoading}
            placeholder="All Customers"
            searchPlaceholder="Search customer..."
          />
          <div className="flex gap-2">
            <SearchableSelect
              options={DATE_FILTER_OPTIONS}
              value={datePreset}
              onChange={(val) => setDatePreset((val as DatePreset) || "all")}
              placeholder="All Dates"
              searchPlaceholder="Filter by date..."
            />
            {hasFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="h-9 shrink-0 rounded-md border px-3 text-xs hover:bg-muted"
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>

        {datePreset === "custom" ? (
          <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Date From
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Date To
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs"
              />
            </div>
          </div>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 p-4 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-4 py-3">Memo No.</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Invoice</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  Loading memos...
                </td>
              </tr>
            ) : paginatedMemos.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                  No credit or debit memos found.
                </td>
              </tr>
            ) : (
              paginatedMemos.map((m) => (
                <tr
                  key={m.id}
                  onClick={() => setSelectedMemo(m)}
                  className="cursor-pointer hover:bg-muted/40"
                >
                  <td className="px-4 py-3 font-medium">{m.memo_no}</td>
                  <td className="px-4 py-3 capitalize">{m.memo_type}</td>
                  <td className="px-4 py-3">{m.customer_name}</td>
                  <td className="px-4 py-3">{m.invoice_no || "—"}</td>
                  <td className="px-4 py-3">{m.category}</td>
                  <td className="px-4 py-3 text-right font-medium">
                    {formatPhp(m.amount_centavos)}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium">
                      {m.status}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
          <div>
            {totalCount === 0
              ? "Showing 0 results"
              : `Showing ${startIdx + 1}–${Math.min(startIdx + pageSize, totalCount)} of ${totalCount}`}
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span>Rows:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="h-7 rounded border border-input bg-background px-2 text-xs text-foreground"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border px-2.5 py-1 text-foreground hover:bg-muted disabled:opacity-50"
              >
                Previous
              </button>
              <span className="px-1 text-foreground">
                Page {safePage} of {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border px-2.5 py-1 text-foreground hover:bg-muted disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>

      {showNewModal ? (
        <NewMemoModal
          initialCustomers={customers}
          onClose={() => setShowNewModal(false)}
          onCreated={() => {
            setShowNewModal(false);
            loadAll();
          }}
        />
      ) : null}

      {selectedMemo ? (
        <MemoDetailDrawer
          memo={selectedMemo}
          onClose={() => setSelectedMemo(null)}
        />
      ) : null}
    </div>
  );
}
