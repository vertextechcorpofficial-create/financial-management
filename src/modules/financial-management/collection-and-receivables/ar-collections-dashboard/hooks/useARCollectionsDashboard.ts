"use client";

import * as React from "react";
import { toast } from "sonner";
import type { ARCollectionsDashboardData } from "../types";
import { fetchARCollectionsDashboard } from "../providers/fetchProvider";

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: string }).name;
  return name === "AbortError";
}

export function useARCollectionsDashboard() {
  const [data, setData] = React.useState<ARCollectionsDashboardData | null>(null);
  const [loading, setLoading] = React.useState<boolean>(true);
  const [refreshing, setRefreshing] = React.useState<boolean>(false);
  const [error, setError] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const loadDashboard = React.useCallback(async (forceRefresh = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const result = await fetchARCollectionsDashboard(
        forceRefresh,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setData(result);
    } catch (err: unknown) {
      if (controller.signal.aborted || isAbortError(err)) return;
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to load AR & collections dashboard.";
      setError(msg);
      toast.error(msg);
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  React.useEffect(() => {
    void loadDashboard(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [loadDashboard]);

  return {
    data,
    loading,
    refreshing,
    error,
    refresh: () => loadDashboard(true),
  };
}
