"use client";

import React, { useState, useEffect, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRightLeft,
  AlertTriangle,
  RotateCcw,
  SquarePen,
  Ban,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  AssetTableData,
  Department,
  User,
  DepreciationPostingRow,
  CustodyTransferRow,
  AccountingEventRow,
  JournalEntryRow,
  AuditLogRow,
  CostLineRow,
  MaintenanceLogRow,
} from "../types";
import { assetService } from "../services/assetService";
import type { AssetCalculationSummary } from "../services/assetCalculationEngine";
import AssetEditModal from "../components/modals/EditAssetModal";
import { AssetVoucherLinksCard } from "../components/AssetVoucherLinksCard";

const formatPHP = (val?: number | null) => {
  const num = Number(val || 0);
  return `₱${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const formatDateOnly = (d?: string | null) => {
  if (!d) return "—";
  return d.includes("T") ? d.split("T")[0] : d;
};

const getDepreciationMethodLabel = (asset: AssetTableData) => {
  if (asset.depreciation_method?.trim()) return asset.depreciation_method.trim();
  switch (Number(asset.depreciation_method_id || 1)) {
    case 2:
      return "Double-declining balance";
    case 3:
      return "Sum-of-the-years' digits";
    case 4:
      return "Units of production";
    case 5:
      return "Non-depreciable";
    default:
      return "Straight-line";
  }
};

interface AssetDetailPageProps {
  assetId: string;
}

export default function AssetDetailPage({ assetId }: AssetDetailPageProps) {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") || "schedule";
  const initialType = searchParams.get("type");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState(initialTab);

  // Real Database state
  const [asset, setAsset] = useState<AssetTableData | null>(null);
  const [summary, setSummary] = useState<AssetCalculationSummary | null>(null);
  const [postings, setPostings] = useState<DepreciationPostingRow[]>([]);
  const [transfers, setTransfers] = useState<CustodyTransferRow[]>([]);
  const [events, setEvents] = useState<AccountingEventRow[]>([]);
  const [journals, setJournals] = useState<JournalEntryRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [costLines, setCostLines] = useState<CostLineRow[]>([]);
  const [maintenanceLogs, setMaintenanceLogs] = useState<MaintenanceLogRow[]>([]);

  // Dropdown lookups from database
  const [departments, setDepartments] = useState<Department[]>([]);
  const [users, setUsers] = useState<User[]>([]);

  // Action Modals State
  const [transferOpen, setTransferOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [submittingTransfer, setSubmittingTransfer] = useState(false);
  const [submittingEvent, setSubmittingEvent] = useState(false);
  const [submittingMaint, setSubmittingMaint] = useState(false);
  const [submittingDeactivate, setSubmittingDeactivate] = useState(false);

  // Transfer Form State
  const [transferDate, setTransferDate] = useState(new Date().toISOString().split("T")[0]);
  const [transferDept, setTransferDept] = useState("");
  const [transferPerson, setTransferPerson] = useState("unassigned");
  const [transferLocation, setTransferLocation] = useState("");
  const [transferCondition, setTransferCondition] = useState("Good");
  const [transferReason, setTransferReason] = useState("");

  // Map query type to Event Type
  const mapTypeToEvent = (t: string | null) => {
    switch (t) {
      case "impairment":
        return "Impairment test / reversal";
      case "estimate":
        return "Change in estimate (life / residual / method)";
      case "disposal":
        return "Disposal / derecognition";
      case "revaluation":
        return "Revaluation to fair value";
      case "subsequent":
        return "Subsequent expenditure";
      case "held_for_sale":
        return "Classify as held for sale";
      default:
        return "";
    }
  };

  // Events Form State
  const [eventType, setEventType] = useState(() => mapTypeToEvent(initialType));
  const [eventDate, setEventDate] = useState(new Date().toISOString().split("T")[0]);
  const [fvlcd, setFvlcd] = useState("");
  const [viu, setViu] = useState("");
  const [revisedLifeYears, setRevisedLifeYears] = useState("");
  const [revisedResidual, setRevisedResidual] = useState("");
  const [eventNote, setEventNote] = useState("");

  // Synchronize state when query params change
  useEffect(() => {
    const tabParam = searchParams.get("tab");
    const typeParam = searchParams.get("type");
    if (tabParam) {
      setActiveTab(tabParam);
    }
    if (typeParam) {
      setEventType(mapTypeToEvent(typeParam));
    }
  }, [searchParams]);

  // Maintenance Form State
  const [maintDate, setMaintDate] = useState(new Date().toISOString().split("T")[0]);
  const [maintType, setMaintType] = useState("Preventive maintenance");
  const [maintDesc, setMaintDesc] = useState("");
  const [maintVendor, setMaintVendor] = useState("");
  const [maintCost, setMaintCost] = useState("");
  const [maintDowntime, setMaintDowntime] = useState("");
  const [maintConditionAfter, setMaintConditionAfter] = useState("Good");
  const [maintWarranty, setMaintWarranty] = useState(false);
  const [maintCapitalize, setMaintCapitalize] = useState<"no" | "yes">("no");
  const [maintNextDue, setMaintNextDue] = useState("");

  // Fetch real data from database
  const loadData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const [detailRes, deptsData, usersData] = await Promise.all([
        fetch(`/api/fm/asset-management/registration/${assetId}`, { cache: "no-store" }),
        assetService.getDepartments(),
        assetService.getUsers(),
      ]);

      if (!detailRes.ok) {
        throw new Error("Asset not found or failed to load from database");
      }

      const data = await detailRes.json();
      setAsset(data.asset);
      setSummary(data.summary || null);
      setPostings(Array.isArray(data.postings) ? data.postings : []);
      setTransfers(Array.isArray(data.transfers) ? data.transfers : []);
      setEvents(Array.isArray(data.events) ? data.events : []);
      setJournals(Array.isArray(data.journals) ? data.journals : []);
      setAuditLogs(Array.isArray(data.auditLogs) ? data.auditLogs : []);
      setCostLines(Array.isArray(data.costLines) ? data.costLines : []);
      setMaintenanceLogs(Array.isArray(data.maintenanceLogs) ? data.maintenanceLogs : []);

      if (data.asset) {
        setRevisedLifeYears(String(data.asset.life_span || 5));
        setRevisedResidual(String(data.asset.residual_value || 0));
      }

      setDepartments(Array.isArray(deptsData) ? deptsData : []);
      setUsers(Array.isArray(usersData) ? usersData : []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load asset details.");
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [assetId]);

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  // Open Transfer modal with current values pre-populated
  const handleOpenTransfer = () => {
    if (asset) {
      setTransferDate(new Date().toISOString().split("T")[0]);
      setTransferDept(asset.department ? String(asset.department) : "");
      setTransferPerson(asset.employee ? String(asset.employee) : "unassigned");
      setTransferLocation(asset.location || "");
      setTransferCondition(asset.condition || "Good");
      setTransferReason("");
    }
    setTransferOpen(true);
  };

  // Handle Transfer -> saves to asset_transfers & updates assets_and_equipment in Directus
  const handleRecordTransfer = async () => {
    if (!asset) return;
    if (!transferDept) {
      toast.error("Please select a target department.");
      return;
    }
    if (!transferReason.trim()) {
      toast.error("Transfer reason is required.");
      return;
    }

    setSubmittingTransfer(true);
    try {
      await assetService.recordTransfer({
        asset_id: asset.id,
        effective_date: transferDate,
        to_department_id: Number(transferDept),
        to_user_id: transferPerson && transferPerson !== "unassigned" ? Number(transferPerson) : null,
        to_location: transferLocation.trim(),
        condition_on_handover: transferCondition,
        reason: transferReason.trim(),
      });
      toast.success("Custody transfer saved to database.");
      setTransferOpen(false);
      await loadData(false);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to record transfer.");
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const getEventValidationError = (): string | null => {
    if (!eventType) return "Please select an event type.";
    if (!eventDate) return "Please select an event date.";

    const fvlcdNum = fvlcd.trim() !== "" ? Number(fvlcd) : 0;
    const viuNum = viu.trim() !== "" ? Number(viu) : 0;
    const lifeNum = revisedLifeYears.trim() !== "" ? Number(revisedLifeYears) : 0;

    if (eventType === "Impairment test / reversal") {
      if (!(fvlcdNum > 0) && !(viuNum > 0)) {
        return "Enter a valid amount greater than ₱0.00 for Fair Value Less Costs of Disposal or Value in Use.";
      }
    } else if (eventType === "Revaluation to fair value") {
      if (!(fvlcdNum > 0)) {
        return "Enter a valid New Fair Value greater than ₱0.00.";
      }
    } else if (eventType === "Change in estimate (life / residual / method)") {
      if (!(lifeNum > 0) && revisedResidual.trim() === "") {
        return "Enter a valid Revised Life (Years) greater than 0 or a Revised Residual Value.";
      }
    } else if (eventType === "Subsequent expenditure") {
      if (!(fvlcdNum > 0)) {
        return "Enter a valid Expenditure Amount greater than ₱0.00.";
      }
    } else if (eventType === "Classify as held for sale") {
      if (!(fvlcdNum > 0)) {
        return "Enter a valid Fair Value Less Costs to Sell greater than ₱0.00.";
      }
    }
    return null;
  };

  const eventValidationError = getEventValidationError();

  // Handle Post Event -> saves to asset_events in Directus
  const handlePostEvent = async () => {
    if (!asset) return;
    const validationErr = getEventValidationError();
    if (validationErr) {
      toast.error(validationErr);
      return;
    }

    setSubmittingEvent(true);
    try {
      const payload: Record<string, unknown> = {
        asset_id: asset.id,
        event_type: eventType,
        event_date: eventDate,
        remarks: eventNote.trim(),
      };

      if (eventType === "Impairment test / reversal") {
        payload.fvlcd = fvlcd ? Number(fvlcd) : null;
        payload.viu = viu ? Number(viu) : null;
      } else if (eventType === "Revaluation to fair value") {
        payload.fair_value = fvlcd ? Number(fvlcd) : null;
      } else if (eventType === "Change in estimate (life / residual / method)") {
        payload.new_remaining_months = revisedLifeYears ? Number(revisedLifeYears) * 12 : null;
        payload.new_residual_value = revisedResidual !== "" ? Number(revisedResidual) : null;
      } else if (eventType === "Subsequent expenditure") {
        payload.amount = fvlcd ? Number(fvlcd) : 0;
        payload.capitalize = true;
      } else if (eventType === "Classify as held for sale") {
        payload.fvlcts = fvlcd ? Number(fvlcd) : null;
      } else if (eventType === "Disposal / derecognition") {
        payload.proceeds = fvlcd ? Number(fvlcd) : 0;
        payload.costs_of_disposal = viu ? Number(viu) : 0;
      }

      const res = await assetService.recordEvent(payload);
      toast.success(
        res.pendingApproval
          ? `${eventType} submitted to Approvals (above threshold).`
          : `${eventType} posted and saved to database.`
      );
      setEventType("");
      setFvlcd("");
      setViu("");
      setRevisedLifeYears("");
      setRevisedResidual("");
      setEventNote("");
      await loadData(false);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to post accounting event.");
    } finally {
      setSubmittingEvent(false);
    }
  };

  // Maintenance form validations & warranty eligibility
  const assetWarrantyUntil = asset?.warranty_until
    ? asset.warranty_until.split("T")[0]
    : "";
  const assetAcquiredDate = asset?.date_acquired
    ? asset.date_acquired.split("T")[0]
    : "";
  const isWarrantyEligible = Boolean(
    assetWarrantyUntil && maintDate && maintDate <= assetWarrantyUntil
  );

  useEffect(() => {
    if (maintWarranty && !isWarrantyEligible) {
      setMaintWarranty(false);
    }
  }, [maintWarranty, isWarrantyEligible]);

  const getMaintenanceValidationError = (): string | null => {
    if (!maintDate) return "Please select a maintenance date.";
    if (assetAcquiredDate && maintDate < assetAcquiredDate) {
      return `Maintenance date cannot be earlier than acquisition date (${assetAcquiredDate}).`;
    }
    const trimmedDesc = maintDesc.trim();
    const descLetters = trimmedDesc.match(/[a-zA-Z]/g) || [];
    if (trimmedDesc.length < 5 || descLetters.length < 2) {
      return "Description must be at least 5 characters and describe the work performed.";
    }
    const numericCost = maintCost.trim() !== "" ? Number(maintCost) : 0;
    if (!Number.isFinite(numericCost) || numericCost < 0) {
      return "Cost cannot be negative.";
    }
    if (maintWarranty) {
      if (!isWarrantyEligible) {
        return assetWarrantyUntil
          ? `Warranty expired on ${assetWarrantyUntil}.`
          : "Asset has no recorded Warranty Until date.";
      }
      if (numericCost > 0) {
        return "Warranty-covered maintenance must have ₱0.00 cost.";
      }
      if (maintCapitalize === "yes") {
        return "Warranty-covered maintenance cannot be capitalised.";
      }
    }
    if (maintCapitalize === "yes" && numericCost <= 0) {
      return "Capitalised maintenance must have a cost greater than ₱0.00.";
    }
    if (maintNextDue && maintNextDue < maintDate) {
      return "Next service due date cannot be earlier than the maintenance date.";
    }
    return null;
  };

  const maintValidationError = getMaintenanceValidationError();

  // Handle Maintenance -> saves to maintenance_work_orders (+ asset_events if capitalised) in Directus
  const handleSaveMaintenance = async () => {
    if (!asset) return;
    const validationErr = getMaintenanceValidationError();
    if (validationErr) {
      toast.error(validationErr);
      return;
    }

    setSubmittingMaint(true);
    try {
      await assetService.recordMaintenance({
        asset_id: asset.id,
        performed_date: maintDate,
        maintenance_type: maintType,
        description: maintDesc.trim(),
        vendor: maintVendor.trim() || "In-house",
        cost: maintWarranty ? 0 : maintCost ? Number(maintCost) : 0,
        downtime_days: maintDowntime ? Number(maintDowntime) : null,
        condition_after: maintConditionAfter,
        warranty_covered: maintWarranty,
        replaces_major_part: !maintWarranty && maintCapitalize === "yes",
        next_service_due: maintNextDue || null,
      });
      toast.success("Maintenance log saved to database.");
      setMaintDesc("");
      setMaintVendor("");
      setMaintCost("");
      setMaintDowntime("");
      setMaintNextDue("");
      setMaintWarranty(false);
      setMaintCapitalize("no");
      await loadData(false);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to save maintenance log.");
    } finally {
      setSubmittingMaint(false);
    }
  };

  // Handle Deactivate from Detail Page
  const isAssetDisposed = Boolean(
    asset &&
      (asset.is_disposed ||
        events.some(
          (e) =>
            (e.event_type || "").toLowerCase().includes("disposal") &&
            (e.status || "").toLowerCase() === "approved"
        ))
  );
  const isAssetDeactivated = Boolean(
    asset && (asset.record_status !== "active" || isAssetDisposed)
  );

  const handleConfirmDeactivate = async () => {
    if (!asset || isAssetDeactivated) return;
    setSubmittingDeactivate(true);
    try {
      await assetService.deactivateAsset(asset.id, "Deactivated from asset detail page");
      toast.success(`${asset.asset_tag} deactivated in database.`);
      setDeactivateOpen(false);
      await loadData(false);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to deactivate asset.");
    } finally {
      setSubmittingDeactivate(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center p-16 space-y-3">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="text-xs text-muted-foreground">Loading asset details from database...</p>
      </div>
    );
  }

  if (error || !asset) {
    return (
      <div className="p-8 text-center space-y-4">
        <div className="p-4 rounded-xl bg-destructive/10 text-destructive border border-destructive/20 inline-block max-w-md">
          <p className="font-semibold text-sm">{error || "Asset not found"}</p>
        </div>
        <div>
          <Link href="/fm/asset-management/registration">
            <Button variant="outline" size="sm">
              <ArrowLeft className="mr-2 h-4 w-4" /> Back to Asset Register
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const isVoided = asset.record_status === "voided" || Boolean(summary?.isVoided);
  const cost = summary ? summary.costValuation : Number(asset.cost_per_item || asset.acquisition_cost || 0);
  const accumDepreciation = isVoided ? 0 : summary ? summary.accumulatedDepreciation : Math.max(0, cost - Number(asset.projected_value || cost));
  const accumImpairment = isVoided ? 0 : summary ? summary.accumulatedImpairment : 0;
  const carryingAmount = isVoided ? 0 : summary ? summary.carryingAmount : Number(asset.projected_value || cost);
  const remainingMonths = isVoided
    ? 0
    : summary
    ? summary.remainingMonths
    : asset.life_months || asset.life_span * 12;

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      {/* Top Breadcrumb */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
        <Link
          href="/fm/asset-management/registration"
          className="inline-flex items-center gap-1.5 hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Asset Register
        </Link>
        <span>/</span>
        <span className="font-mono text-foreground">{asset.asset_tag}</span>
      </div>

      {/* Main Header with Real Asset Details & Status */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b pb-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-black font-serif tracking-tight text-foreground">
              {asset.item_name}
            </h1>
            <Badge variant="outline" className="text-xs font-semibold">
              {asset.condition}
            </Badge>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
              ⚡{" "}
              {isAssetDisposed
                ? "Disposed"
                : asset.record_status === "active"
                ? "Posted"
                : asset.record_status}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            {asset.classification_name} · Cost model (IAS 16.30) ·{" "}
            {getDepreciationMethodLabel(asset)} over{" "}
            {asset.life_months || asset.life_span * 12} months · Acquired on {formatDateOnly(asset.date_acquired)}
          </p>
        </div>

        {/* Header Action Buttons (completely hidden for voided assets) */}
        {isVoided ? (
          <Badge variant="destructive" className="text-xs font-semibold px-3 py-1">
            Voided · Read Only
          </Badge>
        ) : (
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={handleOpenTransfer}
            className="text-xs h-9 px-3"
          >
            <ArrowRightLeft className="mr-1.5 h-3.5 w-3.5" /> Transfer
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setActiveTab("events");
              setEventType("Impairment test / reversal");
            }}
            className="text-xs h-9 px-3"
          >
            <AlertTriangle className="mr-1.5 h-3.5 w-3.5" /> Impairment test
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setActiveTab("events");
              setEventType("Disposal / derecognition");
            }}
            className="text-xs h-9 px-3"
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Dispose
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setEditOpen(true)}
            className="text-xs h-9 px-3"
          >
            <SquarePen className="mr-1.5 h-3.5 w-3.5" /> Edit
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (!isAssetDeactivated) setDeactivateOpen(true);
            }}
            disabled={isAssetDeactivated}
            title={
              isAssetDisposed
                ? "Asset is already disposed"
                : isAssetDeactivated
                ? "Asset is already deactivated"
                : "Deactivate this asset"
            }
            className={
              isAssetDeactivated
                ? "text-xs h-9 px-3 text-muted-foreground border-border opacity-60 cursor-not-allowed"
                : "text-xs h-9 px-3 text-destructive hover:text-destructive border-destructive/20"
            }
          >
            <Ban className="mr-1.5 h-3.5 w-3.5" />
            {isAssetDisposed ? "Disposed" : isAssetDeactivated ? "Deactivated" : "Deactivate"}
          </Button>
        </div>
        )}
      </div>

      {/* KPI Cards Row from Database Values */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Cost / Valuation
          </span>
          <span className="text-base font-black font-mono text-foreground mt-1 block">
            {formatPHP(cost)}
          </span>
        </div>

        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Accum. Depreciation
          </span>
          <span className="text-base font-black font-mono text-foreground mt-1 block">
            {formatPHP(accumDepreciation)}
          </span>
        </div>

        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Accum. Impairment
          </span>
          <span className="text-base font-black font-mono text-foreground mt-1 block">
            {accumImpairment > 0 ? formatPHP(accumImpairment) : "—"}
          </span>
        </div>

        {/* Carrying Amount Highlight Card */}
        <div className="p-3.5 rounded-xl bg-primary text-primary-foreground border border-primary shadow-xs">
          <span className="text-[10px] font-bold text-primary-foreground/80 uppercase tracking-wider block">
            Carrying Amount
          </span>
          <span className="text-base font-black font-mono text-primary-foreground mt-1 block">
            {formatPHP(carryingAmount)}
          </span>
          {isVoided && (
            <span className="text-[10px] text-primary-foreground/75 block mt-0.5">
              Excluded from register totals
            </span>
          )}
        </div>

        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Revaluation Surplus
          </span>
          <span className="text-base font-black font-mono text-foreground mt-1 block">
            —
          </span>
        </div>

        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Status · Remaining Life
          </span>
          <span className="text-xs font-bold text-foreground mt-1.5 block">
            {isVoided
              ? "voided"
              : isAssetDisposed
              ? "Disposed"
              : asset.record_status === "active"
              ? "In use"
              : asset.record_status}{" "}
            · {isAssetDisposed ? "—" : `${remainingMonths} mo`}
          </span>
        </div>
      </div>

      {/* Asset Profile Box & Metadata Grid */}
      <div className="border rounded-xl p-4 sm:p-5 bg-card flex flex-col md:flex-row items-start gap-6">
        <div className="h-20 w-20 rounded-xl bg-muted/60 border flex items-center justify-center shrink-0 overflow-hidden">
          {asset.item_image ? (
            <Image
              src={`/api/fm/asset-management/registration/asset-image-view?id=${asset.item_image}`}
              alt={asset.item_name}
              width={80}
              height={80}
              className="h-full w-full object-cover"
              unoptimized
            />
          ) : (
            <span className="text-xl font-bold font-serif text-muted-foreground">
              {asset.item_name.slice(0, 2).toUpperCase()}
            </span>
          )}
        </div>

        {/* 4-column Metadata Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-y-3 gap-x-6 w-full text-xs">
          {/* Col 1 */}
          <div className="space-y-2">
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Asset Tag
              </span>
              <span className="font-mono font-bold">{asset.asset_tag}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Serial Number
              </span>
              <span className="font-mono">{asset.serial || "—"}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Assigned To
              </span>
              <span>{asset.assigned_to_name}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                RFID Tag
              </span>
              <span className="font-mono text-[11px] break-all">{asset.rfid_code || "—"}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Invoice / PO
              </span>
              <span className="font-mono">{asset.invoice_no || asset.po_no || "—"}</span>
            </div>
          </div>

          {/* Col 2 */}
          <div className="space-y-2">
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Item Type
              </span>
              <span>{asset.item_type_name}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Brand / Model
              </span>
              <span>
                {asset.brand || "—"} {asset.model ? `· ${asset.model}` : ""}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Location
              </span>
              <span>{asset.location || "—"}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Acquisition Cost
              </span>
              <span className="font-mono font-bold">{formatPHP(cost)}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Warranty Until
              </span>
              <span>{formatDateOnly(asset.warranty_until)}</span>
            </div>
          </div>

          {/* Col 3 */}
          <div className="space-y-2">
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Classification
              </span>
              <span>{asset.classification_name}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Security Tag
              </span>
              <span>{asset.security_tag || "Deactivated"}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Date Acquired
              </span>
              <span>{formatDateOnly(asset.date_acquired)}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Life Span
              </span>
              <span>{asset.life_span} years ({asset.life_months || asset.life_span * 12} mo)</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Residual Value
              </span>
              <span className="font-mono">{formatPHP(asset.residual_value)}</span>
            </div>
          </div>

          {/* Col 4 with Visual Barcode */}
          <div className="space-y-2">
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Barcode
              </span>
              <div className="mt-1">
                <div className="h-8 flex items-center gap-[2px] bg-background border px-2 rounded-xs w-fit">
                  {[4, 2, 5, 2, 6, 3, 2, 4, 3, 5, 2, 4, 2, 6, 3, 2, 4].map((w, idx) => (
                    <div
                      key={idx}
                      className="bg-foreground h-6"
                      style={{ width: `${w}px` }}
                    />
                  ))}
                </div>
                <span className="text-[10px] font-mono text-muted-foreground block mt-0.5">
                  {asset.barcode || asset.asset_tag}
                </span>
              </div>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Department
              </span>
              <span>{asset.department_name}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Available for Use
              </span>
              <span>{formatDateOnly(asset.available_for_use_date)}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Supplier
              </span>
              <span>{asset.supplier_name || "—"}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[10px] uppercase font-bold">
                Remarks
              </span>
              <span>{asset.remarks || "—"}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 7 Tabs Section */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full space-y-4">
        <div className="bg-card border rounded-2xl p-2 shadow-2xs overflow-x-auto">
          <TabsList className="bg-transparent h-auto p-0 flex flex-nowrap sm:flex-wrap items-center gap-2 justify-start w-max sm:w-full">
            <TabsTrigger
              value="schedule"
              className="rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Depreciation schedule
            </TabsTrigger>
            <TabsTrigger
              value="events"
              className="rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Events ({events.length})
            </TabsTrigger>
            <TabsTrigger
              value="custody"
              className="rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Custody history ({transfers.length > 0 ? transfers.length : 1})
            </TabsTrigger>
            <TabsTrigger
              value="maintenance"
              className="rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Maintenance ({maintenanceLogs.length})
            </TabsTrigger>
            <TabsTrigger
              value="journals"
              className="rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Journal entries ({journals.length})
            </TabsTrigger>
            <TabsTrigger
              value="history"
              className="rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              History ({auditLogs.length})
            </TabsTrigger>
            <TabsTrigger
              value="cost"
              className="rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Cost build-up ({costLines.length})
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab 1: Depreciation Schedule from asset_depreciation_postings */}
        <TabsContent value="schedule" className="space-y-3">
          <div className="border rounded-xl bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                  <tr>
                    <th className="py-2.5 px-3">PERIOD</th>
                    <th className="py-2.5 px-3">OPENING CA</th>
                    <th className="py-2.5 px-3">DEPRECIATION</th>
                    <th className="py-2.5 px-3">SURPLUS → RE</th>
                    <th className="py-2.5 px-3">EVENTS</th>
                    <th className="py-2.5 px-3">COST/VALUATION</th>
                    <th className="py-2.5 px-3">ACCUM. DEP.</th>
                    <th className="py-2.5 px-3">ACCUM. IMP.</th>
                    <th className="py-2.5 px-3">CLOSING CA</th>
                  </tr>
                </thead>
                <tbody className="divide-y font-mono">
                  {postings.length > 0 ? (
                    postings.map((p: DepreciationPostingRow, idx: number) => (
                      <tr key={p.id ?? idx} className="hover:bg-muted/20">
                        <td className="py-2.5 px-3 font-semibold text-foreground">{p.period}</td>
                        <td className="py-2.5 px-3">{formatPHP(p.carrying_amount_before)}</td>
                        <td className="py-2.5 px-3 font-bold text-foreground">{formatPHP(p.depreciation)}</td>
                        <td className="py-2.5 px-3 text-muted-foreground">{p.surplus_transfer ? formatPHP(p.surplus_transfer) : "—"}</td>
                        <td className="py-2.5 px-3 text-muted-foreground">—</td>
                        <td className="py-2.5 px-3">{formatPHP(p.cost_valuation ?? cost)}</td>
                        <td className="py-2.5 px-3">{formatPHP(p.accumulated_depreciation)}</td>
                        <td className="py-2.5 px-3 text-muted-foreground">{p.accumulated_impairment ? formatPHP(p.accumulated_impairment) : "—"}</td>
                        <td className="py-2.5 px-3 font-bold text-foreground">{formatPHP(p.carrying_amount_after)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-muted-foreground italic font-sans">
                        No depreciation postings recorded yet in asset_depreciation_postings.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Convention: mid-month &mdash; assets available on or before the 15th depreciate from that month; otherwise from the next month. Events are recognised after that month&apos;s depreciation. Changes in estimates apply prospectively from the following month (IAS 8.36).
          </p>
        </TabsContent>

        {/* Tab 2: Events from asset_events */}
        <TabsContent value="events" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 border rounded-xl p-4 bg-card">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
                Accounting Events History
              </h3>
              {events.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b font-semibold text-muted-foreground">
                      <tr>
                        <th className="py-2 px-2">DATE</th>
                        <th className="py-2 px-2">EVENT</th>
                        <th className="py-2 px-2">STATUS</th>
                        <th className="py-2 px-2">IMPACT</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y font-mono">
                      {events.map((ev: AccountingEventRow, idx: number) => (
                        <tr key={ev.id ?? idx}>
                          <td className="py-2 px-2 font-sans">{formatDateOnly(ev.event_date)}</td>
                          <td className="py-2 px-2 font-sans">{ev.event_type || "Event"}</td>
                          <td className="py-2 px-2 font-sans">
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-muted">
                              {ev.status || "Approved"}
                            </span>
                          </td>
                          <td className="py-2 px-2">{formatPHP(ev.impact)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground italic py-8 text-center">
                  No events yet in asset_events. Initial recognition is automatic.
                </p>
              )}
            </div>

            {/* Record an Event Form Panel (blocked & hidden for voided assets) */}
            {isVoided ? (
              <div className="lg:col-span-5 border rounded-xl p-5 bg-muted/20 flex flex-col items-center justify-center text-center space-y-2">
                <Ban className="h-6 w-6 text-destructive/70" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Event Recording Disabled
                </h3>
                <p className="text-xs text-muted-foreground max-w-xs">
                  This asset is voided and excluded from active accounting. New events cannot be submitted or approved.
                </p>
              </div>
            ) : (
            <div className="lg:col-span-5 border rounded-xl p-4 bg-card space-y-4">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Record an Event
                </h3>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Books closed through Oct 2026 — events must be dated in the open period.
                </p>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Event type
                  </label>
                  <Select
                    value={eventType}
                    onValueChange={(val) => {
                      setEventType(val);
                      setFvlcd("");
                      setViu("");
                      setRevisedLifeYears("");
                      setRevisedResidual("");
                    }}
                  >
                    <SelectTrigger className="w-full h-9 text-xs bg-background">
                      <SelectValue placeholder="Select event type..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Revaluation to fair value">Revaluation to fair value</SelectItem>
                      <SelectItem value="Impairment test / reversal">Impairment test / reversal</SelectItem>
                      <SelectItem value="Change in estimate (life / residual / method)">Change in estimate (life / residual / method)</SelectItem>
                      <SelectItem value="Subsequent expenditure">Subsequent expenditure</SelectItem>
                      <SelectItem value="Classify as held for sale">Classify as held for sale</SelectItem>
                      <SelectItem value="Disposal / derecognition">Disposal / derecognition</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Date
                  </label>
                  <Input
                    type="date"
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>

                {/* Dynamic fields based on eventType matching IAS 36 / IAS 16 rules */}
                {eventType === "Impairment test / reversal" && (
                  <>
                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                        Fair value less costs of disposal
                      </label>
                      <Input
                        type="number"
                        value={fvlcd}
                        onChange={(e) => setFvlcd(e.target.value)}
                        placeholder="₱0.00"
                        className="h-9 text-xs font-mono"
                      />
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                        Value in use (PV of cash flows)
                      </label>
                      <Input
                        type="number"
                        value={viu}
                        onChange={(e) => setViu(e.target.value)}
                        placeholder="₱0.00"
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  </>
                )}

                {eventType === "Revaluation to fair value" && (
                  <div>
                    <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                      New Fair Value
                    </label>
                    <Input
                      type="number"
                      value={fvlcd}
                      onChange={(e) => setFvlcd(e.target.value)}
                      placeholder="₱0.00"
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                )}

                {eventType === "Change in estimate (life / residual / method)" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                        Revised Life (Years)
                      </label>
                      <Input
                        type="number"
                        value={revisedLifeYears}
                        onChange={(e) => setRevisedLifeYears(e.target.value)}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                        Revised Residual Value
                      </label>
                      <Input
                        type="number"
                        value={revisedResidual}
                        onChange={(e) => setRevisedResidual(e.target.value)}
                        placeholder="₱0.00"
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  </div>
                )}

                {eventType === "Subsequent expenditure" && (
                  <div>
                    <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                      Expenditure Amount (Capitalised)
                    </label>
                    <Input
                      type="number"
                      value={fvlcd}
                      onChange={(e) => setFvlcd(e.target.value)}
                      placeholder="₱0.00"
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                )}

                {eventType === "Classify as held for sale" && (
                  <div>
                    <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                      Fair Value Less Costs to Sell (IFRS 5)
                    </label>
                    <Input
                      type="number"
                      value={fvlcd}
                      onChange={(e) => setFvlcd(e.target.value)}
                      placeholder="₱0.00"
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                )}

                {eventType === "Disposal / derecognition" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                        Proceeds of Sale
                      </label>
                      <Input
                        type="number"
                        value={fvlcd}
                        onChange={(e) => setFvlcd(e.target.value)}
                        placeholder="₱0.00"
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                        Disposal Cost
                      </label>
                      <Input
                        type="number"
                        value={viu}
                        onChange={(e) => setViu(e.target.value)}
                        placeholder="₱0.00"
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Note / basis
                  </label>
                  <Input
                    value={eventNote}
                    onChange={(e) => setEventNote(e.target.value)}
                    placeholder="e.g. appraiser, indicator, reason"
                    className="h-9 text-xs"
                  />
                </div>

                {eventType === "Impairment test / reversal" && (
                  <div className="p-3 bg-muted/40 rounded-lg border text-[11px] text-muted-foreground leading-relaxed">
                    Recoverable amount = higher of FVLCD and VIU (IAS 36.18). A loss is recognised if carrying amount exceeds it. A reversal is capped at the carrying amount the asset would have had with no impairment (IAS 36.117) — the engine computes that shadow amount automatically.
                  </div>
                )}

                <Button
                  onClick={handlePostEvent}
                  disabled={submittingEvent || Boolean(eventValidationError)}
                  className="w-full h-9 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-medium"
                >
                  {submittingEvent && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Post event
                </Button>
              </div>
            </div>
            )}
          </div>
        </TabsContent>

        {/* Tab 3: Custody History from asset_transfers */}
        <TabsContent value="custody" className="space-y-3">
          <div className="border rounded-xl bg-card overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3">EFFECTIVE DATE</th>
                  <th className="py-2.5 px-3">FROM</th>
                  <th className="py-2.5 px-3">TO</th>
                  <th className="py-2.5 px-3">CONDITION</th>
                  <th className="py-2.5 px-3">REASON</th>
                  <th className="py-2.5 px-3">RECORDED BY</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {transfers.length > 0 ? (
                  transfers.map((t: CustodyTransferRow, idx: number) => (
                    <tr key={t.id ?? idx}>
                      <td className="py-2.5 px-3">
                        <span className="font-medium text-foreground">{formatDateOnly(t.effective_date)}</span>
                        {idx === 0 && (
                          <span className="ml-1.5 px-1.5 py-0.5 text-[10px] bg-emerald-100 text-emerald-800 rounded font-semibold">
                            Current
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-muted-foreground">{t.from_department_name || "—"}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <span className="text-muted-foreground">→</span>
                          <div>
                            <div className="font-semibold text-foreground">{t.to_department_name || "—"}</div>
                            <div className="text-[11px] text-muted-foreground">{t.to_user_name || "Unassigned"}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-600 text-white">
                          {t.condition || "New"}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">{t.reason || "Custody movement"}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-foreground">{t.recorded_by_name || "Admin"}</div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-foreground">{formatDateOnly(asset.date_acquired)}</span>{" "}
                      <span className="px-1.5 py-0.5 text-[10px] bg-emerald-100 text-emerald-800 rounded font-semibold">
                        Current
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-muted-foreground">— new acquisition —</td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">→</span>
                        <div>
                          <div className="font-semibold text-foreground">{asset.department_name}</div>
                          <div className="text-[11px] text-muted-foreground">{asset.assigned_to_name}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-600 text-white">
                        {asset.condition || "New"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">Initial assignment on acquisition</td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-foreground">Property Officer</div>
                      <div className="text-[10px] text-muted-foreground">{formatDateOnly(asset.date_acquired)}, 09:00 AM</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Department, holder and location change only through a transfer, so every move is dated and attributable. Monthly depreciation is charged to the department holding the asset in that month.
          </p>
        </TabsContent>

        {/* Tab 4: Maintenance */}
        <TabsContent value="maintenance" className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 border rounded-xl bg-card">
              <span className="text-[10px] font-bold text-muted-foreground uppercase">
                Maintenance Records
              </span>
              <span className="text-sm font-black font-mono block mt-1">{maintenanceLogs.length}</span>
            </div>
            <div className="p-3 border rounded-xl bg-card">
              <span className="text-[10px] font-bold text-muted-foreground uppercase">
                Total Spend
              </span>
              <span className="text-sm font-black font-mono block mt-1">
                {formatPHP(maintenanceLogs.reduce((sum, m) => sum + Number(m.cost || 0), 0))}
              </span>
            </div>
            <div className="p-3 border rounded-xl bg-card">
              <span className="text-[10px] font-bold text-muted-foreground uppercase">
                Of Which Capitalised
              </span>
              <span className="text-sm font-black font-mono block mt-1">
                {formatPHP(
                  maintenanceLogs
                    .filter((m) => m.replaces_major_part)
                    .reduce((sum, m) => sum + Number(m.cost || 0), 0)
                )}
              </span>
            </div>
            <div className="p-3 border rounded-xl bg-card">
              <span className="text-[10px] font-bold text-muted-foreground uppercase">
                Next Service Due
              </span>
              <span className="text-sm font-black font-mono block mt-1">
                {maintenanceLogs.find((m) => m.next_service_due)?.next_service_due || "—"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 border rounded-xl p-4 bg-card">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
                Maintenance History
              </h3>
              {maintenanceLogs.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b font-semibold text-muted-foreground">
                      <tr>
                        <th className="py-2 px-2">DATE</th>
                        <th className="py-2 px-2">TYPE &amp; WORK</th>
                        <th className="py-2 px-2">TREATMENT</th>
                        <th className="py-2 px-2 text-right">COST</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {maintenanceLogs.map((m, idx) => (
                        <tr key={m.id ?? idx}>
                          <td className="py-2 px-2 font-mono whitespace-nowrap">{m.performed_date}</td>
                          <td className="py-2 px-2">
                            <div className="font-semibold text-foreground">{m.maintenance_type}</div>
                            <div className="text-[11px] text-muted-foreground">{m.description}</div>
                            {m.vendor && (
                              <div className="text-[10px] text-muted-foreground">Vendor: {m.vendor}</div>
                            )}
                          </td>
                          <td className="py-2 px-2">
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-muted">
                              {m.treatment || "Expense"}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-semibold">
                            {formatPHP(m.cost)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground italic py-8 text-center">
                  No maintenance recorded in maintenance_work_orders.
                </p>
              )}
            </div>

            <div className="lg:col-span-5 border rounded-xl p-4 bg-card space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                Log Maintenance
              </h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Date
                  </label>
                  <Input
                    type="date"
                    min={assetAcquiredDate || undefined}
                    value={maintDate}
                    onChange={(e) => setMaintDate(e.target.value)}
                    className="h-8 text-xs"
                  />
                  {assetAcquiredDate && maintDate && maintDate < assetAcquiredDate && (
                    <p className="text-[10px] text-destructive mt-0.5">
                      Cannot be before acquisition date ({assetAcquiredDate}).
                    </p>
                  )}
                </div>
                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Type
                  </label>
                  <SearchableSelect
                    value={maintType}
                    onValueChange={setMaintType}
                    placeholder="Select type..."
                    className="h-8 text-xs"
                    options={[
                      { value: "Preventive maintenance", label: "Preventive maintenance" },
                      { value: "Corrective repair", label: "Corrective repair" },
                      { value: "Inspection", label: "Inspection" },
                      { value: "Major overhaul", label: "Major overhaul" },
                      { value: "Upgrade", label: "Upgrade" },
                      { value: "Calibration", label: "Calibration" },
                    ]}
                  />
                </div>
              </div>

              <div className="text-xs">
                <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  Description <span className="text-destructive">*</span>
                </label>
                <Input
                  placeholder="e.g. Replaced spindle bearings (min 5 characters)"
                  value={maintDesc}
                  onChange={(e) => setMaintDesc(e.target.value)}
                  className="h-8 text-xs"
                />
                {maintDesc.trim().length > 0 && maintDesc.trim().length < 5 && (
                  <p className="text-[10px] text-destructive mt-0.5">
                    Enter at least 5 characters describing the work performed.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Vendor / technician
                  </label>
                  <Input
                    placeholder="In-house"
                    value={maintVendor}
                    onChange={(e) => setMaintVendor(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Cost (net of VAT)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    placeholder="₱0.00"
                    value={maintWarranty ? "0" : maintCost}
                    disabled={maintWarranty}
                    onChange={(e) => setMaintCost(e.target.value)}
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Downtime (days)
                  </label>
                  <Input
                    type="number"
                    value={maintDowntime}
                    onChange={(e) => setMaintDowntime(e.target.value)}
                    className="h-8 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                    Condition after
                  </label>
                  <SearchableSelect
                    value={maintConditionAfter}
                    onValueChange={setMaintConditionAfter}
                    options={[
                      { value: "New", label: "New" },
                      { value: "Good", label: "Good" },
                      { value: "Under Maintenance", label: "Under Maintenance" },
                      { value: "Poor", label: "Poor" },
                      { value: "Damaged", label: "Damaged" },
                      { value: "For repair", label: "For repair" },
                    ]}
                  />
                </div>
              </div>

              <div className="space-y-1 text-xs">
                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id="maintWarranty"
                    checked={maintWarranty}
                    disabled={!isWarrantyEligible}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setMaintWarranty(checked);
                      if (checked) {
                        setMaintCost("0");
                        setMaintCapitalize("no");
                      }
                    }}
                    className="rounded border-muted-foreground/30 accent-primary focus:ring-primary h-3.5 w-3.5 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                  <label
                    htmlFor="maintWarranty"
                    className={
                      isWarrantyEligible
                        ? "text-muted-foreground cursor-pointer"
                        : "text-muted-foreground/60 cursor-not-allowed"
                    }
                  >
                    Covered by warranty — no cost to the company
                  </label>
                </div>
                {!isWarrantyEligible && (
                  <p className="text-[10px] text-muted-foreground pl-5">
                    {assetWarrantyUntil
                      ? `Warranty expired on ${assetWarrantyUntil}.`
                      : "No Warranty Until date recorded on this asset."}
                  </p>
                )}
              </div>

              {(maintConditionAfter === "Poor" ||
                maintConditionAfter === "Damaged" ||
                maintConditionAfter === "For repair") && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[10px] text-amber-900">
                  Saving with <strong>{maintConditionAfter}</strong> condition will automatically
                  update the asset&apos;s condition and flag a Physical Condition impairment
                  indicator.
                </div>
              )}

              <div className="p-3 rounded-lg bg-muted/40 border space-y-2 text-xs">
                <p className="font-semibold text-foreground text-[11px]">
                  Does this work replace a major part, extend the useful life, or increase capacity?
                </p>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="cap"
                      checked={maintCapitalize === "no"}
                      onChange={() => setMaintCapitalize("no")}
                    />
                    <span>No — routine repair or servicing. Expense it (IAS 16.12).</span>
                  </label>
                  <label
                    className={`flex items-center gap-2 ${
                      maintWarranty ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                    }`}
                  >
                    <input
                      type="radio"
                      name="cap"
                      disabled={maintWarranty}
                      checked={maintCapitalize === "yes"}
                      onChange={() => setMaintCapitalize("yes")}
                    />
                    <span>Yes — add it to the asset&apos;s cost (IAS 16.13) and remove the replaced part.</span>
                  </label>
                </div>
                {maintWarranty && (
                  <p className="text-[10px] text-muted-foreground">
                    Warranty repairs have ₱0.00 cost and cannot be capitalised.
                  </p>
                )}
              </div>

              <div className="text-xs">
                <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  Next service due
                </label>
                <Input
                  type="date"
                  min={maintDate || assetAcquiredDate || undefined}
                  value={maintNextDue}
                  onChange={(e) => setMaintNextDue(e.target.value)}
                  className="h-8 text-xs font-mono"
                />
              </div>

              <Button
                onClick={handleSaveMaintenance}
                disabled={submittingMaint || Boolean(maintValidationError)}
                className="w-full h-9 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-medium"
              >
                {submittingMaint && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Save maintenance
              </Button>
            </div>
          </div>
        </TabsContent>

        {/* Tab 5: Journal entries from asset_journal_entries & lines */}
        <TabsContent value="journals" className="space-y-3">
          {asset.suppress_register_gl && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 dark:bg-blue-950/30 dark:border-blue-800 px-4 py-3 text-xs text-blue-900 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                {asset.primary_voucher_doc_no ? (
                  <span>
                    <strong>Acquisition recorded in Disbursement · {asset.primary_voucher_doc_no}</strong>{" "}
                    — Initial Dr PPE + Input VAT / Cr Cash or AP is posted exclusively in the Disbursement module.
                  </span>
                ) : (
                  <span>
                    <strong>Awaiting voucher</strong> — Initial acquisition GL entry is suppressed in the Asset Register until linked to a Posted Disbursement voucher.
                  </span>
                )}
              </div>
              <Badge variant="outline" className="text-[10px] border-blue-300 bg-background">
                PPE Subledger Only
              </Badge>
            </div>
          )}
          <div className="border rounded-xl bg-card overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3">DATE</th>
                  <th className="py-2.5 px-3">DESCRIPTION / BASIS</th>
                  <th className="py-2.5 px-3">ACCOUNT</th>
                  <th className="py-2.5 px-3 text-right">DEBIT</th>
                  <th className="py-2.5 px-3 text-right">CREDIT</th>
                </tr>
              </thead>
              <tbody className="divide-y font-mono">
                {journals.length > 0 ? (
                  journals.map((j: JournalEntryRow, idx: number) => (
                    <tr key={j.id ?? idx}>
                      <td className="py-2.5 px-3 align-top font-sans">{formatDateOnly(j.entry_date)}</td>
                      <td className="py-2.5 px-3 align-top font-sans">{j.description}</td>
                      <td className="py-2.5 px-3 align-top font-sans">{j.account_name}</td>
                      <td className="py-2.5 px-3 text-right align-top">{j.debit ? formatPHP(j.debit) : "—"}</td>
                      <td className="py-2.5 px-3 text-right align-top">{j.credit ? formatPHP(j.credit) : "—"}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-muted-foreground italic font-sans">
                      No posted journals recorded yet in asset_journal_entries.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* Tab 6: History from asset_audit_log */}
        <TabsContent value="history" className="space-y-3">
          <div className="border rounded-xl bg-card overflow-hidden">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3">WHEN</th>
                  <th className="py-2.5 px-3">USER</th>
                  <th className="py-2.5 px-3">ACTION</th>
                  <th className="py-2.5 px-3">DETAILS</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {auditLogs.length > 0 ? (
                  auditLogs.map((log: AuditLogRow, idx: number) => (
                    <tr key={log.id ?? idx}>
                      <td className="py-2.5 px-3 font-mono">{log.logged_at}</td>
                      <td className="py-2.5 px-3">{log.user_name}</td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-100 text-blue-800">
                          {log.action}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-muted-foreground">{log.details}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-muted-foreground italic">
                      No audit history recorded yet in asset_audit_log.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* Tab 7: Cost build-up from asset_cost_lines */}
        <TabsContent value="cost" className="space-y-4">
          <AssetVoucherLinksCard asset={asset} onRefresh={() => void loadData(false)} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="border rounded-xl bg-card overflow-hidden">
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                  <tr>
                    <th className="py-2.5 px-3">CAPITALISED ELEMENT</th>
                    <th className="py-2.5 px-3">BASIS</th>
                    <th className="py-2.5 px-3 text-right">AMOUNT</th>
                  </tr>
                </thead>
                <tbody className="divide-y font-mono">
                  {costLines.length > 0 ? (
                    costLines.map((line: CostLineRow, idx: number) => (
                      <tr key={line.id ?? idx}>
                        <td className="py-2.5 px-3 font-sans">{line.component_name || "Component"}</td>
                        <td className="py-2.5 px-3 text-muted-foreground font-sans">IAS 16</td>
                        <td className="py-2.5 px-3 text-right font-bold text-foreground">{formatPHP(line.amount)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td className="py-2.5 px-3 font-sans">Purchase price (invoice, net of VAT)</td>
                      <td className="py-2.5 px-3 text-muted-foreground font-sans">IAS 16.16(a)</td>
                      <td className="py-2.5 px-3 text-right font-bold text-foreground">{formatPHP(cost)}</td>
                    </tr>
                  )}
                  <tr className="bg-muted/20 font-sans font-bold">
                    <td className="py-2.5 px-3">Cost on initial recognition</td>
                    <td className="py-2.5 px-3"></td>
                    <td className="py-2.5 px-3 text-right font-mono">{formatPHP(cost)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="border rounded-xl p-4 bg-card space-y-4">
              <div>
                <span className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  Excluded from Cost
                </span>
                <span className="text-xs text-muted-foreground italic">None recorded.</span>
              </div>
              <div className="pt-2 border-t text-xs text-muted-foreground">
                <span className="font-bold text-foreground">Depreciation inputs:</span>{" "}
                {getDepreciationMethodLabel(asset)}, useful life {asset.life_months || asset.life_span * 12} months, residual {formatPHP(asset.residual_value)}
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* Transfer Dialog */}
      <Dialog open={transferOpen} onOpenChange={setTransferOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">
              Transfer {asset.asset_tag}
            </DialogTitle>
            <p className="text-xs text-muted-foreground">
              {asset.item_name} · currently {asset.department_name} / {asset.assigned_to_name}
            </p>
          </DialogHeader>

          <div className="space-y-3.5 py-2 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  Effective Date <span className="text-destructive">*</span>
                </label>
                <Input
                  type="date"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  To Department <span className="text-destructive">*</span>
                </label>
                <SearchableSelect
                  value={transferDept}
                  onValueChange={setTransferDept}
                  placeholder="Select department..."
                  className="h-9 text-xs"
                  options={departments.map((d) => ({
                    value: String(d.department_id),
                    label: d.department_name,
                  }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  To Person
                </label>
                <SearchableSelect
                  value={transferPerson}
                  onValueChange={setTransferPerson}
                  placeholder="Select person..."
                  className="h-9 text-xs"
                  options={[
                    { value: "unassigned", label: "Unassigned" },
                    ...users
                      .filter(
                        (u) =>
                          u.clearance_status !== "In clearance" &&
                          u.clearance_status !== "Cleared"
                      )
                      .map((u) => ({
                        value: String(u.user_id),
                        label: `${u.user_fname} ${u.user_lname}`.trim(),
                      })),
                  ]}
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  To Location
                </label>
                <Input
                  value={transferLocation}
                  onChange={(e) => setTransferLocation(e.target.value)}
                  placeholder="e.g. 2F Finance"
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  Condition on Handover
                </label>
                <SearchableSelect
                  value={transferCondition}
                  onValueChange={setTransferCondition}
                  placeholder="Select condition..."
                  className="h-9 text-xs"
                  options={[
                    { value: "New", label: "New" },
                    { value: "Good", label: "Good" },
                    { value: "Under Maintenance", label: "Under Maintenance" },
                    { value: "Poor", label: "Poor" },
                  ]}
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                  Reason <span className="text-destructive">*</span>
                </label>
                <Input
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  placeholder="e.g. Reassignment, new hire, return to stock"
                  className="h-9 text-xs"
                />
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={() => setTransferOpen(false)}
              className="h-9 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleRecordTransfer}
              disabled={submittingTransfer}
              className="h-9 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-medium"
            >
              {submittingTransfer && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Record Transfer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Deactivate Warning Guard */}
      <Dialog open={deactivateOpen} onOpenChange={setDeactivateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">
              Deactivate {asset.asset_tag}
            </DialogTitle>
            <p className="text-xs text-muted-foreground">
              {asset.item_name} · Not possible yet
            </p>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 space-y-1">
              <p className="font-semibold leading-relaxed">
                <span className="font-bold">{asset.asset_tag} is still on the books</span> with a carrying amount of {formatPHP(carryingAmount)} and posted depreciation. Deactivating it would make that value disappear without an accounting entry.
              </p>
            </div>

            <p className="text-muted-foreground leading-relaxed">
              Record how it left first — <strong className="text-foreground">Dispose</strong> (sold, scrapped, donated) or write it off through a physical count. Once it is derecognised (IAS 16.67), you can deactivate it to archive the record.
            </p>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeactivateOpen(false)}
              className="h-9 text-xs"
            >
              Cancel
            </Button>
            {postings.length === 0 ? (
              <Button
                type="button"
                variant="destructive"
                disabled={submittingDeactivate}
                onClick={handleConfirmDeactivate}
                className="h-9 text-xs font-medium"
              >
                {submittingDeactivate && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Confirm Deactivate
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => {
                  setDeactivateOpen(false);
                  setActiveTab("events");
                  setEventType("Disposal / derecognition");
                }}
                className="h-9 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-medium"
              >
                Go to Dispose
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Asset Modal */}
      <AssetEditModal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        asset={asset}
        onSuccess={() => loadData(false)}
        onLocalUpdate={(updated) =>
          setAsset((prev) => (prev ? { ...prev, ...updated } : prev))
        }
      />
    </div>
  );
}
