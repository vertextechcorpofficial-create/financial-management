"use client";

import React, { useState, useEffect, useMemo } from "react";
import { RefreshCw } from "lucide-react";
import {
  ExpenseSummaryItem,
  SupplierOption,
  ChartOfAccountOption,
  DivisionInfo,
  DepartmentOption,
  SummaryFilterState,
  ExpenseApproverOption,
  UnfinishedWeekSummary,
  CashIssuanceSummaryItem,
  CashIssuanceSalesmanGroup,
  CashEncoderOption,
} from "./types";
import { SummaryMetricsCards } from "./components/SummaryMetricsCards";
import { SummaryFiltersBar } from "./components/SummaryFiltersBar";
import { SummaryEncoderCardsGrid } from "./components/SummaryEncoderCardsGrid";
import { ExpenseSummaryTable } from "./components/ExpenseSummaryTable";
import { ExpenseDetailsModal } from "./components/ExpenseDetailsModal";

export const ExpenseSummaryV2Module: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [expenses, setExpenses] = useState<ExpenseSummaryItem[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [coas, setCoas] = useState<ChartOfAccountOption[]>([]);
  const [divisions, setDivisions] = useState<DivisionInfo[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [approvers, setApprovers] = useState<ExpenseApproverOption[]>([]);
  const [cashIssuances, setCashIssuances] = useState<CashIssuanceSummaryItem[]>([]);
  const [cashPage, setCashPage] = useState(0);
  const [cashTotalPages, setCashTotalPages] = useState(1);
  const [cashSearch, setCashSearch] = useState("");
  const [cashStatus, setCashStatus] = useState("All");
  const [cashEncoderOptions, setCashEncoderOptions] = useState<CashEncoderOption[]>([]);
  const [unfinishedSearch, setUnfinishedSearch] = useState("");
  const [unfinishedStatus, setUnfinishedStatus] = useState("All");
  const [unfinishedSort, setUnfinishedSort] = useState("latest");
  const [cashSort, setCashSort] = useState("latest");
  const [cashEncoder, setCashEncoder] = useState("All");

  // Navigation state: null = Encoders List (Screen 1), number = Selected Encoder ID (Screen 2)
  const [selectedEncoderId, setSelectedEncoderId] = useState<number | null>(null);
  const [selectedWeekLabel, setSelectedWeekLabel] = useState<string | null>(null);
  const [selectedExpenseId, setSelectedExpenseId] = useState<number | null>(null);

  const fetchCashPage = async (page: number, docNo = cashSearch, status = cashStatus, disbursementId?: number | null, encoderId?: number | null) => {
    const pageSize = 100;
    const params = new URLSearchParams({ page: String(page), size: String(pageSize), type: "All", status, source: "EXPENSE_V2" });
    if (docNo.trim()) params.set("docNo", docNo.trim());
    if (disbursementId) params.set("disbursementId", String(disbursementId));
    if (encoderId) params.set("encoderId", String(encoderId));
    const response = await fetch(`/api/fm/treasury/disbursements?${params.toString()}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Failed to fetch cash issuance records");
    const result = await response.json() as { content?: CashIssuanceSummaryItem[]; totalPages?: number; totalElements?: number };
    setCashIssuances(result.content || []);
    setCashTotalPages(Math.max(1, result.totalElements ? Math.ceil(result.totalElements / pageSize) : Number(result.totalPages || 1)));
    setCashPage(page);
  };
  const fetchCashEncoderOptions = async () => {
    try {
      const firstResponse = await fetch("/api/fm/treasury/disbursements?page=0&size=100&type=All&status=All&source=EXPENSE_V2", { cache: "no-store" });
      if (!firstResponse.ok) return;
      const first = await firstResponse.json() as { content?: CashIssuanceSummaryItem[]; totalPages?: number };
      const pages = Math.max(1, Number(first.totalPages || 1));
      const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, index) => fetch(`/api/fm/treasury/disbursements?page=${index + 1}&size=100&type=All&status=All&source=EXPENSE_V2`, { cache: "no-store" }).then((response) => response.ok ? response.json() as Promise<{ content?: CashIssuanceSummaryItem[] }> : { content: [] })));
      const options = new Map<number, CashEncoderOption>();
      [first, ...rest].flatMap((page) => page.content || []).forEach((item) => { if (item.encoderId && item.encoderName) options.set(Number(item.encoderId), { encoderId: Number(item.encoderId), encoderName: item.encoderName }); });
      setCashEncoderOptions([...options.values()].sort((a, b) => a.encoderName.localeCompare(b.encoderName)));
    } catch { setCashEncoderOptions([]); }
  };

  // Selected item for details modal
  const [activeItem, setActiveItem] = useState<ExpenseSummaryItem | null>(null);

  // Filters state
  const [filters, setFilters] = useState<SummaryFilterState>({
    search: "",
    dateFrom: "",
    dateTo: "",
    statuses: [],
    divisionId: "ALL",
    divisionIds: [],
    departmentId: "ALL",
    coaIds: [],
    encoderIds: [],
  });

  const fetchData = async () => {
    try {
      setLoading(true);

      // Fetch summary items
      const summaryRes = await fetch("/api/fm/treasury/expenses-v2/expense-summary-v2");
      const summaryJson = await summaryRes.json();
      setExpenses(summaryJson.data || []);

      try {
        await fetchCashPage(0, "", "All");
        void fetchCashEncoderOptions();
      } catch {
        setCashIssuances([]);
      }

      // Fetch suppliers
      const supRes = await fetch("/api/fm/treasury/expenses-v2/expense-creation-v2/suppliers");
      const supJson = await supRes.json();
      setSuppliers(supJson.data || []);

      // Fetch COA (Enforced to Expense Only: COST OF SALES, COST OF SERVICE, GENERAL AND ADMINISTRATIVE EXPENSES, FINANCE COST)
      const coaRes = await fetch("/api/fm/treasury/expenses-v2/expense-creation-v2/chart_of_accounts?filter=expense_only");
      const coaJson = await coaRes.json();
      setCoas(coaJson.data || []);

      // Fetch Divisions
      const divRes = await fetch("/api/fm/treasury/expenses-v2/expense-creation-v2/division");
      const divJson = await divRes.json();
      setDivisions(divJson.data || []);

      // Fetch Departments
      const deptRes = await fetch("/api/fm/treasury/expenses-v2/expense-creation-v2/department");
      const deptJson = await deptRes.json();
      setDepartments(deptJson.data || []);

      // Fetch Approvers
      const appRes = await fetch("/api/fm/treasury/expenses-v2/expense-approval-v2/approvers");
      const appJson = await appRes.json();
      setApprovers(appJson.data || []);
    } catch (e) {
      console.error("Error fetching Expense Summary V2 data:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    // fetchData is intentionally invoked once when the summary module mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFilterChange = <K extends keyof SummaryFilterState>(
    key: K,
    value: SummaryFilterState[K]
  ) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const handleResetFilters = () => {
    setFilters({
      search: "",
      dateFrom: "",
      dateTo: "",
      statuses: [],
      divisionId: "ALL",
      divisionIds: [],
      departmentId: "ALL",
      coaIds: [],
      encoderIds: [],
    });
  };

  // Distinct Encoders extracted from all raw expenses for the Page 1 Encoders multi-select filter
  const allEncoders = useMemo(() => {
    const map = new Map<number, { user_id: number; user_fname: string; user_lname: string; user_email?: string; division_id?: number | null }>();
    expenses.forEach((item) => {
      const userObj =
        typeof item.created_by === "object" && item.created_by !== null
          ? item.created_by
          : null;
      const userId = userObj ? userObj.user_id : (item.created_by as number) || 0;
      if (!map.has(userId)) {
        map.set(userId, {
          user_id: userId,
          user_fname: userObj ? userObj.user_fname : "Unknown",
          user_lname: userObj ? userObj.user_lname : `Encoder #${userId}`,
          user_email: userObj ? userObj.user_email : undefined,
          division_id: item.division_id,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.user_fname.localeCompare(b.user_fname));
  }, [expenses]);

  // 1. Filtered expense list according to top filter controls
  const filteredExpenses = useMemo(() => {
    return expenses.filter((item) => {
      const userObj =
        typeof item.created_by === "object" && item.created_by !== null
          ? item.created_by
          : null;
      const userId = userObj ? userObj.user_id : (item.created_by as number) || 0;

      // Screen 1: Encoders Multi-Select Filter
      if (!selectedEncoderId && filters.encoderIds && filters.encoderIds.length > 0) {
        if (!filters.encoderIds.includes(userId)) return false;
      }

      // Screen 1: Divisions Multi-Select Filter
      if (!selectedEncoderId && filters.divisionIds && filters.divisionIds.length > 0) {
        if (!item.division_id || !filters.divisionIds.includes(Number(item.division_id))) return false;
      }

      // Screen 2: Search Query (Doc Code, Payee, COA title, Remarks)
      if (selectedEncoderId && filters.search.trim()) {
        const q = filters.search.toLowerCase();
        const docMatch = (item.doc_no || "").toLowerCase().includes(q);
        const remarksMatch = (item.remarks || "").toLowerCase().includes(q);
        const payeeObj = suppliers.find((s) => s.id === item.payee);
        const payeeMatch = (payeeObj?.supplier_name || "").toLowerCase().includes(q);
        const coaObj = coas.find((c) => c.coa_id === item.coa_id);
        const coaMatch =
          (coaObj?.account_title || "").toLowerCase().includes(q) ||
          (coaObj?.gl_code || "").toLowerCase().includes(q);
        if (!docMatch && !remarksMatch && !payeeMatch && !coaMatch) return false;
      }

      // Statuses Filter (Multi-select)
      if (filters.statuses && filters.statuses.length > 0) {
        const hasMatch = filters.statuses.some((statusKey) => {
          if (statusKey === "With Concern") {
            return item.status === "With Concern" || !!item.has_concern;
          }
          return item.status === statusKey;
        });
        if (!hasMatch) return false;
      }

      // COA Filter (Multi-select)
      if (filters.coaIds && filters.coaIds.length > 0) {
        if (!filters.coaIds.includes(item.coa_id)) return false;
      }

      // Date Range Filter
      if (filters.dateFrom) {
        if (!item.expense_date || item.expense_date < filters.dateFrom) return false;
      }
      if (filters.dateTo) {
        if (!item.expense_date || item.expense_date > filters.dateTo) return false;
      }

      return true;
    });
  }, [expenses, filters, suppliers, coas, selectedEncoderId]);

  const unfinishedWeekGroups = useMemo<UnfinishedWeekSummary[]>(() => {
    const groups = new Map<string, UnfinishedWeekSummary>();
    const getWeek = (dateValue?: string) => {
      if (!dateValue) return { key: "unknown", label: "Unknown week" };
      const date = new Date(`${dateValue.slice(0, 10)}T00:00:00Z`);
      if (Number.isNaN(date.getTime())) return { key: "unknown", label: "Unknown week" };
      const day = date.getUTCDay() || 7;
      date.setUTCDate(date.getUTCDate() + 4 - day);
      const year = date.getUTCFullYear();
      const yearStart = new Date(Date.UTC(year, 0, 1));
      const week = Math.ceil((((date.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
      return { key: `${year}-W${week}`, label: `Week ${week} (${year})` };
    };

    filteredExpenses.filter((item) => item.status === "Pending Approval" || item.status === "With Concern").forEach((item) => {
      const user = typeof item.created_by === "object" && item.created_by !== null ? item.created_by : null;
      const encoderId = user ? user.user_id : Number(item.created_by || 0);
      const week = getWeek(item.expense_date);
      const key = `${encoderId}-${week.key}`;
      const current = groups.get(key) || {
        key,
        weekLabel: week.label,
        encoderId,
        encoderName: user ? `${user.user_fname} ${user.user_lname}` : `Encoder #${encoderId}`,
        divisionId: item.division_id,
        itemCount: 0,
        pendingCount: 0,
        concernCount: 0,
        totalAmount: 0,
        items: [],
      };
      current.itemCount += 1;
      current.pendingCount += item.status === "Pending Approval" ? 1 : 0;
      current.concernCount += item.status === "With Concern" ? 1 : 0;
      current.totalAmount += Number(item.amount || 0);
      current.items.push(item);
      groups.set(key, current);
    });
    return [...groups.values()].sort((a, b) => {
      const aMatch = a.weekLabel.match(/Week (\d+) \((\d+)\)/);
      const bMatch = b.weekLabel.match(/Week (\d+) \((\d+)\)/);
      return (Number(bMatch?.[2] || 0) - Number(aMatch?.[2] || 0))
        || (Number(bMatch?.[1] || 0) - Number(aMatch?.[1] || 0))
        || a.encoderName.localeCompare(b.encoderName);
    });
  }, [filteredExpenses]);

  const cashIssuanceGroups = useMemo<CashIssuanceSalesmanGroup[]>(() => {
    const groups = new Map<number, CashIssuanceSalesmanGroup>();
    cashIssuances.forEach((item) => {
      const encoderId = Number(item.encoderId || 0);
      const encoderName = item.encoderName || (encoderId ? `Salesman #${encoderId}` : "Unassigned salesman");
      const current = groups.get(encoderId) || { encoderId, encoderName, items: [] };
      const linkedExpense = expenses.find((expense) => Number(expense.disbursement_id) === Number(item.id));
      current.items.push(linkedExpense ? { ...item, linkedExpense: { id: linkedExpense.id, docNo: linkedExpense.doc_no, status: linkedExpense.status, approvalTimeline: linkedExpense.approval_timeline } } : item);
      groups.set(encoderId, current);
    });
    return [...groups.values()].sort((a, b) => a.encoderName.localeCompare(b.encoderName));
  }, [cashIssuances, expenses]);

  // Selected encoder raw items (unfiltered by screen 2 filters, but scoped to encoder)
  const selectedEncoderExpenses = useMemo(() => {
    if (!selectedEncoderId) return [];
    return expenses.filter((item) => {
      const userObj =
        typeof item.created_by === "object" && item.created_by !== null
          ? item.created_by
          : null;
      const userId = userObj ? userObj.user_id : (item.created_by as number) || 0;
      return userId === selectedEncoderId;
    });
  }, [expenses, selectedEncoderId]);

  // Selected encoder user info (resolved even when filtered count is 0)
  const selectedEncoderUser = useMemo(() => {
    if (!selectedEncoderId) return null;
    const item = expenses.find((i) => {
      const userObj =
        typeof i.created_by === "object" && i.created_by !== null
          ? i.created_by
          : null;
      const userId = userObj ? userObj.user_id : (i.created_by as number) || 0;
      return userId === selectedEncoderId;
    });
    if (!item) return null;
    const userObj =
      typeof item.created_by === "object" && item.created_by !== null
        ? item.created_by
        : null;
    return {
      user_id: selectedEncoderId,
      user_fname: userObj ? userObj.user_fname : "Encoder",
      user_lname: userObj ? userObj.user_lname : `#${selectedEncoderId}`,
      user_email: userObj ? userObj.user_email : undefined,
    };
  }, [expenses, selectedEncoderId]);

  // Selected encoder filtered items (passed to Screen 2 table)
  const selectedEncoderFilteredItems = useMemo(() => {
    if (!selectedEncoderId) return [];
    return filteredExpenses.filter((item) => {
      const userObj =
        typeof item.created_by === "object" && item.created_by !== null
          ? item.created_by
          : null;
      const userId = userObj ? userObj.user_id : (item.created_by as number) || 0;
      return userId === selectedEncoderId;
    });
  }, [filteredExpenses, selectedEncoderId]);

  // Expenses to pass into KPI Cards: Global expenses on Screen 1, Scoped encoder expenses on Screen 2
  const kpiExpenses = useMemo(() => {
    return selectedEncoderId ? selectedEncoderExpenses : expenses;
  }, [selectedEncoderId, selectedEncoderExpenses, expenses]);

  return (
    <div className="space-y-4">
      {/* Title & Refresh Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/60 pb-3.5">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            Expense Summary V2
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {selectedEncoderUser
              ? `Reviewing submitted expense records and timeline for ${selectedEncoderUser.user_fname} ${selectedEncoderUser.user_lname}.`
              : "Comprehensive overview, encoder breakdowns, and audit log history for division expense records."}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={fetchData}
            disabled={loading}
            className="p-2 text-muted-foreground hover:text-foreground rounded-lg border border-border/60 bg-card/60 transition-colors"
            title="Refresh Data"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* KPI Metrics Cards (Global on Screen 1, Encoder-Scoped on Screen 2) */}
      <SummaryMetricsCards
        expenses={kpiExpenses}
        activeFilterStatuses={filters.statuses}
        onSelectFilter={(statusKey) => {
          if (statusKey === "ALL") {
            handleFilterChange("statuses", []);
          } else {
            const current = filters.statuses || [];
            if (current.includes(statusKey)) {
              handleFilterChange("statuses", current.filter((s) => s !== statusKey));
            } else {
              handleFilterChange("statuses", [...current, statusKey]);
            }
          }
        }}
      />

      {/* Filter Controls Bar (Adaptive controls for Screen 1 vs Screen 2) */}
       {selectedEncoderId && <SummaryFiltersBar
        filters={filters}
        divisions={divisions}
        departments={departments}
        coas={coas}
        encoders={allEncoders}
        isEncoderSelected={!!selectedEncoderId}
        onFilterChange={handleFilterChange}
            onResetFilters={handleResetFilters}
       />}

      {/* VIEW SWITCHING: SCREEN 1 (ENCODER CARDS GRID) vs SCREEN 2 (MASTER-DETAIL GROUP VIEW FOR SELECTED ENCODER) */}
      {!selectedEncoderId ? (
         <SummaryEncoderCardsGrid
            unfinishedWeeks={unfinishedWeekGroups}
            cashIssuanceGroups={cashIssuanceGroups}
            approvers={approvers}
            cashPage={cashPage}
            cashTotalPages={cashTotalPages}
            cashSearch={cashSearch}
            cashStatus={cashStatus}
            onCashSearchChange={(value) => { const normalized = value.trim().toLowerCase(); const linkedExpense = expenses.find((expense) => expense.doc_no?.toLowerCase().includes(normalized) && expense.disbursement_id); const encoder = cashEncoderOptions.find((option) => option.encoderName.toLowerCase().includes(normalized)); setCashSearch(value); if (encoder) setCashEncoder(String(encoder.encoderId)); void fetchCashPage(0, linkedExpense || encoder ? "" : value, cashStatus, linkedExpense?.disbursement_id, encoder?.encoderId); }}
            onCashStatusChange={(value) => { setCashStatus(value); void fetchCashPage(0, cashSearch, value.startsWith("Tier ") ? "All" : value); }}
            onCashPageChange={(page) => { void fetchCashPage(page, cashSearch, cashStatus); }}
            unfinishedSearch={unfinishedSearch}
            unfinishedStatus={unfinishedStatus}
            unfinishedSort={unfinishedSort}
            onUnfinishedSearchChange={setUnfinishedSearch}
            onUnfinishedStatusChange={setUnfinishedStatus}
            onUnfinishedSortChange={setUnfinishedSort}
            cashSort={cashSort}
            cashEncoder={cashEncoder}
            cashEncoderOptions={cashEncoderOptions}
            onCashSortChange={setCashSort}
            onCashEncoderChange={(value) => { setCashEncoder(value); void fetchCashPage(0, "", cashStatus, null, value === "All" ? null : Number(value)); }}
            onSelectEncoder={(userId, weekLabel) => {
              setSelectedEncoderId(userId);
              setSelectedWeekLabel(weekLabel || null);
            }}
            onViewDetails={(item) => {
              const userId = typeof item.created_by === "object" && item.created_by ? item.created_by.user_id : Number(item.created_by || 0);
              const week = unfinishedWeekGroups.find((group) => group.items.some((candidate) => candidate.id === item.id));
              setSelectedEncoderId(userId);
              setSelectedWeekLabel(week?.weekLabel || null);
              setSelectedExpenseId(item.id);
            }}
            onViewCashDetails={(cashItem) => {
              const linkedExpense = expenses.find((expense) => Number(expense.disbursement_id) === Number(cashItem.id));
              if (!linkedExpense) return;
              const userId = typeof linkedExpense.created_by === "object" && linkedExpense.created_by ? linkedExpense.created_by.user_id : Number(linkedExpense.created_by || 0);
              const date = linkedExpense.expense_date ? new Date(`${linkedExpense.expense_date.slice(0, 10)}T00:00:00Z`) : null;
              let weekLabel: string | null = null;
              if (date && !Number.isNaN(date.getTime())) {
                const day = date.getUTCDay() || 7;
                date.setUTCDate(date.getUTCDate() + 4 - day);
                const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
                const week = Math.ceil((((date.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
                weekLabel = `Week ${week} (${date.getUTCFullYear()})`;
              }
              setSelectedEncoderId(userId);
              setSelectedWeekLabel(weekLabel);
              setSelectedExpenseId(linkedExpense.id);
            }}
        />
      ) : (
         <ExpenseSummaryTable
           key={`${selectedEncoderId}-${selectedWeekLabel || "latest"}`}
           expenses={selectedEncoderFilteredItems}
          suppliers={suppliers}
          coas={coas}
          divisions={divisions}
          departments={departments}
           initialGroupKey={selectedWeekLabel || undefined}
           initialExpenseId={selectedExpenseId || undefined}
           cashDisbursements={cashIssuances}
          selectedEncoderName={
            selectedEncoderUser
              ? `${selectedEncoderUser.user_fname} ${selectedEncoderUser.user_lname}`
              : undefined
          }
           onBackToEncoders={() => {
             setSelectedEncoderId(null);
             setSelectedWeekLabel(null);
             setSelectedExpenseId(null);
           }}
          onViewDetails={(item) => setActiveItem(item)}
        />
      )}

      {/* Details & Audit Trail Modal */}
      <ExpenseDetailsModal
        isOpen={!!activeItem}
        onClose={() => setActiveItem(null)}
        item={activeItem}
        suppliers={suppliers}
        coas={coas}
        divisions={divisions}
        departments={departments}
      />
    </div>
  );
};
