"use client";

import React, { createContext, useContext, useState, useMemo, useEffect, ReactNode, useCallback } from "react";
import {
  CFSFilterState,
  CFSData,
  CFSEntityCode,
  CFSViewBy,
  CFSCompareOption,
  CFSStatementLine,
  CFSSummaryResponse,
  CFSFinancingLiabilitiesResponse,
} from "../types";
import {
  getLiveCashFlowSummary,
  getLiveFinancingLiabilities,
} from "../services/cash-flow-direct.service";
import { transformSummaryToDirectCFSData, createEmptyCFSData } from "../utils/cfs-direct-transformer";
import {
  buildAnnualPeriod,
  buildMonthlyPeriod,
  buildQuarterlyPeriod,
  buildCustomPeriod,
  computeCFSComparison,
} from "../utils/cfs-periods";

interface CashFlowStudioContextType {
  filters: CFSFilterState;
  data: CFSData;
  isLoading: boolean;
  selectedLineForAudit: CFSStatementLine | null;
  liveSummaryData: CFSSummaryResponse | null;
  setViewBy: (viewBy: CFSViewBy) => void;
  setPeriodDate: (date: string, label: string) => void;
  setCompare: (compare: boolean) => void;
  setCompareOption: (option: CFSCompareOption) => void;
  setEntity: (entity: CFSEntityCode) => void;
  setShowChangeColumns: (show: boolean) => void;
  openAuditTrail: (line: CFSStatementLine) => void;
  closeAuditTrail: () => void;
  refreshData: () => void;
  applyFilters: (newFilters: Partial<CFSFilterState>) => void;
}

const CashFlowStudioContext = createContext<CashFlowStudioContextType | undefined>(undefined);

