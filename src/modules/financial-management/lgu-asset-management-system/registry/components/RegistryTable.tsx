"use client";

import * as React from "react";
import Image from "next/image";
import { ArrowDown, ArrowUp, ChevronsUpDown, Eye, History, MoreHorizontal, Package, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { AssetSortKey, LguAsset, RegistryLookups } from "../../types";
import { RECORD_STATUS_LABELS, projectedValueAt } from "../../types";

interface RegistryTableProps {
  assets: LguAsset[];
  lookups: RegistryLookups;
  loading: boolean;
  sort: string;
  dir: string;
  onSort: (key: AssetSortKey) => void;
  onEdit: (asset: LguAsset) => void;
  onHistory?: (asset: LguAsset) => void;
  /** Read only record view, docx Screenshot 3 View Details. */
  onView?: (asset: LguAsset) => void;
  /** Only rendered when a real handler exists, so the menu never offers a dead item. */
  onRetire?: (asset: LguAsset) => void;
  /** Docx module 12: row selection with a count. Absent means no checkboxes. */
  selected?: Set<number>;
  onToggleRow?: (id: number) => void;
  onToggleAll?: () => void;
}

function SortHead({
  label,
  sortKey,
  sort,
  dir,
  onSort,
  className,
}: {
  label: string;
  sortKey: AssetSortKey;
  sort: string;
  dir: string;
  onSort: (key: AssetSortKey) => void;
  className?: string;
}) {
  const active = sort === sortKey;
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 hover:text-foreground"
        title={active ? "Sorted " + (dir === "desc" ? "descending" : "ascending") + ", click to reverse" : "Click to sort by " + label}
      >
        {label}
        {active ? (
          dir === "desc" ? <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUp className="h-3.5 w-3.5" />
        ) : (
          <ChevronsUpDown className="h-3.5 w-3.5 opacity-40" />
        )}
      </button>
    </TableHead>
  );
}

/** Docx Screenshot 1 shows condition as a filled pill, not an outline badge. */
function conditionTone(name: string): string {
  if (/serviceable|good/i.test(name)) return "border-blue-500 bg-blue-500 text-white";
  if (/repair/i.test(name)) return "border-amber-500 bg-amber-500 text-slate-900";
  if (/unservice|damage|condemn/i.test(name)) return "border-rose-500 bg-rose-500 text-white";
  return "border-slate-500 bg-slate-600 text-white";
}

function peso(value: number | null): string {
  if (value === null) return "-";
  return "PHP " + value.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function Thumb({ fileId, alt }: { fileId: string | null; alt: string }) {
  if (!fileId) {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded border bg-muted text-muted-foreground">
        <Package className="h-4 w-4" />
      </span>
    );
  }
  return (
    <Image
      src={"/api/fm/lgu-asset-management-system/registry/image/" + fileId}
      alt={alt}
      width={36}
      height={36}
      unoptimized
      className="h-9 w-9 shrink-0 rounded border object-cover"
    />
  );
}

