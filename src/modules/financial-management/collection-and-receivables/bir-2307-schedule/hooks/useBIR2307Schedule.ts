"use client";

import * as React from "react";
import { toast } from "sonner";
import type { BIR2307CustomerOption, BIR2307ScheduleData } from "../types";
import {
  fetchBIR2307Csv,
  fetchBIR2307Schedule,
  fetchScheduleCustomers,
  verifyBIR2307Certificate,
} from "../providers/fetchProvider";

const DEFAULT_QUARTERS = ["2026-Q4", "2026-Q3", "2026-Q2", "2026-Q1"];

export function useBIR2307Schedule() {
  const [customers, setCustomers] = React.useState<BIR2307CustomerOption[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = React.useState<string>("all");
  const [selectedQuarter, setSelectedQuarter] = React.useState<string>("all");
  const [data, setData] = React.useState<BIR2307ScheduleData | null>(null);
  const [knownQuarters, setKnownQuarters] = React.useState<string[]>(DEFAULT_QUARTERS);
  const [loading, setLoading] = React.useState<boolean>(true);
  const [error, setError] = React.useState<string | null>(null);
  const [verifyingCollectionNo, setVerifyingCollectionNo] = React.useState<string | null>(
    null,
  );
  const [exportingCsv, setExportingCsv] = React.useState<boolean>(false);

  const loadSchedule = React.useCallback(
    async (quarterFilter: string, customerFilter: string) => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchBIR2307Schedule({
          quarter: quarterFilter === "all" ? "" : quarterFilter,
          customerId: customerFilter === "all" ? "" : customerFilter,
        });
        setData(result);
        if (result.availableQuarters.length > 0) {
          setKnownQuarters((prev) => {
            const merged = new Set([...prev, ...result.availableQuarters]);
            return Array.from(merged).sort().reverse();
          });
        }
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : "Failed to load BIR 2307 schedule.";
        setError(msg);
        toast.error(msg);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  React.useEffect(() => {
    let active = true;
    fetchScheduleCustomers()
      .then((list) => {
        if (active) setCustomers(list);
      })
      .catch((err: unknown) => {
        console.error("[useBIR2307Schedule] customers error:", err);
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    void loadSchedule(selectedQuarter, selectedCustomerId);
  }, [loadSchedule, selectedQuarter, selectedCustomerId]);

  const handleVerify = React.useCallback(
    async (collectionNo: string) => {
      setVerifyingCollectionNo(collectionNo);
      try {
        await verifyBIR2307Certificate(collectionNo);
        toast.success(`BIR 2307 for ${collectionNo} marked as Verified.`);
        await loadSchedule(selectedQuarter, selectedCustomerId);
        return true;
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : "Failed to verify certificate.";
        toast.error(msg);
        return false;
      } finally {
        setVerifyingCollectionNo(null);
      }
    },
    [loadSchedule, selectedQuarter, selectedCustomerId],
  );

  const handleCopyCsv = React.useCallback(async () => {
    setExportingCsv(true);
    try {
      const csv = await fetchBIR2307Csv({
        quarter: selectedQuarter === "all" ? "" : selectedQuarter,
        customerId: selectedCustomerId === "all" ? "" : selectedCustomerId,
      });
      await navigator.clipboard.writeText(csv);
      toast.success("BIR 2307 schedule CSV copied to clipboard.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to copy CSV.";
      toast.error(msg);
    } finally {
      setExportingCsv(false);
    }
  }, [selectedQuarter, selectedCustomerId]);

  const handleDownloadCsv = React.useCallback(async () => {
    setExportingCsv(true);
    try {
      const csv = await fetchBIR2307Csv({
        quarter: selectedQuarter === "all" ? "" : selectedQuarter,
        customerId: selectedCustomerId === "all" ? "" : selectedCustomerId,
      });
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const suffix = [
        selectedQuarter !== "all" ? selectedQuarter : null,
        selectedCustomerId !== "all" ? selectedCustomerId : null,
      ]
        .filter(Boolean)
        .join("_");
      a.download = suffix
        ? `bir-2307-schedule-${suffix}.csv`
        : "bir-2307-schedule.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("BIR 2307 schedule CSV downloaded.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to download CSV.";
      toast.error(msg);
    } finally {
      setExportingCsv(false);
    }
  }, [selectedQuarter, selectedCustomerId]);

  return {
    customers,
    selectedCustomerId,
    setSelectedCustomerId,
    selectedQuarter,
    setSelectedQuarter,
    knownQuarters,
    data,
    loading,
    error,
    refresh: () => loadSchedule(selectedQuarter, selectedCustomerId),
    verifyingCollectionNo,
    handleVerify,
    exportingCsv,
    handleCopyCsv,
    handleDownloadCsv,
  };
}
