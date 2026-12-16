"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Link2, Loader2, Radio, Search } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import type { RegisterAssetCandidate } from "../types";
import { linkCountItemApi } from "../providers/fetchProvider";

export type LinkAssetMode =
  | "link_unknown_epc"
  | "link_untagged"
  | "link_and_assign_rfid";

export interface LinkAssetContext {
  mode: LinkAssetMode;
  readId?: number | null;
  sourceEpc?: string | null;
  itemDescription?: string;
  itemSerial?: string;
}

interface LinkAssetModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: number | string;
  context: LinkAssetContext | null;
  registerAssets: RegisterAssetCandidate[];
  onLinked: () => Promise<void>;
}

export function LinkAssetModal({
  open,
  onOpenChange,
  sessionId,
  context,
  registerAssets,
  onLinked,
}: LinkAssetModalProps) {
  const [search, setSearch] = useState("");
  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(null);
  const [rfidToAssign, setRfidToAssign] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !context) return;
    setSearch(context.itemSerial || "");
    setSelectedAssetId(null);
    setRfidToAssign(context.sourceEpc || "");
    setErrorMsg(null);
  }, [open, context]);

  const requiresUnassignedRfid =
    context?.mode === "link_unknown_epc" ||
    context?.mode === "link_and_assign_rfid";

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registerAssets
      .filter((a) => {
        if (!q) return true;
        return (
          a.asset_tag.toLowerCase().includes(q) ||
          a.item_name.toLowerCase().includes(q) ||
          a.serial.toLowerCase().includes(q) ||
          a.barcode.toLowerCase().includes(q) ||
          a.department_name.toLowerCase().includes(q) ||
          a.holder_name.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // Prioritize eligible assets (not counted, without RFID when assigning, in-scope first)
        const aEligible = !a.already_counted && (!requiresUnassignedRfid || !a.has_rfid);
        const bEligible = !b.already_counted && (!requiresUnassignedRfid || !b.has_rfid);
        if (aEligible !== bEligible) return aEligible ? -1 : 1;
        if (a.in_scope !== b.in_scope) return a.in_scope ? -1 : 1;
        return a.asset_tag.localeCompare(b.asset_tag);
      });
  }, [registerAssets, search, requiresUnassignedRfid]);

  const selectedAsset = useMemo(
    () => registerAssets.find((a) => a.id === selectedAssetId) || null,
    [registerAssets, selectedAssetId]
  );

  const handleConfirm = async () => {
    if (!context || !selectedAssetId) return;
    if (context.mode === "link_and_assign_rfid" && !rfidToAssign.trim()) {
      setErrorMsg("Please scan or enter the RFID EPC to assign.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await linkCountItemApi(sessionId, {
        readId: context.readId ?? null,
        sourceEpc: context.sourceEpc ?? null,
        targetAssetId: selectedAssetId,
        assignRfidEpc:
          context.mode === "link_unknown_epc"
            ? context.sourceEpc || null
            : context.mode === "link_and_assign_rfid"
            ? rfidToAssign.trim()
            : null,
        mode: context.mode,
      });

      const statusText = res.classification === "found" ? "Found" : "Misplaced";
      toast.success(
        res.assignedRfid
          ? `Linked & assigned RFID ${res.assignedRfid} to ${res.assetTag} (marked ${statusText}).`
          : `Linked to ${res.assetTag} (marked ${statusText}).`
      );
      onOpenChange(false);
      await onLinked();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to link asset.";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!context) return null;

  const title =
    context.mode === "link_unknown_epc"
      ? "Link RFID tag to existing asset"
      : context.mode === "link_and_assign_rfid"
      ? "Link to existing asset & assign RFID"
      : "Link untagged item to existing asset";

  const description =
    context.mode === "link_unknown_epc"
      ? "Select a registered asset that currently has no RFID tag. The scanned EPC will be attached and logged in asset history."
      : context.mode === "link_and_assign_rfid"
      ? "Select the matching asset from the register and scan/enter the physical RFID tag applied on the spot."
      : "Search the Asset Register by asset tag, serial number, barcode, or asset name to mark it Found (or Misplaced if in another department).";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            {context.mode === "link_untagged" ? (
              <Link2 className="h-4 w-4 text-primary" />
            ) : (
              <Radio className="h-4 w-4 text-primary" />
            )}
            {title}
          </DialogTitle>
          <DialogDescription className="text-xs">{description}</DialogDescription>
        </DialogHeader>

        {/* Source context summary */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
          {context.sourceEpc ? (
            <>
              <span className="text-muted-foreground">Scanned EPC:</span>
              <Badge variant="secondary" className="font-mono text-xs">
                {context.sourceEpc}
              </Badge>
            </>
          ) : (
            <>
              <span className="text-muted-foreground">Untagged item:</span>
              <span className="font-semibold text-foreground">
                {context.itemDescription || "Physical item"}
              </span>
              {context.itemSerial ? (
                <Badge variant="outline" className="font-mono text-[11px]">
                  S/N {context.itemSerial}
                </Badge>
              ) : null}
            </>
          )}
        </div>

        {/* On-the-spot RFID input for link_and_assign_rfid */}
        {context.mode === "link_and_assign_rfid" ? (
          <div className="space-y-1.5">
            <Label htmlFor="assign-rfid-epc" className="text-xs font-semibold">
              RFID EPC to assign <span className="text-destructive">*</span>
            </Label>
            <Input
              id="assign-rfid-epc"
              placeholder="Scan RFID tag with reader or type EPC..."
              value={rfidToAssign}
              onChange={(e) => {
                setRfidToAssign(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              className="h-9 font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Validated against all active and voided/retired assets — tag reuse is blocked.
            </p>
          </div>
        ) : null}

        {errorMsg ? (
          <Alert variant="destructive" className="py-2.5">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
          </Alert>
        ) : null}

        {/* Search box */}
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search by asset tag, serial number, barcode, or asset name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 pl-9 text-xs"
          />
        </div>

        {/* Asset register list */}
        <ScrollArea className="h-[260px] rounded-xl border">
          {filteredAssets.length === 0 ? (
            <div className="flex h-full items-center justify-center p-8 text-xs text-muted-foreground">
              No matching assets found in the register.
            </div>
          ) : (
            <div className="divide-y">
              {filteredAssets.map((asset) => {
                const blockedByCount = asset.already_counted;
                const blockedByRfid = requiresUnassignedRfid && asset.has_rfid;
                const isDisabled = blockedByCount || blockedByRfid;
                const isSelected = selectedAssetId === asset.id;

                return (
                  <button
                    key={asset.id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      setSelectedAssetId(asset.id);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                      isDisabled
                        ? "cursor-not-allowed bg-muted/20 opacity-55"
                        : isSelected
                        ? "bg-primary/10 ring-1 ring-inset ring-primary"
                        : "cursor-pointer hover:bg-muted/40"
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-mono font-bold text-foreground">
                          {asset.asset_tag}
                        </span>
                        <span className="truncate font-medium text-foreground">
                          · {asset.item_name}
                        </span>
                        {!asset.has_rfid ? (
                          <Badge
                            variant="outline"
                            className="h-4 px-1.5 text-[10px] font-medium"
                          >
                            No RFID
                          </Badge>
                        ) : (
                          <Badge
                            variant="secondary"
                            className="h-4 px-1.5 font-mono text-[10px]"
                          >
                            RFID: {asset.rfid_code}
                          </Badge>
                        )}
                      </div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {asset.serial ? `S/N ${asset.serial} · ` : ""}
                        {asset.barcode ? `BC ${asset.barcode} · ` : ""}
                        {asset.department_name}
                        {asset.holder_name && asset.holder_name !== "Unassigned"
                          ? ` · ${asset.holder_name}`
                          : ""}
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      {blockedByCount ? (
                        <Badge
                          variant="secondary"
                          className="text-[10px] text-muted-foreground"
                        >
                          Already counted
                        </Badge>
                      ) : blockedByRfid ? (
                        <Badge
                          variant="secondary"
                          className="text-[10px] text-muted-foreground"
                        >
                          Has RFID
                        </Badge>
                      ) : isSelected ? (
                        <CheckCircle2 className="h-4 w-4 text-primary" />
                      ) : (
                        <Badge
                          variant="outline"
                          className={
                            asset.in_scope
                              ? "border-emerald-200 bg-emerald-50 text-[10px] text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                              : "border-amber-200 bg-amber-50 text-[10px] text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                          }
                        >
                          {asset.in_scope ? "Found" : "Misplaced"}
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </ScrollArea>

        {selectedAsset ? (
          <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-foreground">
            Selected{" "}
            <span className="font-mono font-bold">{selectedAsset.asset_tag}</span>{" "}
            ({selectedAsset.item_name}) — will be marked as{" "}
            <span className="font-semibold">
              {selectedAsset.in_scope ? "Found" : "Misplaced (different department)"}
            </span>
            {requiresUnassignedRfid && rfidToAssign.trim() ? (
              <>
                {" "}
                with RFID{" "}
                <span className="font-mono font-semibold">
                  {rfidToAssign.trim()}
                </span>
              </>
            ) : null}
            .
          </div>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            className="cursor-pointer text-xs"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            className="cursor-pointer gap-1.5 text-xs"
            disabled={
              submitting ||
              !selectedAssetId ||
              (context.mode === "link_and_assign_rfid" && !rfidToAssign.trim())
            }
            onClick={() => void handleConfirm()}
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            {context.mode === "link_untagged"
              ? "Link asset"
              : "Link & assign RFID"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
