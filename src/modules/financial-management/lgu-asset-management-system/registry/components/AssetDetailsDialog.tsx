"use client";

import * as React from "react";
import Image from "next/image";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { LguAsset, RegistryLookups } from "../../types";
import { MODE_LABELS, RECORD_STATUS_LABELS, bookValueAt, projectedValueAt } from "../../types";

interface AssetDetailsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asset: LguAsset | null;
  lookups: RegistryLookups;
}

function peso(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  return "PHP " + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b py-1.5 last:border-0">
      <dt className="shrink-0 text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right text-sm" title={typeof value === "string" ? value : undefined}>
        {value || <span className="text-muted-foreground">-</span>}
      </dd>
    </div>
  );
}

/** Docx Screenshot 3, View Details: the full record, read only, no editing affordance. */
export function AssetDetailsDialog({ open, onOpenChange, asset, lookups }: AssetDetailsDialogProps) {
  if (!asset) return null;

  const today = new Date().toISOString().slice(0, 10);
  const className = asset.class_id ? lookups.classes.find((c) => c.id === asset.class_id)?.name ?? null : null;
  const itemType = asset.item_type_id
    ? lookups.itemTypes.find((t) => t.id === asset.item_type_id)?.name ?? null
    : null;
  const office = asset.office_id ? lookups.offices.find((o) => o.id === asset.office_id)?.name ?? null : null;
  const condition = asset.condition_id
    ? lookups.conditions.find((c) => c.id === asset.condition_id)?.name ?? null
    : null;

  const projected = projectedValueAt(asset, today);
  const book = bookValueAt(
    {
      cost: asset.cost,
      residual_value: asset.residual_value,
      life_months: asset.life_months,
      available_for_use_date: asset.available_for_use_date,
      acquisition_date: asset.acquisition_date,
    },
    today
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 px-6 pt-6 pb-2">
          <DialogTitle className="font-mono text-base">{asset.property_no}</DialogTitle>
          <DialogDescription>{asset.description}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4">
          <div className="mb-4 flex items-start gap-4">
            {asset.item_image ? (
              <Image
                src={"/api/fm/lgu-asset-management-system/registry/image/" + asset.item_image}
                alt={asset.description}
                width={96}
                height={96}
                unoptimized
                className="h-24 w-24 rounded border object-cover"
              />
            ) : (
              <span className="flex h-24 w-24 items-center justify-center rounded border bg-muted text-[10px] text-muted-foreground">
                No photo
              </span>
            )}
            <dl className="min-w-0 flex-1">
              <Row label="Item type" value={itemType} />
              <Row label="Classification" value={className} />
              <Row label="Office" value={office} />
              <Row label="Assigned To" value={asset.accountable_officer_name ?? "Unassigned"} />
              <Row label="Condition" value={condition} />
            </dl>
          </div>

          <div className="grid gap-x-6 sm:grid-cols-2">
            <dl>
              <Row label="Status" value={RECORD_STATUS_LABELS[asset.record_status]} />
              <Row label="Cost" value={peso(asset.cost)} />
              <Row label="Projected value" value={peso(projected)} />
              <Row label="Book value (GAM)" value={peso(book)} />
              <Row label="Residual" value={peso(asset.residual_value)} />
              <Row label="Date acquired" value={asset.acquisition_date ? asset.acquisition_date.slice(0, 10) : null} />
              <Row label="Life span" value={asset.life_months ? asset.life_months + " months" : null} />
              <Row label="Mode" value={MODE_LABELS[asset.mode_of_acquisition]} />
            </dl>
            <dl>
              <Row label="Barcode" value={asset.barcode} />
              <Row label="RFID code" value={asset.rfid_code} />
              <Row label="Security tag" value={asset.security_tag} />
              <Row label="Serial number" value={asset.serial_no} />
              <Row label="Brand" value={asset.brand} />
              <Row label="Model" value={asset.model} />
              <Row label="Warranty until" value={asset.warranty_until ? String(asset.warranty_until).slice(0, 10) : null} />
              <Row label="Location" value={asset.location} />
            </dl>
          </div>

          <div className="mt-4 grid gap-x-6 sm:grid-cols-2">
            <dl>
              <Row label="PAR number" value={asset.par_no} />
              <Row label="ICS number" value={asset.ics_no} />
              <Row label="IAR number" value={asset.iar_no} />
            </dl>
            <dl>
              <Row label="Supplier" value={asset.supplier} />
              <Row label="PO number" value={asset.po_no} />
              <Row label="Invoice or OR" value={asset.invoice_no} />
            </dl>
          </div>

          {asset.remarks ? (
            <div className="mt-4">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Remarks</p>
              <p className="mt-1 text-sm">{asset.remarks}</p>
            </div>
          ) : null}
        </div>

        <DialogFooter className="shrink-0 border-t bg-background px-6 py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
