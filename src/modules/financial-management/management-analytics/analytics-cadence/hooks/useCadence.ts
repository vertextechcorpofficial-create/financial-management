"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { fetchCadence } from "../providers/cadenceApi";
import type { CadencePayload } from "../types";

export function useCadence(initial?: string, company?: string) {
  const [data, setData] = useState<CadencePayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (next?: string): Promise<boolean> => {
    const mine = ++seq.current;
    setIsLoading(true);
    try {
      const payload = await fetchCadence(next, company);
      if (mine !== seq.current) return false;
      setData(payload);
      setError(null);
      return true;
    } catch (cause) {
      if (mine !== seq.current) return false;
      setError(cause instanceof Error ? cause.message : "Failed to load reporting cadence.");
      return false;
    } finally {
      if (mine === seq.current) setIsLoading(false);
    }
  }, [company]);

  useEffect(() => {
    void load(initial);
  }, [load, initial]);

  return { data, isLoading, error, period: data?.period ?? initial ?? "", reload: () => load(initial) };
}

