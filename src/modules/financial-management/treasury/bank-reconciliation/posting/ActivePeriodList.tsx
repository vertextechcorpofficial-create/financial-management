"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ActivePostingPeriodPage } from "./active-period-types";
import { ActivePeriodClosedError } from "./active-period-error";

const endpoint = "/api/fm/treasury/bank-reconciliation/posting/active-periods";

export function ActivePeriodList({ disabled, onSelect }: {
  disabled: boolean;
  onSelect: (id: number) => Promise<void>;
}) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ page: number; revision: number; data?: ActivePostingPeriodPage; error?: string }>();
  const [selecting, setSelecting] = useState<number | null>(null);
  const [selectionError, setSelectionError] = useState("");
  const choosing = useRef(false);
  const current = result?.page === page && result.revision === revision ? result : undefined;
  const items = current?.data?.items;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`${endpoint}?page=${page}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.message || "Unable to load active reconciliations.");
        if (!controller.signal.aborted) setResult({ page, revision, data: body });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ page, revision, error: error instanceof Error ? error.message : "Unable to load active reconciliations." });
      }
    }
    void load();
    return () => controller.abort();
  }, [page, revision]);

  function refresh() { setRevision(value => value + 1); }

  async function choose(id: number) {
    if (disabled || choosing.current) return;
    choosing.current = true;
    setSelecting(id);
    setSelectionError("");
    try {
      await onSelect(id);
    } catch (error) {
      setSelectionError(error instanceof Error ? error.message : "Unable to open this reconciliation.");
      if (error instanceof ActivePeriodClosedError) refresh();
    } finally {
      choosing.current = false;
      setSelecting(null);
    }
  }

  return <div className="min-w-0 space-y-3" aria-busy={!current || selecting !== null}>
    {selectionError && <p role="alert" className="text-sm text-destructive">{selectionError}</p>}
    {!current && <p role="status" className="text-sm text-muted-foreground">Loading active reconciliations…</p>}
    {current?.error && <div className="flex flex-wrap items-center gap-3">
      <p role="alert" className="text-sm text-destructive">{current.error}</p>
      <Button type="button" variant="outline" size="sm" onClick={refresh}>Retry</Button>
    </div>}
    {items?.length === 0 && <p className="text-sm text-muted-foreground">
      {page === 1 ? "No active reconciliations. Start a period in Reconcile, or use Saved periods to view history." : "No active reconciliations on this page."}
    </p>}
    {items && items.length > 0 && <ul aria-label="Active reconciliations" className="space-y-2">
      {items.map(item => <li key={item.id}>
        <button type="button" disabled={disabled || selecting !== null} onClick={() => void choose(item.id)}
          className="grid w-full min-w-0 gap-2 rounded-lg border p-3 text-left text-sm [overflow-wrap:anywhere] hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-70 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <span>
            <span className="block font-semibold">{item.entity || "Entity unavailable"}</span>
            <span className="block">{item.bankName || "Bank unavailable"}{item.branch ? ` · ${item.branch}` : ""}</span>
            <span className="block tabular-nums">{item.accountNumber || "Account number unavailable"}</span>
          </span>
          <span><span className="block text-xs text-muted-foreground">Cutoff date</span>{item.periodEnd || "Unavailable"}</span>
          <span className="tabular-nums"><span className="block text-xs text-muted-foreground">Pending adjustments</span>{item.pendingAdjustments ?? "Unavailable"}</span>
        </button>
      </li>)}
    </ul>}
    {selecting !== null && <p role="status" className="text-sm text-muted-foreground">Opening reconciliation…</p>}
    {(page > 1 || current?.data?.hasNext || items?.some(item => item.pendingAdjustments === null)) && <div className="flex flex-wrap items-center gap-2">
      {items?.some(item => item.pendingAdjustments === null) && <Button type="button" variant="outline" size="sm" disabled={selecting !== null} onClick={refresh}>Retry pending counts</Button>}
      {(page > 1 || current?.data?.hasNext) && <>
        <Button type="button" variant="outline" size="sm" disabled={page === 1 || selecting !== null || !current} onClick={() => setPage(value => value - 1)}>Previous periods</Button>
        <span className="text-sm">Page {page}</span>
        <Button type="button" variant="outline" size="sm" disabled={!current?.data?.hasNext || selecting !== null} onClick={() => setPage(value => value + 1)}>Next periods</Button>
      </>}
    </div>}
  </div>;
}
