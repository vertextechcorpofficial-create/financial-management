"use client";

import React, { useEffect, useState, useMemo } from "react";
import { AlertTriangle, Layers, Link2, Loader2, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchableSelect } from "./SearchableSelect";

export type AcquisitionSourceValue =
  | "disbursement_linked"
  | "disbursement_pending"
  | "opening_balance"
  | "donation_grant"
  | "branch_transfer"
  | "exchange_trade_in"
  | "self_constructed";

export interface PickerVoucherLine {
  voucher_id: number;
  voucher_line_id: number;
  doc_no: string;
  line_no: number;
  description: string;
  coa_id: number;
  coa_title: string;
  ppe_class: string;
  voucher_date: string;
  total_amount: number;
  linked_amount: number;
  remaining_amount: number;
  linked_count: number;
  picker_label: string;
}

export interface BatchUnitRow {
  unitIndex: number;
  unitCost: number;
  rfidCode: string;
  serial: string;
}

export interface AcquisitionSectionState {
  acquisitionSource: AcquisitionSourceValue | "";
  voucherLineId: number | null;
  selectedVoucher: PickerVoucherLine | null;
  batchEnabled: boolean;
  unitCount: number;
  units: BatchUnitRow[];
  sharedCostVoucherLineId: number | null;
  sharedCostAmount: number;
  sharedCostBasis: "equal" | "by_cost";
  adminOverride: boolean;
}

export const ACQUISITION_SOURCE_OPTIONS: Array<{
  value: AcquisitionSourceValue;
  label: string;
  subLabel: string;
}> = [
  {
    value: "disbursement_linked",
    label: "Disbursement (linked)",
    subLabel: "GL recorded in Disbursement · link posted DV line",
  },
  {
    value: "disbursement_pending",
    label: "Disbursement (pending link)",
    subLabel: "GL suppressed · asset flagged Awaiting voucher",
  },
  {
    value: "opening_balance",
    label: "Opening balance",
    subLabel: "Asset Register GL · Cr Opening Balance Equity",
  },
  {
    value: "donation_grant",
    label: "Donation / government grant",
    subLabel: "Asset Register GL · Cr Donated Capital / IAS 20",
  },
  {
    value: "branch_transfer",
    label: "Transfer from another branch or company",
    subLabel: "Asset Register GL · Cr Inter-branch Transfer Clearing",
  },
  {
    value: "exchange_trade_in",
    label: "Exchange or trade-in (IAS 16.24)",
    subLabel: "Asset Register GL · Cr Asset Exchange Clearing",
  },
  {
    value: "self_constructed",
    label: "Self-constructed asset",
    subLabel: "Asset Register GL · Cr CIP / Self-Constructed Capitalization",
  },
];

