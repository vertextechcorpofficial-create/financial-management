"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { RECONCILIATION_PAGE_SIZE } from "../constants";
import {
  fetchContext,
  fetchReconciliations,
  fetchRollForward,
  saveRollForward,
  type ReconciliationContext,
  type ReconciliationPage,
} from "../providers/reconciliationApi";
import type { ReconciliationRow, RollForward } from "../types";

type State = {
  rows: ReconciliationRow[];
  total: number;
  page: number;
  pageSize: number;
};

const EMPTY: State = { rows: [], total: 0, page: 1, pageSize: RECONCILIATION_PAGE_SIZE };

/** Roll-forward preview, the saved list and the sign-off, in one hook.
 *
 *  `requestSeq` guards the list: a slow page-2 response must not repaint over page 3. */
export function useReconciliation() {
  const [state, setState] = useState<State>(EMPTY);
  const [context, setContext] = useState<ReconciliationContext | null>(null);
  const [period, setPeriod] = useState<{ periodStart: string; periodEnd: string }>({
    periodStart: "",
    periodEnd: "",
  });
  const [rollForward, setRollForward] = useState<RollForward | null>(null);
  const [resultFilter, setResultFilter] = useState("ALL");
  const [isLoading, setIsLoading] = useState(true);
  const [isBuilding, setIsBuilding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const load = useCallback(
    async (page: number, pageSize: number, result: string) => {
      const seq = ++requestSeq.current;
      setIsLoading(true);
      setError(null);
      try {
        const data: ReconciliationPage = await fetchReconciliations({ result, page, pageSize });
        if (seq !== requestSeq.current) return;
        setState({ rows: data.rows, total: data.total, page: data.page, pageSize: data.pageSize });
      } catch (caught) {
        if (seq !== requestSeq.current) return;
        setError(caught instanceof Error ? caught.message : "Failed to load reconciliations.");
      } finally {
        if (seq === requestSeq.current) setIsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void (async () => {
      try {
        const loaded = await fetchContext();
        setContext(loaded);
        setPeriod(loaded.defaultPeriod);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Failed to load loan list.");
      }
      await load(1, RECONCILIATION_PAGE_SIZE, "ALL");
    })();
  }, [load]);

  const build = useCallback(async () => {
    setIsBuilding(true);
    setError(null);
    setNotice(null);
    try {
      const next = await fetchRollForward(period);
      setRollForward(next);
    } catch (caught) {
      setRollForward(null);
      setError(caught instanceof Error ? caught.message : "Failed to build roll-forward.");
    } finally {
      setIsBuilding(false);
    }
  }, [period]);

  const save = useCallback(
    async (remarks: string, closeBooks = false) => {
      setIsSaving(true);
      setError(null);
      setNotice(null);
      try {
        const saved = await saveRollForward({ ...period, remarks, closeBooks });
        setNotice(
          closeBooks
            ? `Saved roll-forward and closed books through ${saved.periodEnd}.`
            : `Roll-forward saved for ${saved.periodStart} to ${saved.periodEnd}.`,
        );
        const refreshed = await fetchContext().catch(() => null);
        if (refreshed) {
          setContext(refreshed);
          setPeriod(refreshed.defaultPeriod);
        }
        await load(state.page, state.pageSize, resultFilter);
        return saved;
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Failed to save roll-forward.");
        return null;
      } finally {
        setIsSaving(false);
      }
    },
    [period, load, state.page, state.pageSize, resultFilter],
  );

  return {
    ...state,
    context,
    period,
    setPeriod,
    rollForward,
    resultFilter,
    isLoading,
    isBuilding,
    isSaving,
    error,
    notice,
    build,
    save,
    reload: () => load(state.page, state.pageSize, resultFilter),
    setPage: (page: number) => {
      setState((prev) => ({ ...prev, page }));
      void load(page, state.pageSize, resultFilter);
    },
    setPageSize: (pageSize: number) => {
      setState((prev) => ({ ...prev, page: 1, pageSize }));
      void load(1, pageSize, resultFilter);
    },
    setResultFilter: (result: string) => {
      setResultFilter(result);
      setState((prev) => ({ ...prev, page: 1 }));
      void load(1, state.pageSize, result);
    },
    clearNotice: () => setNotice(null),
  };
}
