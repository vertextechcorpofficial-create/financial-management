"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  CreditCard,
  Database,
  Filter,
  FilterX,
  Layers,
  Plus,
  Receipt,
  RefreshCcw,
  Search,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  CREDIT_CATEGORIES,
  DEBIT_CATEGORIES,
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

const STATUS_FILTER_OPTIONS: SelectOption[] = [
  { value: "all", label: "All Statuses" },
  { value: "Pending Approval", label: "Pending Approval" },
  { value: "Approved", label: "Approved" },
  { value: "Rejected", label: "Rejected" },
];

const DATE_FILTER_OPTIONS: SelectOption[] = [
  { value: "all", label: "All Dates" },
  { value: "today", label: "Today" },
  { value: "this_week", label: "This Week" },
  { value: "this_month", label: "This Month" },
  { value: "this_year", label: "This Year" },
  { value: "custom", label: "Custom Range" },
];

const ALL_CATEGORY_OPTIONS: SelectOption[] = [
  { value: "all", label: "All Categories" },
  ...[...CREDIT_CATEGORIES, ...DEBIT_CATEGORIES].map((cat) => ({
    value: cat,
    label: cat,
  })),
];

function formatPhp(centavos: number) {
  return (centavos / 100).toLocaleString("en-PH", {
    style: "currency",
    currency: "PHP",
  });
}

