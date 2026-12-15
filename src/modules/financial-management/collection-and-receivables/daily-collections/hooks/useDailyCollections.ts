"use client";

import * as React from "react";
import { toast } from "sonner";
import type { DailyCollectionsData } from "../types";
import { fetchDailyCollections } from "../providers/fetchProvider";

const DEFAULT_DATE = "2026-11-21";

export function useDailyCollections() {
  const [selectedDate, setSelectedDate] = React.useState<string>(DEFAULT_DATE);
  const [data, setData] = React.useState<DailyCollectionsData | null>(null);
  const [loading, setLoading] = React.useState<boolean>(true);
  const [error, setError] = React.useState<string | null>(null);

  const loadCollections = React.useCallback(async (dateStr: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchDailyCollections(dateStr);
      setData(result);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to load daily collections.";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadCollections(selectedDate);
  }, [loadCollections, selectedDate]);

  return {
    selectedDate,
    setSelectedDate,
    data,
    loading,
    error,
    refresh: () => loadCollections(selectedDate),
  };
}
