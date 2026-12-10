"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, CheckCheck, Clock3, RefreshCw, ScrollText, Timer, TriangleAlert, Undo2 } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn, formatCurrency, formatNumber } from "@/lib/utils";

import { usePageSize } from "../check-clearing-management/components/TablePager";
import { BankList } from "./components/BankList";
import { ChartCard } from "./components/ChartCard";
import { CheckDetailDialog } from "./components/CheckDetailDialog";
import { ChecksTable } from "./components/ChecksTable";
import { ClearingScatter } from "./components/ClearingScatter";
import { FilterBand } from "./components/FilterBand";
import { KpiCards, type Kpi } from "./components/KpiCards";
import { MovementChart } from "./components/MovementChart";
import { StatusDonut, StatusLegend } from "./components/StatusDonut";
import { STALE_DAYS } from "./constants";
import { defaultPeriod, monthBounds } from "./period";
import { fetchChecks, fetchSummary } from "./providers/dashboardApi";
import type { CheckRow, ChecksPage, DashboardSummary } from "./types";

type Filters = {
  from: string;
  to: string;
  /** `bank_accounts.bank_id` as a string for the combobox; "" means every account. */
  bankId: string;
  status: string;
  /** One check number picked from the scatter; "" means the whole selection. */
  check: string;
};

/**
 * Read-only movement dashboard for the check register: KPIs, three charts and the checks
 * behind them. There is one filter state: the charts and the table are read with the same
 * period, bank and status, so clicking a slice, a month or an account moves both.
 */