export function RegistryTable({ assets, lookups, loading, sort, dir, onSort, onEdit, onHistory, onView, onRetire, selected, onToggleRow, onToggleAll }: RegistryTableProps) {
  const allSelected = assets.length > 0 && assets.every((a) => selected?.has(a.id) === true);
  const className = React.useMemo(() => {
    const map = new Map<number, string>();
    for (const c of lookups.classes) map.set(c.id, c.name);
    return map;
  }, [lookups.classes]);

  const offices = React.useMemo(() => {
    const map = new Map<number, string>();
    for (const o of lookups.offices) map.set(o.id, o.name);
    return map;
  }, [lookups.offices]);

  const conditions = React.useMemo(() => {
    const map = new Map<number, string>();
    for (const c of lookups.conditions) map.set(c.id, c.name);
    return map;
  }, [lookups.conditions]);

  const today = React.useMemo(() => new Date().toISOString().slice(0, 10), []);

  if (loading) {
    return <div className="p-8 text-sm text-muted-foreground">Loading property register...</div>;
  }

  if (assets.length === 0) {
    return (
      <div className="p-10 text-center">
        <p className="text-sm font-medium">No assets on record yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Add the first asset to start the property register.
        </p>
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          {onToggleAll ? (
            <TableHead className="w-10">
              <input
                type="checkbox"
                className="h-4 w-4 align-middle"
                checked={allSelected}
                onChange={onToggleAll}
                aria-label="Select every row on this page"
              />
            </TableHead>
          ) : null}
          <SortHead label="Asset" sortKey="description" sort={sort} dir={dir} onSort={onSort} />
          <TableHead>Property No.</TableHead>
          <SortHead label="Classification" sortKey="class" sort={sort} dir={dir} onSort={onSort} />
          <TableHead>Office</TableHead>
          <TableHead>Assigned To</TableHead>
          <TableHead>Condition</TableHead>
          <TableHead className="text-right">Qty</TableHead>
          <SortHead label="Cost" sortKey="cost" sort={sort} dir={dir} onSort={onSort} className="text-right" />
          <TableHead className="text-right">Projected Value</TableHead>
          <SortHead label="Acquired" sortKey="acquisition_date" sort={sort} dir={dir} onSort={onSort} />
          <TableHead>Tags</TableHead>
          <TableHead className="w-[90px] text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {assets.map((asset) => {
          const projected = projectedValueAt(asset, today);
          return (
            <TableRow key={asset.id}>
              {onToggleRow ? (
                <TableCell className="w-10">
                  <input
                    type="checkbox"
                    className="h-4 w-4 align-middle"
                    checked={selected?.has(asset.id) === true}
                    onChange={() => onToggleRow(asset.id)}
                    aria-label={"Select " + asset.property_no}
                  />
                </TableCell>
              ) : null}
              <TableCell>
                <div className="flex items-center gap-3">
                  <Thumb fileId={asset.item_image ?? null} alt={asset.description} />
                  <div className="min-w-0">
                    <div className="truncate font-medium" title={asset.description}>
                      {asset.description}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="secondary" className="text-[10px]">
                        {RECORD_STATUS_LABELS[asset.record_status]}
                      </Badge>
                      {asset.is_semi_expendable ? (
                        <Badge variant="outline" className="text-[10px]">SE</Badge>
                      ) : null}
                    </div>
                  </div>
                </div>
              </TableCell>
              <TableCell className="font-mono text-xs">{asset.property_no}</TableCell>
              <TableCell className="text-sm">
                {asset.class_id ? className.get(asset.class_id) ?? "-" : "-"}
              </TableCell>
              <TableCell className="text-sm">
                {asset.office_id ? offices.get(asset.office_id) ?? "-" : "-"}
              </TableCell>
              <TableCell className="text-sm">
                {asset.accountable_officer_name ? (
                  asset.accountable_officer_name
                ) : (
                  <span className="text-muted-foreground">Unassigned</span>
                )}
              </TableCell>
              <TableCell>
                {asset.condition_id ? (
                  <span
                    className={
                      "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium " +
                      conditionTone(conditions.get(asset.condition_id) ?? "")
                    }
                  >
                    {conditions.get(asset.condition_id) ?? "-"}
                  </span>
                ) : (
                  "-"
                )}
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">1</TableCell>
              <TableCell className="text-right text-sm tabular-nums">{peso(asset.cost)}</TableCell>
              <TableCell className="text-right text-sm tabular-nums text-blue-400">{peso(projected)}</TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {asset.acquisition_date ? asset.acquisition_date.slice(0, 10) : "-"}
              </TableCell>
              <TableCell className="text-xs">
                <div className="font-mono">{asset.barcode ?? "-"}</div>
                <div className="text-muted-foreground">
                  {asset.rfid_code ? "RFID " + asset.rfid_code : "no RFID"}
                  {asset.security_tag && asset.security_tag !== "Deactivated" ? " | " + asset.security_tag : ""}
                </div>
              </TableCell>
              <TableCell className="text-right">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon" variant="ghost" aria-label="Actions" title="Actions for this asset">
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuItem onSelect={() => onEdit(asset)}>
                      <Pencil className="mr-2 h-4 w-4" />
                      Edit Details
                    </DropdownMenuItem>
                    {onView ? (
                      <DropdownMenuItem onSelect={() => onView(asset)}>
                        <Eye className="mr-2 h-4 w-4" />
                        View Details
                      </DropdownMenuItem>
                    ) : null}
                    {onHistory ? (
                      <DropdownMenuItem onSelect={() => onHistory(asset)}>
                        <History className="mr-2 h-4 w-4" />
                        Assignment History
                      </DropdownMenuItem>
                    ) : null}
                    {onRetire ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onSelect={() => onRetire(asset)}
                        >
                          Retire from the register
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