export function CashFlowStudioProvider({ children }: { children: ReactNode }) {
  const initialPeriod = buildAnnualPeriod(2026, "previous_year");
  const [filters, setFilters] = useState<CFSFilterState>({
    ...initialPeriod,
    compare: false,
    compareOption: "previous_year",
    entity: "GRP",
    showChangeColumns: true,
    simulateUnmapped: false,
    dataSourceMode: "live",
  });

  const [isLoading, setIsLoading] = useState(true);
  const [selectedLineForAudit, setSelectedLineForAudit] = useState<CFSStatementLine | null>(null);
  const [liveSummaryData, setLiveSummaryData] = useState<CFSSummaryResponse | null>(null);
  const [liveComparisonData, setLiveComparisonData] = useState<CFSSummaryResponse | null>(null);
  const [liveFinancingLiabilities, setLiveFinancingLiabilities] =
    useState<CFSFinancingLiabilitiesResponse | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>("—");

  const currentEntity = useMemo(() => {
    if (liveSummaryData?.companyCode) {
      return {
        code: liveSummaryData.companyCode as CFSEntityCode,
        name: liveSummaryData.companyName || liveSummaryData.companyCode,
        isConsolidated: liveSummaryData.companyCode === "GRP",
      };
    }
    return {
      code: filters.entity,
      name: filters.entity === "GRP" ? "Group (Combined before eliminations)" : filters.entity,
      isConsolidated: filters.entity === "GRP",
    };
  }, [filters.entity, liveSummaryData]);

  // Fetch live summary & financing liabilities data from backend
  const fetchLiveData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [summary, liabilities] = await Promise.all([
        getLiveCashFlowSummary({
          startDate: filters.startDate,
          endDate: filters.endDate,
          groupBy: filters.viewBy === "Monthly" ? "month" : "month",
          companyCode: filters.entity,
        }),
        getLiveFinancingLiabilities({
          startDate: filters.startDate,
          endDate: filters.endDate,
          companyCode: filters.entity,
        }).catch(() => null),
      ]);

      setLiveSummaryData(summary);
      setLiveFinancingLiabilities(liabilities);
      setLastUpdated(new Date().toLocaleTimeString("en-PH"));

      if (filters.compare && filters.compareStartDate && filters.compareEndDate) {
        try {
          const compSummary = await getLiveCashFlowSummary({
            startDate: filters.compareStartDate,
            endDate: filters.compareEndDate,
            groupBy: "month",
            companyCode: filters.entity,
          });
          setLiveComparisonData(compSummary);
        } catch {
          setLiveComparisonData(null);
        }
      } else {
        setLiveComparisonData(null);
      }
    } catch {
      // Strictly set to null so the empty zero-state is displayed without mock fallback
      setLiveSummaryData(null);
      setLiveComparisonData(null);
      setLiveFinancingLiabilities(null);
    } finally {
      setIsLoading(false);
    }
  }, [filters.startDate, filters.endDate, filters.viewBy, filters.compare, filters.compareStartDate, filters.compareEndDate, filters.entity]);

  useEffect(() => {
    fetchLiveData();
  }, [fetchLiveData]);

  // Compute Active Data (Strictly live data, or clean zero-state if empty/error)
  const data: CFSData = useMemo(() => {
    if (liveSummaryData && liveSummaryData.success) {
      const live = transformSummaryToDirectCFSData(
        liveSummaryData,
        liveComparisonData,
        currentEntity,
        liveFinancingLiabilities,
      );
      return { ...live, lastUpdated };
    }
    return { ...createEmptyCFSData(currentEntity, filters.endDate), lastUpdated };
  }, [liveSummaryData, liveComparisonData, liveFinancingLiabilities, currentEntity, filters.endDate, lastUpdated]);

  const setViewBy = (viewBy: CFSViewBy) => {
    setFilters((prev) => {
      const refYear = Number(prev.startDate.slice(0, 4)) || 2026;
      const refMonth = Number(prev.startDate.slice(5, 7)) || 1;
      let computed;
      if (viewBy === "Monthly") {
        computed = buildMonthlyPeriod(refYear, refMonth, prev.compareOption);
      } else if (viewBy === "Quarterly") {
        const q = Math.floor((refMonth - 1) / 3) + 1;
        computed = buildQuarterlyPeriod(refYear, q, prev.compareOption);
      } else if (viewBy === "Custom") {
        computed = buildCustomPeriod(prev.startDate, prev.endDate, prev.compareOption);
      } else {
        computed = buildAnnualPeriod(refYear, prev.compareOption);
      }
      return { ...prev, ...computed };
    });
  };

  const setPeriodDate = (periodDate: string, periodLabel: string) => {
    setFilters((prev) => ({ ...prev, periodDate, periodLabel }));
  };

  const setCompare = (compare: boolean) => {
    setFilters((prev) => ({ ...prev, compare }));
  };

  const setCompareOption = (compareOption: CFSCompareOption) => {
    setFilters((prev) => {
      const comp = computeCFSComparison(prev.viewBy, prev.startDate, prev.endDate, compareOption);
      return { ...prev, compareOption, ...comp };
    });
  };

  const setEntity = (entity: CFSEntityCode) => {
    setFilters((prev) => ({ ...prev, entity }));
  };

  const setShowChangeColumns = (showChangeColumns: boolean) => {
    setFilters((prev) => ({ ...prev, showChangeColumns }));
  };

  const openAuditTrail = (line: CFSStatementLine) => {
    setSelectedLineForAudit(line);
  };

  const closeAuditTrail = () => {
    setSelectedLineForAudit(null);
  };

  const refreshData = () => {
    fetchLiveData();
  };

  const applyFilters = (newFilters: Partial<CFSFilterState>) => {
    setFilters((prev) => ({ ...prev, ...newFilters }));
  };

  return (
    <CashFlowStudioContext.Provider
      value={{
        filters,
        data,
        isLoading,
        selectedLineForAudit,
        liveSummaryData,
        setViewBy,
        setPeriodDate,
        setCompare,
        setCompareOption,
        setEntity,
        setShowChangeColumns,
        openAuditTrail,
        closeAuditTrail,
        refreshData,
        applyFilters,
      }}
    >
      {children}
    </CashFlowStudioContext.Provider>
  );
}

export function useCashFlowStudio() {
  const context = useContext(CashFlowStudioContext);
  if (!context) {
    throw new Error("useCashFlowStudio must be used within a CashFlowStudioProvider");
  }
  return context;
}
