"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchDashboard } from "../providers/fetchProvider";
import type { LguDashboardData } from "../types";

export function useLguDashboard() {
  const [data, setData] = useState<LguDashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setData(await fetchDashboard());
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load the dashboard");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { data, isLoading, error, refresh: load };
}