function getDateRangeForPreset(
  preset: DatePreset,
  customFrom: string,
  customTo: string,
) {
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

export default function CreditDebitMemo() {
  const [memos, setMemos] = useState<MemoRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [filterCustomers, setFilterCustomers] = useState<CustomerOption[]>([]);
  const [filterCustLoading, setFilterCustLoading] = useState(false);
  const [selectedFilterCustomer, setSelectedFilterCustomer] =
    useState<CustomerOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [activeTab, setActiveTab] = useState<"all" | "credit" | "debit">("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [customerFilter, setCustomerFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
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
    activeTab !== "all" ||
    statusFilter !== "all" ||
    customerFilter !== "all" ||
    categoryFilter !== "all" ||
    datePreset !== "all" ||
    search.trim() !== "";

  function clearFilters() {
    setActiveTab("all");
    setStatusFilter("all");
    setCustomerFilter("all");
    setSelectedFilterCustomer(null);
    setCategoryFilter("all");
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
      if (activeTab !== "all" && m.memo_type !== activeTab) return false;
      if (statusFilter !== "all" && m.status !== statusFilter) return false;
      if (customerFilter !== "all" && String(m.customer_id) !== customerFilter)
        return false;
      if (categoryFilter !== "all" && m.category !== categoryFilter) return false;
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
  }, [
    memos,
    activeTab,
    statusFilter,
    customerFilter,
    categoryFilter,
    datePreset,
    dateFrom,
    dateTo,
    search,
  ]);

  const totalCount = filteredMemos.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const paginatedMemos = filteredMemos.slice(startIdx, startIdx + pageSize);

  const stats = useMemo(() => {
    const totalValueCents = filteredMemos.reduce(
      (sum, m) => sum + (Number(m.amount_centavos) || 0),
      0,
    );
    const pendingList = filteredMemos.filter(
      (m) => m.status === "Pending Approval",
    );
    const fmPendingCount = pendingList.filter(
      (m) => m.requires_finance_manager === 1,
    ).length;
    const approvedValueCents = filteredMemos
      .filter((m) => m.status === "Approved")
      .reduce((sum, m) => sum + (Number(m.amount_centavos) || 0), 0);

    return {
      totalValueCents,
      pendingCount: pendingList.length,
      fmPendingCount,
      approvedValueCents,
    };
  }, [filteredMemos]);

  if (loading && memos.length === 0) {
    return (
      <div className="min-h-screen space-y-6 p-6 lg:p-10">
        <Skeleton className="mb-8 h-20 w-1/2 rounded-full" />
        <div className="grid grid-cols-1 gap-6 md:grid-cols-4">
          <Skeleton className="h-36 rounded-[2.5rem]" />
          <Skeleton className="h-36 rounded-[2.5rem]" />
          <Skeleton className="h-36 rounded-[2.5rem]" />
          <Skeleton className="h-36 rounded-[2.5rem]" />
        </div>
        <Skeleton className="h-[500px] w-full rounded-[2.5rem]" />
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-[1700px] flex-col gap-6 p-6 pb-28 duration-700 animate-in fade-in slide-in-from-bottom-4 lg:p-10">
      {/* Hero Action Header */}
      <div className="flex flex-col justify-between gap-8 border-b border-muted/50 pb-4 lg:flex-row lg:items-end">
        <div className="space-y-4">
          <div className="flex items-center gap-5">
            <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-2xl shadow-blue-500/30 ring-4 ring-blue-50/50 dark:ring-blue-950/40">
              <Database className="h-8 w-8" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-4xl font-black tracking-tighter text-foreground lg:text-5xl">
                  Credit &amp; Debit Memos
                </h1>
                <Badge className="h-6 rounded-full border-none bg-blue-500/15 px-3 text-[10px] font-black uppercase tracking-widest text-blue-700 shadow-sm shadow-blue-500/10 hover:bg-blue-500/25 dark:text-blue-300">
                  Master List
                </Badge>
              </div>
              <p className="mt-1.5 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.25em] text-muted-foreground opacity-80">
                <Layers className="h-3 w-3" />
                Comprehensive Memo Directory
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-[2rem] border border-border bg-card p-2 shadow-xl shadow-black/10 ring-4 ring-border/30 dark:shadow-black/40">
          <Button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="h-14 rounded-[1.5rem] bg-blue-600 px-7 text-sm font-black tracking-tight text-white shadow-lg shadow-blue-500/25 transition-all hover:bg-blue-700 active:scale-95"
          >
            <Plus className="mr-2 h-5 w-5" />
            New Memo
          </Button>

          <div className="group relative">
            <Search className="absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-blue-600" />
            <Input
              aria-label="Search memo number, customer, invoice, or category"
              placeholder="Memo, customer, invoice, or category..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="h-14 w-[260px] rounded-[1.5rem] border-none bg-muted/50 pl-12 text-sm font-bold text-foreground transition-all focus:bg-card focus:ring-2 focus:ring-blue-500/20 sm:w-[330px]"
            />
          </div>

          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={loadAll}
            disabled={loading}
            className="h-14 w-14 rounded-[1.5rem] bg-slate-900 text-white shadow-xl shadow-slate-900/10 transition-all hover:bg-slate-800 active:scale-90"
          >
            <RefreshCcw
              className={cn("h-5 w-5", loading && "animate-spin text-blue-400")}
            />
          </Button>
        </div>
      </div>

      {/* Type Tabs */}
      <div className="flex w-fit rounded-[1.25rem] border border-border bg-muted/50 p-1.5 shadow-inner">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setActiveTab("all");
            setPage(1);
          }}
          className={cn(
            "h-10 rounded-xl px-8 text-xs font-black transition-all",
            activeTab === "all"
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:bg-card/50 hover:text-foreground",
          )}
        >
          All Memos
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setActiveTab("credit");
            setPage(1);
          }}
          className={cn(
            "h-10 rounded-xl px-8 text-xs font-black transition-all",
            activeTab === "credit"
              ? "bg-card text-blue-700 shadow-sm dark:text-blue-300"
              : "text-muted-foreground hover:bg-card/50 hover:text-foreground",
          )}
        >
          Credit Memos
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setActiveTab("debit");
            setPage(1);
          }}
          className={cn(
            "h-10 rounded-xl px-8 text-xs font-black transition-all",
            activeTab === "debit"
              ? "bg-card text-red-700 shadow-sm dark:text-rose-300"
              : "text-muted-foreground hover:bg-card/50 hover:text-foreground",
          )}
        >
          Debit Memos
        </Button>
      </div>

      {/* Filtering Bar */}
      <div className="flex flex-wrap items-center gap-4 rounded-[2.5rem] border border-border bg-card p-5 shadow-2xl shadow-black/10 dark:shadow-black/40">
        <div className="flex items-center gap-3 border-r border-border pr-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 text-blue-500 shadow-lg">
            <Filter className="h-4 w-4" />
          </div>
          <span className="text-xs font-black uppercase tracking-widest text-muted-foreground">
            Filters
          </span>
        </div>

        <div className="min-w-[170px] flex-1">
          <SearchableSelect
            options={STATUS_FILTER_OPTIONS}
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val);
              setPage(1);
            }}
            placeholder="Filter by Status"
            searchPlaceholder="Search status..."
          />
        </div>

        <div className="min-w-[220px] flex-1">
          <SearchableSelect
            options={customerFilterOptions}
            value={customerFilter}
            onChange={(val) => {
              setCustomerFilter(val);
              setPage(1);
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
            placeholder="Filter by Customer"
            searchPlaceholder="Search customer..."
          />
        </div>

        <div className="min-w-[200px] flex-1">
          <SearchableSelect
            options={ALL_CATEGORY_OPTIONS}
            value={categoryFilter}
            onChange={(val) => {
              setCategoryFilter(val);
              setPage(1);
            }}
            placeholder="Filter by Category"
            searchPlaceholder="Search category..."
          />
        </div>

        <div className="min-w-[170px] flex-1">
          <SearchableSelect
            options={DATE_FILTER_OPTIONS}
            value={datePreset}
            onChange={(val) => {
              setDatePreset((val as DatePreset) || "all");
              setPage(1);
            }}
            placeholder="All Dates"
            searchPlaceholder="Filter by date..."
          />
        </div>

        {datePreset === "custom" ? (
          <div className="flex items-center gap-2 rounded-2xl border border-border bg-muted/50 p-1">
            <span className="pl-3 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
              Range
            </span>
            <div className="flex items-center gap-1">
              <Input
                type="date"
                aria-label="Date from"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="h-9 w-[132px] rounded-xl border-none bg-transparent text-xs font-bold text-foreground shadow-none hover:bg-card focus:bg-card dark:[color-scheme:dark]"
              />
              <span className="font-bold text-muted-foreground">-</span>
              <Input
                type="date"
                aria-label="Date to"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                className="h-9 w-[132px] rounded-xl border-none bg-transparent text-xs font-bold text-foreground shadow-none hover:bg-card focus:bg-card dark:[color-scheme:dark]"
              />
            </div>
          </div>
        ) : null}

        {hasFilters ? (
          <Button
            type="button"
            variant="ghost"
            onClick={clearFilters}
            className="flex h-11 items-center gap-2 rounded-xl px-4 text-[10px] font-black uppercase tracking-widest text-muted-foreground transition-all hover:bg-red-500/20 hover:text-red-500"
          >
            <FilterX className="h-4 w-4" />
            Reset
          </Button>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-3xl border border-rose-500/30 bg-rose-500/10 px-6 py-4 text-sm font-bold text-rose-600"
        >
          {error}
        </div>
      ) : null}

      {/* Stats Summary Area */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
        <StatsCard
          label="Total Memos"
          value={totalCount}
          icon={Database}
          color="blue"
          trend={hasFilters ? "Filtered Set" : "All Records"}
        />
        <StatsCard
          label="Total Value"
          value={formatPhp(stats.totalValueCents)}
          icon={CreditCard}
          color="blue"
          trend="Gross Credits & Debits"
        />
        <StatsCard
          label="Pending Approval"
          value={stats.pendingCount}
          icon={Layers}
          color="amber"
          trend={
            stats.fmPendingCount > 0
              ? `${stats.fmPendingCount} Finance Manager (>₱50k)`
              : "Awaiting Decision"
          }
        />
        <StatsCard
          label="Approved Value"
          value={formatPhp(stats.approvedValueCents)}
          icon={ArrowUpRight}
          color="green"
          trend="Posted Adjustments"
        />
      </div>

      {/* Main Directory Table Card */}
      <div className="flex flex-col overflow-hidden rounded-[2.5rem] border border-border bg-card shadow-2xl shadow-black/10 dark:shadow-black/40">
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-4 border-b border-border bg-card p-6 px-8 lg:px-10">
          <div className="flex items-center gap-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-blue-500/20 bg-blue-500/10 shadow-sm shadow-blue-500/5">
              <Search className="h-5 w-5 text-blue-600" />
            </div>
            <div>
              <h2 className="text-sm font-black uppercase tracking-widest text-foreground">
                Memo Directory
              </h2>
              <p className="mt-0.5 text-[10px] font-bold uppercase italic tracking-widest text-muted-foreground">
                {totalCount === 0
                  ? "Showing 0 results"
                  : `Showing ${startIdx + 1}–${Math.min(startIdx + pageSize, totalCount)} of ${totalCount}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
            <div className="flex items-center gap-2">
              <span>Rows</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="h-8 rounded-xl border border-border bg-muted/40 px-2.5 text-xs font-black text-foreground outline-none"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>
            <span>
              Page {safePage} of {totalPages}
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-x-auto">
          {paginatedMemos.length === 0 ? (
            <div className="flex flex-col items-center justify-center bg-muted/20 px-10 py-32 text-center">
              <div className="mb-8 flex h-28 w-28 items-center justify-center rounded-[2.5rem] border bg-card shadow-2xl shadow-black/10 ring-8 ring-border/30 dark:shadow-black/40">
                <CheckCircle2 className="h-12 w-12 text-green-500" />
              </div>
              <h3 className="mb-2 text-2xl font-black uppercase italic tracking-tighter text-foreground">
                No Records Found
              </h3>
              <p className="max-w-[350px] text-xs font-black uppercase leading-relaxed tracking-[0.2em] text-muted-foreground opacity-60">
                Adjust your filters or create a new credit or debit memo.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow className="border-b border-border hover:bg-transparent">
                  <TableHead className="min-w-[200px] py-6 pl-8 text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground/80 lg:pl-10">
                    Memo # &amp; Status
                  </TableHead>
                  <TableHead className="min-w-[230px] text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground/80">
                    Customer &amp; Related Invoice
                  </TableHead>
                  <TableHead className="min-w-[220px] text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground/80">
                    Category &amp; Remarks
                  </TableHead>
                  <TableHead className="min-w-[180px] text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground/80">
                    Memo Amount
                  </TableHead>
                  <TableHead className="min-w-[150px] pr-8 text-right text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground/80 lg:pr-10">
                    Action
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedMemos.map((memo) => {
                  const isCredit = memo.memo_type === "credit";
                  return (
                    <TableRow
                      key={memo.id}
                      onClick={() => setSelectedMemo(memo)}
                      className="group cursor-pointer border-b border-border/60 transition-all duration-300 hover:bg-blue-500/5"
                    >
                      <TableCell className="py-6 pl-8 lg:pl-10">
                        <div className="flex flex-col items-start gap-2">
                          <span className="text-lg font-black tracking-tighter text-foreground transition-colors group-hover:text-blue-600">
                            {memo.memo_no}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              className={cn(
                                "border-none px-2 text-[9px] font-black uppercase tracking-widest shadow-xs",
                                memo.status === "Approved"
                                  ? "bg-green-500/15 text-green-700 hover:bg-green-500/25 dark:text-green-300"
                                  : memo.status === "Pending Approval"
                                    ? "bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                                    : "bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300",
                              )}
                            >
                              {memo.status}
                            </Badge>
                            <Badge
                              variant="secondary"
                              className={cn(
                                "text-[9px] font-black uppercase tracking-widest",
                                isCredit
                                  ? "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                                  : "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                              )}
                            >
                              {isCredit ? "CREDIT" : "DEBIT"}
                            </Badge>
                            <Badge
                              variant="outline"
                              className="border-border bg-card text-[9px] font-black uppercase tracking-widest text-muted-foreground shadow-xs"
                            >
                              {new Date(memo.created_at).toLocaleDateString()}
                            </Badge>
                            {memo.requires_finance_manager === 1 ? (
                              <Badge className="border-none bg-amber-500/20 text-[9px] font-black uppercase tracking-widest text-amber-800 dark:text-amber-200">
                                FM &gt; ₱50K
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-700 shadow-xs dark:text-indigo-300">
                              <User className="h-3 w-3" />
                            </div>
                            <p className="break-words text-sm font-black tracking-tight text-foreground">
                              {memo.customer_name}
                            </p>
                          </div>
                          {memo.customer_code ? (
                            <p className="ml-8 text-[10px] font-bold uppercase tracking-widest text-blue-600 opacity-85">
                              {memo.customer_code}
                            </p>
                          ) : null}
                          <div className="ml-8 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-muted-foreground opacity-80">
                            <Receipt className="h-3 w-3 shrink-0" />
                            <span>
                              {memo.invoice_no
                                ? `Invoice: ${memo.invoice_no}`
                                : "Unlinked / Account Memo"}
                            </span>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="flex flex-col gap-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-black leading-none tracking-tight text-foreground">
                              {memo.category}
                            </p>
                            {memo.revenue_account_code ? (
                              <Badge
                                variant="outline"
                                className="rounded-md px-1.5 py-0 text-[9px] font-black uppercase tracking-widest text-muted-foreground"
                              >
                                GL {memo.revenue_account_code}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="line-clamp-2 break-words text-[11px] font-medium italic text-muted-foreground">
                            {memo.reason || "No reason specified"}
                          </p>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <span className="text-2xl font-black tabular-nums tracking-tighter text-foreground">
                            {formatPhp(memo.amount_centavos)}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant="outline"
                              className="rounded-lg border border-blue-500/20 bg-blue-500/10 px-2 py-0.5 text-[9px] font-black text-blue-700 dark:text-blue-300"
                            >
                              NET: {formatPhp(memo.net_amount_centavos)}
                            </Badge>
                            {memo.vat_amount_centavos > 0 ? (
                              <Badge
                                variant="outline"
                                className="rounded-lg border border-border bg-muted/40 px-2 py-0.5 text-[9px] font-black text-muted-foreground"
                              >
                                VAT: {formatPhp(memo.vat_amount_centavos)}
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="pr-8 text-right lg:pr-10">
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMemo(memo);
                            }}
                            className="h-11 rounded-[1.25rem] border-2 border-border bg-card px-5 text-xs font-black uppercase tracking-[0.2em] text-muted-foreground shadow-xs transition-all duration-300 hover:border-blue-500 hover:bg-blue-500/15 hover:text-blue-700 active:scale-95 dark:hover:text-blue-300"
                          >
                            Details
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>

        {/* Pagination Footer */}
        <div className="flex items-center justify-center border-t border-border bg-muted/30 py-6">
          <Pagination>
            <PaginationContent className="gap-2">
              <PaginationItem>
                <PaginationPrevious
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  className={cn(
                    "h-11 w-auto rounded-xl border bg-card px-4 text-xs font-black uppercase tracking-widest shadow-xs transition-all active:scale-95",
                    safePage <= 1
                      ? "pointer-events-none opacity-30"
                      : "cursor-pointer hover:bg-muted",
                  )}
                />
              </PaginationItem>

              {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => {
                if (
                  p === 1 ||
                  p === totalPages ||
                  (p >= safePage - 1 && p <= safePage + 1)
                ) {
                  return (
                    <PaginationItem key={p}>
                      <PaginationLink
                        onClick={() => setPage(p)}
                        isActive={safePage === p}
                        className={cn(
                          "h-11 w-11 cursor-pointer rounded-xl text-sm font-black transition-all active:scale-95",
                          safePage === p
                            ? "bg-slate-900 text-white shadow-xl shadow-slate-900/10 hover:bg-slate-900 hover:text-white"
                            : "border bg-card text-muted-foreground hover:bg-muted",
                        )}
                      >
                        {p}
                      </PaginationLink>
                    </PaginationItem>
                  );
                }
                if (p === safePage - 2 || p === safePage + 2) {
                  return (
                    <PaginationItem key={p}>
                      <PaginationEllipsis className="mt-1" />
                    </PaginationItem>
                  );
                }
                return null;
              })}

              <PaginationItem>
                <PaginationNext
                  onClick={() =>
                    setPage((prev) => Math.min(totalPages, prev + 1))
                  }
                  className={cn(
                    "h-11 w-auto rounded-xl border bg-card px-4 text-xs font-black uppercase tracking-widest shadow-xs transition-all active:scale-95",
                    safePage >= totalPages
                      ? "pointer-events-none opacity-30"
                      : "cursor-pointer hover:bg-muted",
                  )}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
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
          key={selectedMemo.id}
          memo={selectedMemo}
          onClose={() => setSelectedMemo(null)}
        />
      ) : null}
    </div>
  );
}

interface StatsCardProps {
  label: string;
  value: string | number;
  icon: React.ElementType;
  color: "amber" | "blue" | "green";
  trend: string;
}

function StatsCard({ label, value, icon: Icon, color, trend }: StatsCardProps) {
  const gradientStyles = {
    amber: "from-amber-400 to-orange-500",
    blue: "from-blue-500 to-indigo-600",
    green: "from-emerald-400 to-green-500",
  };
  const dotStyles = {
    amber: "bg-amber-500 shadow-amber-200",
    blue: "bg-blue-500 shadow-blue-200",
    green: "bg-emerald-500 shadow-emerald-200",
  };

  return (
    <div className="group relative overflow-hidden rounded-[2.5rem] border border-border bg-card p-8 shadow-2xl shadow-black/10 transition-all duration-700 hover:scale-[1.02] dark:shadow-black/40">
      <div className="pointer-events-none absolute -right-6 -top-6 opacity-[0.08] transition-all duration-700 group-hover:rotate-12 group-hover:scale-125 group-hover:opacity-[0.15]">
        <Icon className="h-44 w-44 text-foreground" />
      </div>

      <div className="relative z-10 space-y-6">
        <div
          className={cn(
            "flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-2xl",
            gradientStyles[color],
          )}
        >
          <Icon className="h-7 w-7" />
        </div>

        <div className="space-y-1.5 pt-1">
          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-muted-foreground opacity-80">
            {label}
          </p>
          <h2 className="break-all text-2xl font-black leading-tight tracking-tighter tabular-nums text-foreground lg:text-3xl">
            {value}
          </h2>
        </div>

        <div className="flex items-center gap-3 border-t border-border/60 pt-4">
          <div
            className={cn(
              "h-2.5 w-2.5 animate-pulse rounded-full shadow-sm",
              dotStyles[color],
            )}
          />
          <span className="text-[10px] font-black uppercase italic tracking-[0.25em] text-muted-foreground">
            {trend}
          </span>
        </div>
      </div>
    </div>
  );
}
