"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  AlertTriangle,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "./SearchableSelect";
import type { AssetTableData } from "../types";
import type { PickerVoucherLine } from "./AcquisitionSourceSection";

interface AssetVoucherLinksCardProps {
  asset: AssetTableData;
  onRefresh: () => void;
}

const fmtPeso = (val?: number | null) =>
  `₱${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export function AssetVoucherLinksCard({
  asset,
  onRefresh,
}: AssetVoucherLinksCardProps) {
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [relinkTargetId, setRelinkTargetId] = useState<string | null>(null);
  const [unlinkTargetId, setUnlinkTargetId] = useState<string | null>(null);

  const [voucherLines, setVoucherLines] = useState<PickerVoucherLine[]>([]);
  const [loadingVouchers, setLoadingVouchers] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const [selectedLineId, setSelectedLineId] = useState<string>("");
  const [linkAmount, setLinkAmount] = useState<string>("");
  const [linkType, setLinkType] = useState<"primary" | "shared_cost" | "upgrade">("primary");
  const [reason, setReason] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  const links = asset.voucher_links || [];

  useEffect(() => {
    if (!linkDialogOpen && !relinkTargetId) return;
    let active = true;
    setLoadingVouchers(true);
    const sp = new URLSearchParams();
    sp.set("mode", "picker");
    if (asset.classification_name) sp.set("assetClass", asset.classification_name);

    fetch(`/api/fm/asset-management/disbursement-vouchers?${sp.toString()}`, {
      cache: "no-store",
    })
      .then((res) => res.json())
      .then((json: { lines?: PickerVoucherLine[]; actor?: { isAdmin?: boolean } }) => {
        if (!active) return;
        setVoucherLines(Array.isArray(json.lines) ? json.lines : []);
        setIsAdmin(Boolean(json.actor?.isAdmin));
      })
      .catch(() => {
        if (active) setVoucherLines([]);
      })
      .finally(() => {
        if (active) setLoadingVouchers(false);
      });

    return () => {
      active = false;
    };
  }, [linkDialogOpen, relinkTargetId, asset.classification_name]);

  useEffect(() => {
    // Check actor role once so Admin-only buttons display appropriately
    fetch(`/api/fm/asset-management/disbursement-vouchers?mode=picker`, { cache: "no-store" })
      .then((res) => res.json())
      .then((json: { actor?: { isAdmin?: boolean } }) => {
        setIsAdmin(Boolean(json.actor?.isAdmin));
      })
      .catch(() => {});
  }, []);

  const voucherOptions = useMemo(
    () =>
      voucherLines.map((l) => ({
        value: String(l.voucher_line_id),
        label: l.picker_label,
      })),
    [voucherLines]
  );

  const selectedLine = useMemo(
    () => voucherLines.find((l) => String(l.voucher_line_id) === selectedLineId) || null,
    [voucherLines, selectedLineId]
  );

  const openLinkModal = (defaultType: "primary" | "shared_cost" | "upgrade") => {
    setRelinkTargetId(null);
    setSelectedLineId("");
    setLinkAmount(defaultType === "primary" ? String(asset.acquisition_cost || asset.cost_per_item || 0) : "");
    setLinkType(defaultType);
    setReason("");
    setLinkDialogOpen(true);
  };

  const openRelinkModal = (linkId: string, prevAmount: number) => {
    setRelinkTargetId(linkId);
    setSelectedLineId("");
    setLinkAmount(String(prevAmount));
    setLinkType("primary");
    setReason("");
    setLinkDialogOpen(true);
  };

  const handleSubmitLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLineId || !linkAmount || Number(linkAmount) <= 0) {
      toast.error("Please select a posted voucher line and enter a valid amount.");
      return;
    }
    if (relinkTargetId && !reason.trim()) {
      toast.error("A mandatory reason is required for post-reversal relinking.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/fm/asset-management/disbursement-vouchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: relinkTargetId ? "relink" : "link",
          assetId: asset.id,
          assetClassName: asset.classification_name,
          linkId: relinkTargetId || undefined,
          voucherLineId: Number(selectedLineId),
          linkedAmount: Number(linkAmount),
          linkType,
          reason: reason.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(json.error || "Failed to link voucher.");
      }
      toast.success(json.message || "Disbursement voucher linked.");
      setLinkDialogOpen(false);
      setRelinkTargetId(null);
      onRefresh();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to link voucher.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmUnlink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlinkTargetId) return;
    if (!reason.trim()) {
      toast.error("A mandatory reason is required to unlink a voucher.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/fm/asset-management/disbursement-vouchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "unlink",
          assetId: asset.id,
          linkId: unlinkTargetId,
          reason: reason.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(json.error || "Failed to unlink voucher.");
      }
      toast.success(json.message || "Voucher link removed.");
      setUnlinkTargetId(null);
      setReason("");
      onRefresh();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to unlink voucher.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="border rounded-xl bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Link2 className="h-4 w-4 text-primary" />
          <span className="text-xs font-bold uppercase tracking-wider text-foreground">
            Disbursement Voucher Links &amp; Acquisition Source
          </span>
          <Badge variant="secondary" className="text-[10px]">
            {asset.acquisition_source_label || "Opening balance"}
          </Badge>
          {asset.awaiting_voucher && (
            <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-800 text-[10px]">
              Awaiting voucher
            </Badge>
          )}
        </div>

        {asset.record_status === "active" && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => openLinkModal(links.length === 0 ? "primary" : "shared_cost")}
            className="h-7 text-xs gap-1"
          >
            <Plus className="h-3.5 w-3.5" />
            {links.length === 0 ? "Link posted voucher" : "Add voucher (N:1 / Shared cost)"}
          </Button>
        )}
      </div>

      {asset.voucher_reversed_flag && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive flex items-start gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            <strong>Voucher reversed: relink or void.</strong> A linked Disbursement voucher was
            reversed or cancelled. Automatic unlinking is disabled — an Admin must relink to a
            replacement Posted voucher or void this asset.
          </span>
        </div>
      )}

      {asset.over_linked_flag && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            <strong>Over-linked voucher detected.</strong> The Disbursement voucher line amount was
            reduced below the total linked asset cost. Manual reconciliation is required.
          </span>
        </div>
      )}

      {links.length > 0 ? (
        <div className="border rounded-lg overflow-hidden">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/40 border-b text-[10px] uppercase text-muted-foreground">
              <tr>
                <th className="py-2 px-3">Voucher &amp; Line</th>
                <th className="py-2 px-3">Description / COA</th>
                <th className="py-2 px-3">Type</th>
                <th className="py-2 px-3 text-right">Linked Amount</th>
                <th className="py-2 px-3">Status</th>
                {isAdmin && <th className="py-2 px-3 text-right">Admin Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y">
              {links.map((lnk) => (
                <tr key={lnk.link_id}>
                  <td className="py-2 px-3 font-mono font-semibold text-foreground whitespace-nowrap">
                    {lnk.doc_no} · Line {lnk.line_no}
                  </td>
                  <td className="py-2 px-3">
                    <div className="font-medium text-foreground">{lnk.description}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {lnk.coa_title} ({lnk.ppe_class})
                    </div>
                  </td>
                  <td className="py-2 px-3 capitalize text-muted-foreground">
                    {lnk.link_type.replace("_", " ")}
                  </td>
                  <td className="py-2 px-3 text-right font-mono font-semibold text-foreground">
                    {fmtPeso(lnk.linked_amount)}
                  </td>
                  <td className="py-2 px-3">
                    {lnk.is_voucher_reversed ? (
                      <Badge variant="destructive" className="text-[10px]">
                        Voucher reversed
                      </Badge>
                    ) : lnk.is_over_linked ? (
                      <Badge variant="destructive" className="text-[10px]">
                        Over-linked
                      </Badge>
                    ) : lnk.is_wrong_class ? (
                      <Badge variant="destructive" className="text-[10px]">
                        Wrong class
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="text-[10px] border-emerald-300 bg-emerald-50 text-emerald-800"
                      >
                        Linked
                      </Badge>
                    )}
                  </td>
                  {isAdmin && (
                    <td className="py-2 px-3 text-right whitespace-nowrap space-x-1">
                      {lnk.is_voucher_reversed && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openRelinkModal(lnk.link_id, lnk.linked_amount)}
                          className="h-7 px-2 text-[11px] gap-1"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Relink
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setReason("");
                          setUnlinkTargetId(lnk.link_id);
                        }}
                        className="h-7 px-2 text-[11px] text-destructive hover:text-destructive gap-1"
                      >
                        <Unlink className="h-3 w-3" />
                        Unlink
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground italic">
          {asset.awaiting_voucher
            ? "Awaiting a posted Disbursement voucher link. Click 'Link posted voucher' once the DV is posted."
            : "No Disbursement voucher linked to this asset."}
        </p>
      )}

      {/* Link / Post-Reversal Relink Dialog */}
      <Dialog
        open={linkDialogOpen}
        onOpenChange={(open) => {
          setLinkDialogOpen(open);
          if (!open) setRelinkTargetId(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base">
              {relinkTargetId
                ? `Admin Post-Reversal Relink — ${asset.asset_tag}`
                : `Link Posted Disbursement Voucher — ${asset.asset_tag}`}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Select a Posted voucher line coded to {asset.classification_name} with remaining
              balance &gt; ₱0.00. Free-text entry is disabled.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitLink} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Posted Disbursement Voucher Line <span className="text-destructive">*</span>
              </Label>
              {loadingVouchers ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading eligible voucher lines...
                </div>
              ) : (
                <SearchableSelect
                  options={voucherOptions}
                  value={selectedLineId}
                  onChange={(val) => {
                    setSelectedLineId(val);
                    const found = voucherLines.find((l) => String(l.voucher_line_id) === val);
                    if (found && !linkAmount) {
                      setLinkAmount(String(found.remaining_amount));
                    }
                  }}
                  placeholder="Select posted DV line..."
                  searchPlaceholder="Search DV-xxxx or description..."
                />
              )}
              {selectedLine && (
                <p className="text-[11px] text-muted-foreground font-mono">
                  Remaining balance: {fmtPeso(selectedLine.remaining_amount)}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Linked Amount (net of VAT) <span className="text-destructive">*</span>
                </Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={linkAmount}
                  onChange={(e) => setLinkAmount(e.target.value)}
                  className="h-9 text-xs font-mono"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Link Category</Label>
                <Select
                  value={linkType}
                  onValueChange={(v) => setLinkType(v as "primary" | "shared_cost" | "upgrade")}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="primary">Primary acquisition</SelectItem>
                    <SelectItem value="shared_cost">Shared cost (IAS 16.16–17)</SelectItem>
                    <SelectItem value="upgrade">Capitalized upgrade</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Reason {relinkTargetId ? <span className="text-destructive">*</span> : "(optional)"}
              </Label>
              <Textarea
                rows={2}
                placeholder={
                  relinkTargetId
                    ? "Mandatory Admin reason for relinking after voucher reversal..."
                    : "e.g. Freight / installation cost allocation"
                }
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="text-xs"
                required={Boolean(relinkTargetId)}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLinkDialogOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={submitting}>
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                {relinkTargetId ? "Confirm Admin Relink" : "Link Voucher"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Admin Unlink Dialog */}
      <Dialog
        open={Boolean(unlinkTargetId)}
        onOpenChange={(open) => {
          if (!open) setUnlinkTargetId(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">Admin Override — Unlink Voucher</DialogTitle>
            <DialogDescription className="text-xs">
              Removing an existing voucher link is restricted to Admin users and recorded in the
              immutable audit log.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmUnlink} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Mandatory reason <span className="text-destructive">*</span>
              </Label>
              <Textarea
                rows={3}
                placeholder="Explain why this voucher link is being removed..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="text-xs"
                required
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUnlinkTargetId(null)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="destructive"
                disabled={submitting || !reason.trim()}
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                Confirm Unlink
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
