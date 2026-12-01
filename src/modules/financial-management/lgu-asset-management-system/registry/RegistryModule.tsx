"use client";

import * as React from "react";
import { Activity, Building2, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, FileSpreadsheet, Layers, Plus, RefreshCw, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AssetHistory, BulkAssetInput, LguAsset, LguAssetInput } from "../types";
import { HistoryDialog } from "../custody/components/HistoryDialog";
import { RECORD_STATUS_LABELS } from "../types";
import { AssetDetailsDialog } from "./components/AssetDetailsDialog";
import { AssetFormDialog } from "./components/AssetFormDialog";
import { BulkAssetDialog } from "./components/BulkAssetDialog";
import { RegistryTable } from "./components/RegistryTable";
import { SearchableSelect } from "./components/SearchableSelect";
import { useAssetRegistry } from "./hooks/useAssetRegistry";

const STATUS_OPTIONS = [
  ...(Object.keys(RECORD_STATUS_LABELS) as (keyof typeof RECORD_STATUS_LABELS)[]).map((k) => ({
    label: RECORD_STATUS_LABELS[k],
    value: k,
  })),
  { label: "Any status", value: "all" },
];

export default function RegistryModule() {
  const { query, patchQuery, data, loading, error, busy, refresh, create, createBulk, update } = useAssetRegistry();
  const hasActiveFilters =
    Boolean(query.q) || Boolean(query.classId) || Boolean(query.officeId) || (query.recordStatus ?? "active") !== "active";
  const [history, setHistory] = React.useState<AssetHistory | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [bulkOpen, setBulkOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<LguAsset | null>(null);
  const [selected, setSelected] = React.useState<Set<number>>(new Set());
  const [viewing, setViewing] = React.useState<LguAsset | null>(null);

  // a filter or page change starts a new selection, so a hidden row is never acted on
  React.useEffect(() => {
    setSelected(new Set());
  }, [query.q, query.classId, query.officeId, query.recordStatus, query.page, query.pageSize]);

  function toggleRow(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) => {
      const everySelected = data.assets.length > 0 && data.assets.every((a) => prev.has(a.id));
      if (everySelected) return new Set();
      return new Set(data.assets.map((a) => a.id));
    });
  }

  // a disposed asset leaves custody, so its papers have to stay reachable from here
  async function openHistory(asset: LguAsset) {
    const res = await fetch("/api/fm/lgu-asset-management-system/custody/history?assetId=" + asset.id);
    const json = (await res.json().catch(() => null)) as AssetHistory | { message?: string } | null;
    if (res.ok && json && "asset" in json) setHistory(json);
  }

  const classOptions = React.useMemo(
    () => data.lookups.classes.map((c) => ({ label: c.name, value: String(c.id) })),
    [data.lookups.classes]
  );
  const officeOptions = React.useMemo(
    () => data.lookups.offices.map((o) => ({ label: o.name, value: String(o.id) })),
    [data.lookups.offices]
  );

  const totalPages = Math.max(1, Math.ceil(data.total / (query.pageSize ?? 10)));

  function openCreate() {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(asset: LguAsset) {
    setEditing(asset);
    setDialogOpen(true);
  }

  async function handleSubmit(input: LguAssetInput) {
    if (editing) {
      await update(editing.id, input);
    } else {
      await create(input);
    }
  }

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Property Register</h1>
          <p className="text-sm text-muted-foreground">
            LGU property, plant and equipment. Classification follows the 15,000 peso and one year rule.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="secondary" title="Assets on the register right now">
            {data.statusCounts?.active ?? data.total} active
          </Badge>
          {(data.statusCounts?.disposed ?? 0) > 0 ? (
            <Button
              size="sm"
              variant="outline"
              title="Assets that left the books through a PCV. They stay in reports with a frozen value."
              onClick={() => patchQuery({ recordStatus: "disposed", page: 1 })}
            >
              {data.statusCounts?.disposed} disposed
            </Button>
          ) : null}
          <Badge variant="outline" title="Every asset ever recorded, including disposed">
            {data.statusCounts?.all ?? data.total} total
          </Badge>
          <Button variant="outline" size="icon" onClick={() => void refresh()} aria-label="Refresh">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              const params = new URLSearchParams();
              if (query.q) params.set("q", query.q);
              if (query.classId) params.set("classId", String(query.classId));
              if (query.officeId) params.set("officeId", String(query.officeId));
              params.set("recordStatus", query.recordStatus ?? "active");
              window.location.href = "/api/fm/lgu-asset-management-system/registry/export?" + params;
            }}
            title="Download the rows currently filtered"
          >
            <FileSpreadsheet className="mr-2 h-4 w-4" />
            Excel
          </Button>
          <Button variant="outline" onClick={() => setBulkOpen(true)}>
            <Layers className="mr-2 h-4 w-4" />
            Bulk register
          </Button>
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Add New Asset
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query.q ?? ""}
            onChange={(e) => patchQuery({ q: e.target.value, page: 1 })}
            placeholder="Search property number, description, officer..."
            className="h-10 rounded-lg border-border/70 bg-muted/30 pl-9"
          />
        </div>
        <div className="relative w-56">
          <Layers className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <SearchableSelect
            options={classOptions}
            value={query.classId ? String(query.classId) : ""}
            onChange={(v) => patchQuery({ classId: v ? Number(v) : null, page: 1 })}
            placeholder="All classes"
            allowClear
            className="h-10 w-full justify-start rounded-lg border-border/70 bg-muted/30 pl-9 font-normal"
          />
        </div>
        <div className="relative w-56">
          <Building2 className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <SearchableSelect
            options={officeOptions}
            value={query.officeId ? String(query.officeId) : ""}
            onChange={(v) => patchQuery({ officeId: v ? Number(v) : null, page: 1 })}
            placeholder="All offices"
            allowClear
            className="h-10 w-full justify-start rounded-lg border-border/70 bg-muted/30 pl-9 font-normal"
          />
        </div>
        <div className="relative w-44">
          <Activity className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <SearchableSelect
            options={STATUS_OPTIONS}
            value={query.recordStatus ?? "active"}
            onChange={(v) => patchQuery({ recordStatus: v as typeof query.recordStatus, page: 1 })}
            placeholder="Status"
            className="h-10 w-full justify-start rounded-lg border-border/70 bg-muted/30 pl-9 font-normal"
          />
        </div>
        {hasActiveFilters ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => patchQuery({ q: "", classId: null, officeId: null, recordStatus: "active", page: 1 })}
          >
            <X className="mr-1 h-3.5 w-3.5" />
            Clear filters
          </Button>
        ) : null}
      </div>

      {error ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-border/70 bg-card/40">
        <RegistryTable
          assets={data.assets}
          lookups={data.lookups}
          loading={loading}
          sort={query.sort ?? "property_no"}
          dir={query.dir ?? "asc"}
          onSort={(key) => {
            const sameKey = (query.sort ?? "property_no") === key;
            patchQuery({ sort: key, dir: sameKey && (query.dir ?? "asc") === "asc" ? "desc" : "asc", page: 1 });
          }}
          onEdit={openEdit}
          onHistory={(asset) => void openHistory(asset)}
          onView={(asset) => setViewing(asset)}
          onRetire={undefined}
          selected={selected}
          onToggleRow={toggleRow}
          onToggleAll={toggleAll}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {selected.size} of {data.total} row(s) selected.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Rows per page</span>
            <select
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={String(query.pageSize ?? 10)}
              onChange={(e) => patchQuery({ pageSize: Number(e.target.value), page: 1 })}
              aria-label="Rows per page"
            >
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <p className="text-sm">
            Page {data.page} of {totalPages}
          </p>
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="icon"
              disabled={(query.page ?? 1) <= 1}
              onClick={() => patchQuery({ page: 1 })}
              aria-label="First page"
            >
              <ChevronsLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              disabled={(query.page ?? 1) <= 1}
              onClick={() => patchQuery({ page: Math.max(1, (query.page ?? 1) - 1) })}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              disabled={(query.page ?? 1) >= totalPages}
              onClick={() => patchQuery({ page: (query.page ?? 1) + 1 })}
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              disabled={(query.page ?? 1) >= totalPages}
              onClick={() => patchQuery({ page: totalPages })}
              aria-label="Last page"
            >
              <ChevronsRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      <BulkAssetDialog
        open={bulkOpen}
        lookups={data.lookups}
        busy={busy}
        onClose={() => setBulkOpen(false)}
        onSubmit={async (input: BulkAssetInput) => {
          await createBulk(input);
        }}
      />

      <AssetDetailsDialog
        open={viewing !== null}
        onOpenChange={(next) => {
          if (!next) setViewing(null);
        }}
        asset={viewing}
        lookups={data.lookups}
      />

      <AssetFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        lookups={data.lookups}
        initial={editing}
        busy={busy}
        onSubmit={handleSubmit}
      />

      <HistoryDialog
        history={history}
        offices={data.lookups.offices}
        onClose={() => setHistory(null)}
        onUploaded={() => {
          if (history) void openHistory(history.asset);
        }}
      />
    </div>
  );
}
