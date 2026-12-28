"use client";

import React from "react";
import { CalendarClock, Loader2, Lock, Save } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DualDateInput } from "@/modules/financial-management/asset-management/registration/components/DualDateInput";
import { useAssetSettings } from "./hooks/useAssetSettings";
import GeneralSettingsCard from "./components/GeneralSettingsCard";
import AssetClassesCard from "./components/AssetClassesCard";
import ApprovalsSettingsCard from "./components/ApprovalsSettingsCard";
import PolicyHistoryCard from "./components/PolicyHistoryCard";

function isoToLocalDate(iso: string): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function localDateToIso(date: Date | null | undefined): string {
  if (!date || Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

export default function SettingsModule() {
  const {
    data,
    isLoading,
    isSaving,
    error,
    settings,
    updateSettingsField,
    classes,
    handleAddClass,
    handleUpdateClass,
    handleRemoveClass,
    eventTypes,
    handleToggleEventType,
    effectiveDate,
    setEffectiveDate,
    revisionReason,
    setRevisionReason,
    handleSavePolicies,
    refresh,
  } = useAssetSettings();

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center p-20 space-y-3">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="text-xs text-muted-foreground">Loading asset management settings...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-8 text-center space-y-4">
        <div className="p-4 rounded-xl bg-destructive/10 text-destructive border border-destructive/20 inline-block max-w-md">
          <p className="font-semibold text-sm">{error || "Failed to load settings."}</p>
        </div>
        <div>
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-[1400px] mx-auto min-h-screen">
      {/* Header & Save Button */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Settings</h1>
          <p className="text-xs text-muted-foreground mt-1">
            Entity-level settings. Settings that would restate closed periods are locked.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={handleSavePolicies}
          disabled={isSaving}
          className="h-9 px-4 text-xs gap-1.5 font-medium shadow-2xs"
        >
          {isSaving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          Save policies
        </Button>
      </div>

      {/* Effective Date & Prospective Application Bar */}
      <div className="bg-card border rounded-xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1 max-w-2xl">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-foreground flex items-center gap-1.5">
              <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
              Policy Effective Date
            </Label>
            <DualDateInput
              value={isoToLocalDate(effectiveDate)}
              onChange={(dt) => setEffectiveDate(localDateToIso(dt))}
              placeholder="mm/dd/yyyy"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="revision-reason" className="text-xs font-medium text-foreground">
              Revision Note (optional)
            </Label>
            <Input
              id="revision-reason"
              value={revisionReason}
              onChange={(e) => setRevisionReason(e.target.value)}
              placeholder="e.g. FY 2027 capitalisation threshold update"
              className="h-9 text-xs bg-background"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          {data.hasClosedPeriod && data.closedThrough && (
            <Badge variant="outline" className="gap-1 text-[11px] font-normal py-1 px-2.5">
              <Lock className="h-3 w-3 text-amber-600" />
              Closed through <span className="font-mono font-semibold text-foreground">{data.closedThrough.slice(0, 10)}</span>
            </Badge>
          )}
          <span>Changes apply prospectively &amp; are logged as a new policy version.</span>
        </div>
      </div>

      {/* Section 1: General */}
      <GeneralSettingsCard
        settings={settings}
        conventions={data.conventions}
        hasClosedPeriod={data.hasClosedPeriod}
        onUpdateField={updateSettingsField}
      />

      {/* Section 2: Asset Classes */}
      <AssetClassesCard
        classes={classes}
        measurementModels={data.measurementModels}
        depreciationMethods={data.depreciationMethods}
        hasClosedPeriod={data.hasClosedPeriod}
        onAddClass={handleAddClass}
        onUpdateClass={handleUpdateClass}
        onRemoveClass={handleRemoveClass}
      />

      {/* Section 3: Approvals */}
      <ApprovalsSettingsCard
        settings={settings}
        eventTypes={eventTypes}
        onUpdateField={updateSettingsField}
        onToggleEventType={handleToggleEventType}
      />

      {/* Section 4: Policy History / Revision Log */}
      <PolicyHistoryCard
        history={data.policyHistory || []}
        closedThrough={data.closedThrough}
      />
    </div>
  );
}