export function CheckDashboard() {
  const defaults = useMemo(() => defaultPeriod(), []);
  const [filters, setFilters] = useState<Filters>(() => ({ ...defaults, bankId: "", status: "", check: "" }));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize("check-dashboard:page-size", 10);
  const [reloadKey, setReloadKey] = useState(0);
  const [detail, setDetail] = useState<CheckRow | null>(null);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [pageData, setPageData] = useState<ChecksPage | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [rowsLoading, setRowsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { from, to, bankId, status, check } = filters;

  useEffect(() => {
    let live = true;
    const query = { from, to, bankId: bankId ? Number(bankId) : undefined, status: status || undefined };
    fetchSummary(query)
      .then((data) => {
        if (!live) return;
        setSummary(data);
        setError(null);
        setSummaryLoading(false);
      })
      .catch((cause: unknown) => {
        if (!live) return;
        setError(cause instanceof Error ? cause.message : "The dashboard could not be loaded.");
        setSummaryLoading(false);
      });
    return () => {
      live = false;
    };
  }, [from, to, bankId, status, reloadKey]);

  useEffect(() => {
    let live = true;
    fetchChecks({ from, to, bankId: bankId ? Number(bankId) : undefined, status: status || undefined, q: check || undefined, page, pageSize })
      .then((data) => {
        if (!live) return;
        setPageData(data);
        setError(null);
        setRowsLoading(false);
      })
      .catch((cause: unknown) => {
        if (!live) return;
        setError(cause instanceof Error ? cause.message : "The checks could not be loaded.");
        setRowsLoading(false);
      });
    return () => {
      live = false;
    };
  }, [from, to, bankId, status, check, page, pageSize, reloadKey]);

  const apply = useCallback((patch: Partial<Filters>) => {
    if ("from" in patch || "to" in patch || "bankId" in patch || "status" in patch) setSummaryLoading(true);
    setRowsLoading(true);
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  }, []);

  const isFiltered =
    from !== defaults.from || to !== defaults.to || bankId !== "" || status !== "" || check !== "";

  const clearAll = useCallback(() => {
    setSummaryLoading(true);
    setRowsLoading(true);
    setFilters({ ...defaults, bankId: "", status: "", check: "" });
    setPage(1);
  }, [defaults]);

  const totals = summary?.totals;
  const kpis: Kpi[] = useMemo(() => {
    const clearedShare = totals && totals.checks > 0 ? Math.round((totals.cleared / totals.checks) * 100) : 0;
    return [
      {
        key: "issued",
        label: "Checks issued",
        icon: ScrollText,
        tone: "info",
        value: totals ? formatNumber(totals.issued) : "",
        subtext: totals ? `${formatCurrency(totals.issuedValue)} in value` : "",
      },
      {
        key: "cleared",
        label: "Cleared",
        icon: CheckCheck,
        tone: "success",
        value: totals ? formatNumber(totals.cleared) : "",
        subtext: totals ? `${clearedShare}% of checks` : "",
      },
      {
        key: "returned",
        label: "Returned",
        icon: Undo2,
        tone: "warning",
        value: totals ? formatNumber(totals.returned) : "",
        subtext: totals ? `${formatCurrency(totals.returnedValue)} came back` : "",
      },
      {
        key: "outstanding",
        label: "Outstanding value",
        icon: Clock3,
        tone: "neutral",
        value: totals ? formatCurrency(totals.outstandingValue) : "",
        subtext: totals ? `${formatNumber(totals.outstandingCount)} checks have not settled` : "",
      },
      {
        key: "days",
        label: "Avg clearing",
        icon: Timer,
        tone: "info",
        value: totals && totals.averageClearingDays !== null ? `${totals.averageClearingDays} d` : "\u2014",
        subtext: "From release or deposit to clearing",
      },
      {
        key: "stale",
        label: "Stale",
        icon: TriangleAlert,
        tone: "danger",
        value: totals ? formatNumber(totals.staleCount) : "",
        subtext: totals ? `Open over ${STALE_DAYS} d - ${formatCurrency(totals.staleValue)}` : "",
      },
    ];
  }, [totals]);

  const monthly = summary?.monthly ?? [];
  const hasMovement = monthly.some((point) => point.issuedValue > 0 || point.clearedValue > 0);

  return (
    <div className="mx-auto max-w-[1600px] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <div className="rounded-2xl bg-primary/10 p-3 text-primary">
              <BarChart3 className="size-5" />
            </div>
            <h1 className="text-xl font-semibold sm:text-2xl">Check Dashboard</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            How checks move through the register and the deposit slips: issued, deposited, cleared, returned.
          </p>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>The dashboard could not be read</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0 break-words">{error}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSummaryLoading(true);
                setRowsLoading(true);
                setReloadKey((key) => key + 1);
              }}
            >
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <KpiCards items={kpis} isLoading={summaryLoading && !summary} />

      {totals?.truncated ? (
        <p className="text-xs text-muted-foreground">
          The register is longer than one read, so these figures cover the first {formatNumber(5000)} checks.
        </p>
      ) : null}

      <div className="grid gap-3 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Issued and cleared by month"
          description="Value issued against value cleared. The gap is money still moving. Click a month to set the period."
          isLoading={summaryLoading && !summary}
          empty={hasMovement ? null : "No check was issued or cleared in this period."}
        >
          <MovementChart
            monthly={monthly}
            onPick={(month) => {
              const { first, last } = monthBounds(month);
              apply({ from: first, to: last });
            }}
          />
        </ChartCard>

        <ChartCard
          title="Status mix"
          description="Where every check in the selection stands today. Deposit state wins for received checks."
          isLoading={summaryLoading && !summary}
          empty={summary && summary.byStatus.length === 0 ? "No checks are dated in this period." : null}
          legend={
            summary && summary.byStatus.length > 0 ? (
              <StatusLegend
                slices={summary.byStatus}
                total={summary.totals.checks}
                selected={status || undefined}
                onSelect={(next) => apply({ status: status === next ? "" : next })}
              />
            ) : null
          }
        >
          <StatusDonut
            slices={summary?.byStatus ?? []}
            selected={status || undefined}
            onSelect={(next) => apply({ status: status === next ? "" : next })}
          />
        </ChartCard>

        <ChartCard
          className="xl:col-span-2"
          title="Clearing time against amount"
          description="One dot per cleared check: days to clear on the bottom, amount up the side. Top right is slow and large."
          isLoading={summaryLoading && !summary}
          empty={summary && summary.scatter.length === 0 ? "Nothing cleared in this period, so there are no clearing times to plot." : null}
        >
          <ClearingScatter
            points={summary?.scatter ?? []}
            average={summary?.totals.averageClearingDays ?? null}
            onPick={(checkNo) => apply({ check: checkNo })}
          />
        </ChartCard>

        <ChartCard
          title="By bank"
          description="Checks per account with mean days to clear. Click an account to filter both the charts and the table."
          isLoading={summaryLoading && !summary}
          empty={summary && summary.byBank.length === 0 ? "No account has a check in this period." : null}
        >
          <div className="h-full overflow-y-auto">
            <BankList
              banks={summary?.byBank ?? []}
              selected={bankId ? Number(bankId) : undefined}
              onSelect={(bankAccountId) => apply({ bankId: bankId === String(bankAccountId) ? "" : String(bankAccountId) })}
            />
          </div>
        </ChartCard>
      </div>

      <ChecksTable
        rows={pageData?.rows ?? []}
        total={pageData?.total ?? 0}
        page={page}
        pageSize={pageSize}
        isLoading={rowsLoading}
        truncated={pageData?.truncated}
        filters={
          <FilterBand
            from={from}
            to={to}
            bankId={bankId}
            status={status}
            check={check}
            banks={summary?.options.banks ?? []}
            statuses={summary?.options.statuses ?? []}
            onFromChange={(value) => value && apply({ from: value })}
            onToChange={(value) => value && apply({ to: value })}
            onBankChange={(value) => apply({ bankId: value })}
            onStatusChange={(value) => apply({ status: value })}
            onClearCheck={() => apply({ check: "" })}
            onClear={clearAll}
            isFiltered={isFiltered}
          />
        }
        hasFilters={isFiltered}
        headerActions={
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1"
            onClick={() => {
              setSummaryLoading(true);
              setRowsLoading(true);
              setReloadKey((key) => key + 1);
            }}
            disabled={summaryLoading || rowsLoading}
            aria-busy={summaryLoading || rowsLoading}
          >
            <RefreshCw
              className={cn("h-4 w-4", (summaryLoading || rowsLoading) && "animate-spin")}
              aria-hidden="true"
            />
            Reload
          </Button>
        }
        onOpen={(row) => setDetail(row)}
        onClearFilters={clearAll}
        onPageChange={(next) => {
          setRowsLoading(true);
          setPage(next);
        }}
        onPageSizeChange={(size) => {
          setRowsLoading(true);
          setPageSize(size);
          setPage(1);
        }}
      />

      <CheckDetailDialog row={detail} onClose={() => setDetail(null)} />
    </div>
  );
}