function r2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function fmtPeso(val: number): string {
  return `₱${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function splitAmountAcrossUnits(total: number, count: number): number[] {
  const n = Math.max(1, Math.min(20, Math.floor(count)));
  const cleanTotal = r2(Math.max(0, total));
  const baseUnit = Math.floor((cleanTotal / n) * 100) / 100;
  const result: number[] = [];
  let sumSoFar = 0;
  for (let i = 0; i < n; i++) {
    if (i === n - 1) {
      // Apply rounding difference to the final unit
      result.push(r2(cleanTotal - sumSoFar));
    } else {
      result.push(baseUnit);
      sumSoFar = r2(sumSoFar + baseUnit);
    }
  }
  return result;
}

export function allocateSharedCost(
  sharedTotal: number,
  unitCosts: number[],
  basis: "equal" | "by_cost"
): number[] {
  const n = unitCosts.length;
  if (n === 0 || sharedTotal <= 0) return unitCosts.map(() => 0);
  if (basis === "equal") {
    return splitAmountAcrossUnits(sharedTotal, n);
  }
  const sumCost = unitCosts.reduce((s, c) => s + Math.max(0, c), 0);
  if (sumCost <= 0) return splitAmountAcrossUnits(sharedTotal, n);

  const allocated: number[] = [];
  let running = 0;
  for (let i = 0; i < n; i++) {
    if (i === n - 1) {
      allocated.push(r2(sharedTotal - running));
    } else {
      const share = Math.floor(((unitCosts[i] / sumCost) * sharedTotal) * 100) / 100;
      allocated.push(share);
      running = r2(running + share);
    }
  }
  return allocated;
}

interface AcquisitionSourceSectionProps {
  assetClass: string;
  currentCost: number;
  state: AcquisitionSectionState;
  onChange: (next: AcquisitionSectionState) => void;
  onAutoFillCost: (cost: number) => void;
}

export function AcquisitionSourceSection({
  assetClass,
  currentCost,
  state,
  onChange,
  onAutoFillCost,
}: AcquisitionSourceSectionProps) {
  const [voucherLines, setVoucherLines] = useState<PickerVoucherLine[]>([]);
  const [loadingVouchers, setLoadingVouchers] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (state.acquisitionSource !== "disbursement_linked") return;
    let active = true;
    const sp = new URLSearchParams();
    sp.set("mode", "picker");
    if (assetClass) sp.set("assetClass", assetClass);
    if (state.adminOverride) sp.set("includeAllClasses", "1");

    const load = async () => {
      setLoadingVouchers(true);
      try {
        const res = await fetch(
          `/api/fm/asset-management/disbursement-vouchers?${sp.toString()}`,
          { cache: "no-store" }
        );
        const json = (await res.json()) as {
          lines?: PickerVoucherLine[];
          actor?: { isAdmin?: boolean };
        };
        if (!active) return;
        setVoucherLines(Array.isArray(json.lines) ? json.lines : []);
        setIsAdmin(Boolean(json.actor?.isAdmin));
      } catch {
        if (active) setVoucherLines([]);
      } finally {
        if (active) setLoadingVouchers(false);
      }
    };

    void load();

    return () => {
      active = false;
    };
  }, [assetClass, state.acquisitionSource, state.adminOverride]);

  const voucherOptions = useMemo(
    () =>
      voucherLines.map((line) => ({
        value: String(line.voucher_line_id),
        label: line.picker_label,
      })),
    [voucherLines]
  );

  const sharedCostOptions = useMemo(
    () => [
      { value: "none", label: "None (no shared cost voucher)" },
      ...voucherLines
        .filter((l) => l.voucher_line_id !== state.voucherLineId)
        .map((l) => ({
          value: String(l.voucher_line_id),
          label: l.picker_label,
        })),
    ],
    [voucherLines, state.voucherLineId]
  );

  const batchTotalCost = useMemo(
    () => r2(state.units.reduce((s, u) => s + Number(u.unitCost || 0), 0)),
    [state.units]
  );

  const remainingAllowed = state.selectedVoucher?.remaining_amount ?? null;
  const isOverdraw =
    state.acquisitionSource === "disbursement_linked" &&
    remainingAllowed !== null &&
    (state.batchEnabled ? batchTotalCost : currentCost) > remainingAllowed + 0.005;

  const sharedAllocations = useMemo(() => {
    if (!state.batchEnabled || state.sharedCostAmount <= 0) return [];
    return allocateSharedCost(
      state.sharedCostAmount,
      state.units.map((u) => Number(u.unitCost || 0)),
      state.sharedCostBasis
    );
  }, [state.batchEnabled, state.sharedCostAmount, state.units, state.sharedCostBasis]);

  const handleSelectVoucher = (val: string) => {
    const found = voucherLines.find((l) => String(l.voucher_line_id) === val) || null;
    if (!found) {
      onChange({
        ...state,
        voucherLineId: null,
        selectedVoucher: null,
      });
      return;
    }

    if (state.batchEnabled) {
      const splitCosts = splitAmountAcrossUnits(found.remaining_amount, state.unitCount);
      onChange({
        ...state,
        voucherLineId: found.voucher_line_id,
        selectedVoucher: found,
        units: splitCosts.map((c, idx) => ({
          unitIndex: idx + 1,
          unitCost: c,
          rfidCode: state.units[idx]?.rfidCode || "",
          serial: state.units[idx]?.serial || "",
        })),
      });
    } else {
      onChange({
        ...state,
        voucherLineId: found.voucher_line_id,
        selectedVoucher: found,
      });
      onAutoFillCost(found.remaining_amount);
    }
  };

  const handleToggleBatch = (enabled: boolean) => {
    if (!enabled) {
      onChange({
        ...state,
        batchEnabled: false,
        unitCount: 1,
        units: [],
      });
      return;
    }
    const baseTotal = state.selectedVoucher?.remaining_amount || currentCost || 30000;
    const count = Math.max(2, state.unitCount || 2);
    const splitCosts = splitAmountAcrossUnits(baseTotal, count);
    onChange({
      ...state,
      batchEnabled: true,
      unitCount: count,
      units: splitCosts.map((c, idx) => ({
        unitIndex: idx + 1,
        unitCost: c,
        rfidCode: "",
        serial: "",
      })),
    });
  };

  const handleUnitCountChange = (rawCount: number) => {
    const count = Math.max(2, Math.min(20, Math.floor(rawCount || 2)));
    const baseTotal = state.selectedVoucher?.remaining_amount || batchTotalCost || currentCost || 30000;
    const splitCosts = splitAmountAcrossUnits(baseTotal, count);
    onChange({
      ...state,
      unitCount: count,
      units: splitCosts.map((c, idx) => ({
        unitIndex: idx + 1,
        unitCost: c,
        rfidCode: state.units[idx]?.rfidCode || "",
        serial: state.units[idx]?.serial || "",
      })),
    });
  };

  return (
    <div className="rounded-xl border bg-muted/20 p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-primary" />
          <span className="text-xs font-bold uppercase tracking-wider text-foreground">
            Acquisition Source &amp; Disbursement Link
          </span>
          <Badge variant="outline" className="text-[10px]">
            Required
          </Badge>
        </div>
        {state.acquisitionSource === "disbursement_linked" && (
          <Badge className="bg-emerald-600 text-white text-[10px]">
            GL posted in Disbursement
          </Badge>
        )}
        {state.acquisitionSource === "disbursement_pending" && (
          <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800 text-[10px]">
            Flagged: Awaiting voucher
          </Badge>
        )}
        {state.acquisitionSource &&
          state.acquisitionSource !== "disbursement_linked" &&
          state.acquisitionSource !== "disbursement_pending" && (
            <Badge variant="secondary" className="text-[10px]">
              Non-cash / Non-AP · Asset Register GL
            </Badge>
          )}
      </div>

      {/* Mandatory Acquisition Source Select */}
      <div className="space-y-1.5">
        <Label className="text-xs font-semibold">
          Acquisition Source <span className="text-destructive">*</span>
        </Label>
        <SearchableSelect
          options={ACQUISITION_SOURCE_OPTIONS}
          value={state.acquisitionSource}
          onChange={(val) =>
            onChange({
              ...state,
              acquisitionSource: val as AcquisitionSourceValue,
              voucherLineId: val === "disbursement_linked" ? state.voucherLineId : null,
              selectedVoucher: val === "disbursement_linked" ? state.selectedVoucher : null,
            })
          }
          placeholder="Select acquisition source..."
          searchPlaceholder="Search source..."
        />
      </div>

      {/* Controlled Voucher Picker (picker-only, no free text) */}
      {state.acquisitionSource === "disbursement_linked" && (
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between gap-2">
            <Label className="text-xs font-semibold">
              Posted Disbursement Voucher Line <span className="text-destructive">*</span>
            </Label>
            {isAdmin && (
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                <Checkbox
                  checked={state.adminOverride}
                  onCheckedChange={(c) =>
                    onChange({
                      ...state,
                      adminOverride: Boolean(c),
                      voucherLineId: null,
                      selectedVoucher: null,
                    })
                  }
                />
                Admin: include all PPE classes
              </label>
            )}
          </div>

          {loadingVouchers ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading posted PPE voucher lines...
            </div>
          ) : voucherLines.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <div>
                No Posted voucher lines with remaining balance &gt; ₱0.00 found for{" "}
                <strong>{assetClass || "this PPE class"}</strong>. Post the Disbursement voucher
                first or choose <strong>Disbursement (pending link)</strong>.
              </div>
            </div>
          ) : (
            <SearchableSelect
              options={voucherOptions}
              value={state.voucherLineId ? String(state.voucherLineId) : ""}
              onChange={handleSelectVoucher}
              placeholder="Select posted DV line (no free text)..."
              searchPlaceholder="Search DV-xxxx, description, or class..."
            />
          )}

          {state.selectedVoucher && (
            <div className="rounded-lg border bg-background px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="font-mono font-semibold text-foreground">
                  {state.selectedVoucher.doc_no} · Line {state.selectedVoucher.line_no} ·{" "}
                  {state.selectedVoucher.ppe_class}
                </div>
                <div className="text-muted-foreground">
                  {state.selectedVoucher.coa_title} · Net-of-VAT total:{" "}
                  <span className="font-mono font-medium text-foreground">
                    {fmtPeso(state.selectedVoucher.total_amount)}
                  </span>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono font-bold text-emerald-700">
                  {fmtPeso(state.selectedVoucher.remaining_amount)} left
                </div>
                <div className="text-muted-foreground">
                  {state.selectedVoucher.linked_count} asset(s) linked
                </div>
              </div>
            </div>
          )}

          {isOverdraw && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                Overdraw blocked: linked cost ({fmtPeso(state.batchEnabled ? batchTotalCost : currentCost)})
                exceeds voucher line remaining balance ({fmtPeso(remainingAllowed || 0)}).
              </span>
            </div>
          )}

          {/* Register Units Batch Splitter (1:N) */}
          <div className="pt-2 border-t space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <Checkbox
                  checked={state.batchEnabled}
                  onCheckedChange={(c) => handleToggleBatch(Boolean(c))}
                />
                <Layers className="h-3.5 w-3.5 text-primary" />
                Register units (batch split with 1:1 RFID &amp; Serial)
              </label>
              {state.batchEnabled && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">Units:</span>
                  <Input
                    type="number"
                    min={2}
                    max={20}
                    value={state.unitCount}
                    onChange={(e) => handleUnitCountChange(Number(e.target.value))}
                    className="h-7 w-16 text-xs font-mono"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-[11px]"
                    onClick={() => handleUnitCountChange(state.unitCount)}
                  >
                    Auto-split
                  </Button>
                </div>
              )}
            </div>

            {state.batchEnabled && (
              <div className="space-y-3">
                <p className="text-[11px] text-muted-foreground">
                  Centavo rounding differences are applied to the final unit. You may also edit
                  individual unit costs for unequal pricing.
                </p>

                <div className="rounded-lg border bg-background overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/40 border-b text-[10px] uppercase text-muted-foreground">
                      <tr>
                        <th className="py-1.5 px-2.5 text-left w-14">Unit</th>
                        <th className="py-1.5 px-2.5 text-left">Unit Cost (₱)</th>
                        <th className="py-1.5 px-2.5 text-left">RFID EPC (1:1)</th>
                        <th className="py-1.5 px-2.5 text-left">Serial No. (1:1)</th>
                        {state.sharedCostAmount > 0 && (
                          <th className="py-1.5 px-2.5 text-right">+ Shared Cost</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {state.units.map((u, idx) => (
                        <tr key={u.unitIndex}>
                          <td className="py-1.5 px-2.5 font-mono text-muted-foreground">
                            #{u.unitIndex}
                          </td>
                          <td className="py-1.5 px-2">
                            <Input
                              type="number"
                              step="0.01"
                              min="0"
                              value={u.unitCost}
                              onChange={(e) => {
                                const val = Number(e.target.value || 0);
                                const next = state.units.map((row, i) =>
                                  i === idx ? { ...row, unitCost: val } : row
                                );
                                onChange({ ...state, units: next });
                              }}
                              className="h-7 text-xs font-mono"
                            />
                          </td>
                          <td className="py-1.5 px-2">
                            <Input
                              placeholder="Optional RFID"
                              value={u.rfidCode}
                              onChange={(e) => {
                                const next = state.units.map((row, i) =>
                                  i === idx ? { ...row, rfidCode: e.target.value } : row
                                );
                                onChange({ ...state, units: next });
                              }}
                              className="h-7 text-xs font-mono"
                            />
                          </td>
                          <td className="py-1.5 px-2">
                            <Input
                              placeholder="Optional Serial"
                              value={u.serial}
                              onChange={(e) => {
                                const next = state.units.map((row, i) =>
                                  i === idx ? { ...row, serial: e.target.value } : row
                                );
                                onChange({ ...state, units: next });
                              }}
                              className="h-7 text-xs font-mono"
                            />
                          </td>
                          {state.sharedCostAmount > 0 && (
                            <td className="py-1.5 px-2.5 text-right font-mono text-emerald-700">
                              +{fmtPeso(sharedAllocations[idx] || 0)}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* IAS 16.16-17 Shared Cost Allocation */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div className="sm:col-span-2 space-y-1">
                    <Label className="text-[11px] font-medium">
                      Shared Cost Voucher (IAS 16.16–17 Freight / Installation)
                    </Label>
                    <SearchableSelect
                      options={sharedCostOptions}
                      value={
                        state.sharedCostVoucherLineId
                          ? String(state.sharedCostVoucherLineId)
                          : "none"
                      }
                      onChange={(val) => {
                        if (val === "none") {
                          onChange({
                            ...state,
                            sharedCostVoucherLineId: null,
                            sharedCostAmount: 0,
                          });
                          return;
                        }
                        const found = voucherLines.find(
                          (l) => String(l.voucher_line_id) === val
                        );
                        onChange({
                          ...state,
                          sharedCostVoucherLineId: found?.voucher_line_id ?? null,
                          sharedCostAmount: found?.remaining_amount ?? 0,
                        });
                      }}
                      placeholder="None"
                      searchPlaceholder="Search shared cost DV..."
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-medium">Allocation Basis</Label>
                    <Select
                      value={state.sharedCostBasis}
                      onValueChange={(val) =>
                        onChange({
                          ...state,
                          sharedCostBasis: val as "equal" | "by_cost",
                        })
                      }
                      disabled={!state.sharedCostVoucherLineId}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="equal">Equal across units</SelectItem>
                        <SelectItem value="by_cost">Proportional by cost</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
