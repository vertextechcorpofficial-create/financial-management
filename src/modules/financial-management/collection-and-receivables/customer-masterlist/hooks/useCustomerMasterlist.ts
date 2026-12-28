"use client";

import * as React from "react";
import { useDebounce } from "use-debounce";
import type {
  BillingType,
  BirRegistrationType,
  CustomerFullProfile,
  CustomerListFilters,
  CustomerMasterlistKpis,
  CustomerMasterlistLookups,
  CustomerMasterlistRow,
  CustomerStatus,
} from "../types";
import {
  fetchCustomerMasterlist,
  fetchCustomerProfile,
} from "../providers/fetchProvider";

const DEFAULT_LOOKUPS: CustomerMasterlistLookups = {
  accountOwners: [],
  atcOptions: [],
  subscriptionPlans: [],
};

const DEFAULT_KPIS: CustomerMasterlistKpis = {
  totalCustomers: 0,
  activeCustomers: 0,
  inactiveCustomers: 0,
  withOverdueCount: 0,
  withholdingAgentCount: 0,
  totalOpenArCents: 0,
};

export function useCustomerMasterlist() {
  const [searchInput, setSearchInput] = React.useState("");
  const [debouncedSearch] = useDebounce(searchInput, 300);

  const [status, setStatus] = React.useState<"ALL" | CustomerStatus>("ALL");
  const [billingType, setBillingType] = React.useState<"ALL" | BillingType>("ALL");
  const [vatRegistration, setVatRegistration] = React.useState<
    "ALL" | BirRegistrationType
  >("ALL");
  const [withOverdue, setWithOverdue] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [pageSize] = React.useState(20);

  const [rows, setRows] = React.useState<CustomerMasterlistRow[]>([]);
  const [kpis, setKpis] = React.useState<CustomerMasterlistKpis>(DEFAULT_KPIS);
  const [businessDate, setBusinessDate] = React.useState<string>("");
  const [total, setTotal] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(1);
  const [lookups, setLookups] =
    React.useState<CustomerMasterlistLookups>(DEFAULT_LOOKUPS);
  const lookupsLoadedRef = React.useRef(false);

  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Profile Drawer State
  const [selectedCustomerId, setSelectedCustomerId] = React.useState<number | null>(
    null,
  );
  const [selectedProfile, setSelectedProfile] =
    React.useState<CustomerFullProfile | null>(null);
  const [profileLoading, setProfileLoading] = React.useState(false);
  const [profileError, setProfileError] = React.useState<string | null>(null);

  const hasActiveFilters = Boolean(
    searchInput.trim() ||
      status !== "ALL" ||
      billingType !== "ALL" ||
      vatRegistration !== "ALL" ||
      withOverdue,
  );

  const clearFilters = React.useCallback(() => {
    setSearchInput("");
    setStatus("ALL");
    setBillingType("ALL");
    setVatRegistration("ALL");
    setWithOverdue(false);
    setPage(1);
  }, []);

  const loadList = React.useCallback(
    async (isRefresh = false, signal?: AbortSignal) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      const filters: CustomerListFilters = {
        search: debouncedSearch,
        status,
        billingType,
        vatRegistration,
        withOverdue,
        page,
        pageSize,
      };

      try {
        const needLookups = !lookupsLoadedRef.current || isRefresh;
        const result = await fetchCustomerMasterlist(
          filters,
          needLookups,
          signal,
        );
        setRows(result.rows);
        setKpis(result.kpis);
        setBusinessDate(result.businessDate);
        setTotal(result.pagination.total);
        setTotalPages(result.pagination.totalPages);
        if (result.lookups) {
          setLookups(result.lookups);
          lookupsLoadedRef.current = true;
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load customer masterlist.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      debouncedSearch,
      status,
      billingType,
      vatRegistration,
      withOverdue,
      page,
      pageSize,
    ],
  );

  React.useEffect(() => {
    const controller = new AbortController();
    void loadList(false, controller.signal);
    return () => controller.abort();
  }, [loadList]);

  const loadProfile = React.useCallback(async (customerId: number) => {
    setSelectedCustomerId(customerId);
    setProfileLoading(true);
    setProfileError(null);

    try {
      const data = await fetchCustomerProfile(customerId);
      setSelectedProfile(data);
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : "Failed to load customer profile.",
      );
    } finally {
      setProfileLoading(false);
    }
  }, []);

  const closeProfile = React.useCallback(() => {
    setSelectedCustomerId(null);
    setSelectedProfile(null);
    setProfileError(null);
  }, []);

  const refreshAll = React.useCallback(async () => {
    await loadList(true);
    if (selectedCustomerId !== null) {
      await loadProfile(selectedCustomerId);
    }
  }, [loadList, loadProfile, selectedCustomerId]);

  return {
    rows,
    kpis,
    businessDate,
    lookups,
    loading,
    refreshing,
    error,
    page,
    pageSize,
    total,
    totalPages,
    setPage,

    // Filters
    searchInput,
    setSearchInput: (v: string) => {
      setSearchInput(v);
      setPage(1);
    },
    status,
    setStatus: (v: "ALL" | CustomerStatus) => {
      setStatus(v);
      setPage(1);
    },
    billingType,
    setBillingType: (v: "ALL" | BillingType) => {
      setBillingType(v);
      setPage(1);
    },
    vatRegistration,
    setVatRegistration: (v: "ALL" | BirRegistrationType) => {
      setVatRegistration(v);
      setPage(1);
    },
    withOverdue,
    setWithOverdue: (v: boolean) => {
      setWithOverdue(v);
      setPage(1);
    },
    hasActiveFilters,
    clearFilters,

    // Profile Drawer
    selectedCustomerId,
    selectedProfile,
    profileLoading,
    profileError,
    openProfile: loadProfile,
    closeProfile,
    refreshAll,
  };
}
