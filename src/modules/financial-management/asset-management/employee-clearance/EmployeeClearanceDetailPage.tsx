"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { format } from "date-fns";
import {
  ArrowLeft,
  Package,
  Loader2,
  CheckCircle2,
  Download,
  Printer,
  UserCheck,
  PlayCircle,
  Lock,
  RotateCcw,
  UserPlus,
  XCircle,
  PackageCheck,
  Clock,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import type {
  ClearanceActionCode,
  ClearanceAssetItem,
  ClearanceLookupCondition,
  ClearanceLookupDepartment,
  ClearanceLookupUser,
  EmployeeClearanceRecord,
  ProcessedClearanceLine,
} from "./types";
import {
  cancelClearance,
  fetchEmployeeClearances,
  issueClearance,
  processClearanceAction,
  recoverAssetAfterClearance,
  startClearance,
} from "./providers/fetchProvider";
import { SearchableSelect, type SearchableSelectOption } from "./components/SearchableSelect";
import { DualDateInput } from "../registration/components/DualDateInput";

const ClearancePdfPreviewModal = dynamic(
  () => import("./components/ClearancePdfPreviewModal"),
  { ssr: false }
);

const formatCurrency = (val?: number | null) => {
  if (val === null || val === undefined) return "—";
  return `₱${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const ACTION_OPTIONS: SearchableSelectOption[] = [
  { label: "Returned to stock", value: "RETURNED_TO_STOCK", subLabel: "Hold in department stockroom" },
  { label: "Reassigned to employee", value: "REASSIGNED", subLabel: "Transfer custody to another active staff member" },
  { label: "Not returned — lost", value: "LOST", subLabel: "Transfer to Unassigned + disposal write-off (IAS 16)" },
];

const CLEARANCE_REASON_OPTIONS: SearchableSelectOption[] = [
  { label: "Resignation", value: "Resignation" },
  { label: "End of Contract", value: "End of Contract" },
  { label: "Retirement", value: "Retirement" },
  { label: "Termination", value: "Termination" },
  { label: "Department Transfer", value: "Department Transfer" },
  { label: "Other", value: "Other" },
];

interface ItemActionState {
  conditionId: string;
  conditionName: string;
  action: ClearanceActionCode | "";
  holdDepartmentId: string;
  storageLocation: string;
  reassignedToUserId: string;
  amountCharged: string;
}

export default function EmployeeClearanceDetailPage({ employeeId }: { employeeId: string }) {
  const [record, setRecord] = useState<EmployeeClearanceRecord | null>(null);
  const [departments, setDepartments] = useState<ClearanceLookupDepartment[]>([]);
  const [conditions, setConditions] = useState<ClearanceLookupCondition[]>([]);
  const [activeUsers, setActiveUsers] = useState<ClearanceLookupUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);

  // Start clearance modal state (Clearance Date initialized blank for deliberate entry)
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [startClearanceDate, setStartClearanceDate] = useState<Date | null>(null);
  const [startReason, setStartReason] = useState("");
  const [startOtherDetails, setStartOtherDetails] = useState("");
  const [startingClearance, setStartingClearance] = useState(false);

  // Exception 1: Cancel clearance (resignation withdrawn while In clearance)
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancellingClearance, setCancellingClearance] = useState(false);

  // Exception 2: Recover lost asset after clearance
  const [recoverTargetLine, setRecoverTargetLine] = useState<ProcessedClearanceLine | null>(null);
  const [recoverDeptId, setRecoverDeptId] = useState("");
  const [recoverLocation, setRecoverLocation] = useState("");
  const [recoverConditionId, setRecoverConditionId] = useState("");
  const [recoverReason, setRecoverReason] = useState("");
  const [recovering, setRecovering] = useState(false);

  // State per asset item (action & holding dept initialized blank)
  const [itemStates, setItemStates] = useState<Record<number, ItemActionState>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetchEmployeeClearances(employeeId);
      const deptList = res.departments || [];
      const condList = res.conditions || [];
      const userList = res.activeUsers || [];

      setDepartments(deptList);
      setConditions(condList);
      setActiveUsers(userList);

      const found =
        res.employees.find(
          (e: EmployeeClearanceRecord) => String(e.employee_id) === String(employeeId)
        ) ||
        res.employees.find(
          (e: EmployeeClearanceRecord) =>
            e.clearance_request_id !== null &&
            e.clearance_request_id !== undefined &&
            String(e.clearance_request_id) === String(employeeId)
        );
      if (found) {
        setRecord(found);
        const initialStates: Record<number, ItemActionState> = {};
        found.assets.forEach((a: ClearanceAssetItem) => {
          const matchedCond =
            condList.find((c) => c.id === a.condition_id) ||
            condList.find((c) => c.condition_name.toLowerCase() === (a.condition || "").toLowerCase());

          initialStates[a.id] = {
            conditionId: matchedCond ? String(matchedCond.id) : "",
            conditionName: matchedCond?.condition_name || a.condition || "",
            action: "",
            holdDepartmentId: "",
            storageLocation: "",
            reassignedToUserId: "",
            amountCharged: "",
          };
        });
        setItemStates(initialStates);
      } else {
        setRecord(null);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load employee clearance";
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    load();
  }, [load]);

  const defaultAdminDepartmentId = useMemo(() => {
    const adminDept = departments.find((d) =>
      d.department_name.toLowerCase().includes("admin")
    );
    return adminDept
      ? String(adminDept.department_id)
      : departments[0]
      ? String(departments[0].department_id)
      : "";
  }, [departments]);

  const holdDepartmentOptions: SearchableSelectOption[] = useMemo(
    () =>
      departments.map((d) => ({
        label: `Hold in: ${d.department_name}`,
        value: String(d.department_id),
      })),
    [departments]
  );

  const plainDepartmentOptions: SearchableSelectOption[] = useMemo(
    () =>
      departments.map((d) => ({
        label: d.department_name,
        value: String(d.department_id),
      })),
    [departments]
  );

  const conditionOptions: SearchableSelectOption[] = useMemo(
    () =>
      conditions.map((c) => ({
        label: c.condition_name,
        value: String(c.id),
      })),
    [conditions]
  );

  // PDF §16: Active employees only (never employees In clearance or Cleared)
  const reassignmentOptions: SearchableSelectOption[] = useMemo(
    () =>
      activeUsers
        .filter((u) => String(u.user_id) !== String(employeeId))
        .map((u) => ({
          label: u.user_name,
          value: String(u.user_id),
          subLabel: u.department_name,
        })),
    [activeUsers, employeeId]
  );

  const updateItemState = (assetId: number, updates: Partial<ItemActionState>) => {
    setItemStates((prev) => ({
      ...prev,
      [assetId]: {
        ...prev[assetId],
        ...updates,
      },
    }));
  };

  const handleStartModalOpenChange = (nextOpen: boolean) => {
    setStartModalOpen(nextOpen);
    if (!nextOpen) {
      setStartClearanceDate(null);
      setStartReason("");
      setStartOtherDetails("");
    }
  };

  const handleStartClearance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!record) return;
    if (!startClearanceDate) {
      toast.error("Please enter or select the Clearance Date.");
      return;
    }
    if (!startReason.trim()) {
      toast.error("Please select a clearance reason.");
      return;
    }
    const finalReason =
      startReason === "Other" && startOtherDetails.trim()
        ? `Other — ${startOtherDetails.trim()}`
        : startReason.trim();
    setStartingClearance(true);
    try {
      await startClearance({
        employeeId: record.employee_id,
        lastDay: format(startClearanceDate, "yyyy-MM-dd"),
        reason: finalReason,
      });
      toast.success(`Clearance started for ${record.employee_name}.`);
      handleStartModalOpenChange(false);
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to start clearance.");
    } finally {
      setStartingClearance(false);
    }
  };

  const isClearanceInitiated = Boolean(
    record && record.status === "In clearance" && record.clearance_request_id
  );

  const handleProcessAll = async () => {
    if (!record || record.assets.length === 0) return;
    if (!isClearanceInitiated) {
      toast.error("Please click 'Start clearance' and record the Clearance Date first.");
      return;
    }

    // Validate all rows before sending to DB
    for (const asset of record.assets) {
      const state = itemStates[asset.id];
      if (!state || !state.action) {
        toast.error(`Please select a clearance action for ${asset.item_name || asset.asset_tag}.`);
        return;
      }
      if (state.action === "RETURNED_TO_STOCK" && !state.holdDepartmentId) {
        toast.error(`Please select a holding department for ${asset.item_name || asset.asset_tag}.`);
        return;
      }
      if (state.action === "REASSIGNED" && !state.reassignedToUserId) {
        toast.error(`Please select an active employee to reassign ${asset.item_name || asset.asset_tag}.`);
        return;
      }
      if (state.action === "LOST" && state.amountCharged && Number(state.amountCharged) < 0) {
        toast.error(`Amount charged for ${asset.item_name || asset.asset_tag} cannot be negative.`);
        return;
      }
    }

    setSubmitting(true);
    try {
      let processedCount = 0;
      for (const asset of record.assets) {
        const state = itemStates[asset.id];
        if (!state || !state.action) continue;

        let toDepartmentId: number | null = null;
        let toUserId: number | null = null;

        if (state.action === "RETURNED_TO_STOCK") {
          toDepartmentId = Number(state.holdDepartmentId);
        } else if (state.action === "REASSIGNED") {
          toUserId = Number(state.reassignedToUserId);
          const targetUser = activeUsers.find((u) => u.user_id === toUserId);
          toDepartmentId = targetUser?.department_id ?? asset.department_id ?? null;
        } else if (state.action === "LOST") {
          toDepartmentId = asset.department_id ?? departments[0]?.department_id ?? 1;
        }

        await processClearanceAction({
          employeeId: record.employee_id,
          clearanceRequestId: record.clearance_request_id ?? null,
          assetId: asset.id,
          action: state.action,
          conditionId: state.conditionId ? Number(state.conditionId) : null,
          conditionName: state.conditionName || asset.condition || "Good",
          toDepartmentId,
          toUserId,
          toLocation: state.storageLocation.trim() || undefined,
          amountCharged:
            state.action === "LOST" && state.amountCharged.trim() !== ""
              ? Number(state.amountCharged)
              : 0,
          reason: `Employee clearance for ${record.employee_name}`,
        });
        processedCount++;
      }

      toast.success(`Saved ${processedCount} clearance action(s) to database.`);
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to process clearance items.");
      await load();
    } finally {
      setSubmitting(false);
    }
  };

  const handleIssueClearance = async () => {
    if (!record) return;
    setIssuing(true);
    try {
      await issueClearance({
        employeeId: record.employee_id,
        clearanceRequestId: record.clearance_request_id ?? null,
      });
      toast.success(`Clearance issued! ${record.employee_name} is now Cleared.`);
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to issue clearance.");
    } finally {
      setIssuing(false);
    }
  };

  const handleCancelClearance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!record) return;
    if (!cancelReason.trim()) {
      toast.error("Please enter a reason for cancelling clearance.");
      return;
    }
    setCancellingClearance(true);
    try {
      await cancelClearance({
        employeeId: record.employee_id,
        clearanceRequestId: record.clearance_request_id ?? null,
        reason: cancelReason.trim(),
      });
      toast.success(`Clearance cancelled. ${record.employee_name} is Active again.`);
      setCancelModalOpen(false);
      setCancelReason("");
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to cancel clearance.");
    } finally {
      setCancellingClearance(false);
    }
  };

  const handleOpenRecoverModal = (line: ProcessedClearanceLine) => {
    setRecoverTargetLine(line);
    setRecoverDeptId(defaultAdminDepartmentId);
    setRecoverLocation("");
    setRecoverConditionId(
      line.condition_id
        ? String(line.condition_id)
        : conditions[0]
        ? String(conditions[0].id)
        : ""
    );
    setRecoverReason(
      `Recovered from ${record?.employee_name || "cleared employee"} after clearance`
    );
  };

  const handleRecoverAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!record || !recoverTargetLine) return;
    if (!recoverDeptId) {
      toast.error("Please select the receiving department.");
      return;
    }
    if (!recoverReason.trim()) {
      toast.error("Please provide a transfer reason.");
      return;
    }
    setRecovering(true);
    try {
      const condObj = conditions.find((c) => String(c.id) === recoverConditionId);
      await recoverAssetAfterClearance({
        employeeId: record.employee_id,
        assetId: recoverTargetLine.asset_id,
        toDepartmentId: Number(recoverDeptId),
        toLocation: recoverLocation.trim() || undefined,
        conditionId: recoverConditionId ? Number(recoverConditionId) : null,
        conditionName: condObj?.condition_name || "Good",
        reason: recoverReason.trim(),
      });
      toast.success(
        `${recoverTargetLine.asset_tag} recovered and transferred as Unassigned. Closed clearance was not reopened.`
      );
      setRecoverTargetLine(null);
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to recover asset.");
    } finally {
      setRecovering(false);
    }
  };

  // PDF §19: CSV export (UTF-8 with BOM, 4 header lines)
  const handleExportCsv = () => {
    if (!record) return;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows: string[] = [
      esc(`Employee Clearance Record — ${record.employee_name}`),
      esc(
        `Department: ${record.department_name} | Status: ${record.status} | Clearance Date: ${
          record.last_day || "—"
        }`
      ),
      esc("Asset Management System"),
      "",
      [
        "Asset Tag",
        "Item Name",
        "Condition",
        "Action",
        "To Department",
        "To Holder",
        "Location",
        "Amount Charged (PHP)",
        "Processed At",
        "Remarks",
      ]
        .map(esc)
        .join(","),
    ];

    record.processed_lines.forEach((line) => {
      rows.push(
        [
          line.asset_tag,
          line.item_name,
          line.condition_name,
          line.action_label,
          line.to_department_name,
          line.to_user_name,
          line.to_location || "",
          line.amount_charged !== null ? line.amount_charged.toFixed(2) : "",
          line.processed_at || "",
          line.remarks || "",
        ]
          .map(esc)
          .join(",")
      );
    });

    const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clearance-${record.employee_name.toLowerCase().replace(/\s+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="p-6 md:p-8 space-y-6 max-w-[1200px] mx-auto min-h-screen">
        <Skeleton className="h-4 w-44" />
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-3.5 w-40" />
          </div>
          <Skeleton className="h-9 w-36 rounded-md" />
        </div>
        <div className="bg-card border rounded-xl p-5 space-y-3 shadow-2xs">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-md" />
          ))}
        </div>
      </div>
    );
  }

  if (!record) {
    return (
      <div className="p-8 text-center space-y-4">
        <p className="text-sm font-semibold text-destructive">
          {loadError || "Employee clearance record not found."}
        </p>
        <div className="flex items-center justify-center gap-2">
          {loadError ? (
            <Button variant="default" size="sm" onClick={() => void load()}>
              <RotateCcw className="mr-2 h-4 w-4" /> Retry
            </Button>
          ) : null}
          <Link href="/fm/asset-management/employee-clearance">
            <Button variant="outline" size="sm">
              <ArrowLeft className="mr-2 h-4 w-4" /> Back to Employee clearance
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-[1200px] mx-auto min-h-screen">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Link
          href="/fm/asset-management/employee-clearance"
          className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Employee clearance
        </Link>
        <span>/</span>
        <span className="text-foreground font-medium">{record.employee_name}</span>
      </div>

      {/* Main Employee Title, Status Badge, and Lifecycle Action Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
              {record.employee_name}
            </h1>
            {record.status === "In clearance" && (
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                In clearance
              </span>
            )}
            {record.status === "Cleared" && (
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                Cleared
              </span>
            )}
            {record.status === "Active" && (
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30">
                Active
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {record.department_name}
            {record.last_day ? ` • Clearance Date: ${record.last_day}` : ""}
            {record.clearance_reason ? ` • ${record.clearance_reason}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {record.status === "Active" && (
            <Button
              size="sm"
              onClick={() => handleStartModalOpenChange(true)}
              className="bg-amber-600 hover:bg-amber-700 text-white text-xs h-9"
            >
              <PlayCircle className="h-4 w-4 mr-1.5" />
              Start clearance
            </Button>
          )}

          {record.status === "In clearance" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCancelReason("");
                setCancelModalOpen(true);
              }}
              className="text-xs h-9 text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
            >
              <XCircle className="h-3.5 w-3.5 mr-1.5" />
              Cancel clearance
            </Button>
          )}

          {record.status === "In clearance" && record.assets.length === 0 && (
            <Button
              size="sm"
              onClick={handleIssueClearance}
              disabled={
                issuing ||
                (record.pending_approvals_count ?? 0) > 0 ||
                (record.rejected_approvals_count ?? 0) > 0
              }
              title={
                (record.pending_approvals_count ?? 0) > 0
                  ? `${record.pending_approvals_count} write-off disposition(s) still pending approval`
                  : (record.rejected_approvals_count ?? 0) > 0
                  ? `${record.rejected_approvals_count} disposition(s) rejected — must be resolved first`
                  : undefined
              }
              className="bg-primary hover:bg-primary/90 text-primary-foreground text-xs h-9"
            >
              {issuing ? (
                <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
              ) : (
                <UserCheck className="h-4 w-4 mr-1.5" />
              )}
              Issue clearance
            </Button>
          )}

          {(record.status === "In clearance" ||
            record.status === "Cleared" ||
            record.processed_lines.length > 0) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPdfPreviewOpen(true)}
              className="text-xs h-9"
            >
              <Printer className="h-3.5 w-3.5 mr-1.5" />
              Export PDF / Print Clearance
            </Button>
          )}

          {(record.processed_lines.length > 0 || record.status === "Cleared") && (
            <Button variant="outline" size="sm" onClick={handleExportCsv} className="text-xs h-9">
              <Download className="h-3.5 w-3.5 mr-1.5" />
              Export CSV
            </Button>
          )}
        </div>
      </div>

      {/* Reactivation Notice for Rehired Employees */}
      {record.status === "Active" && record.latest_reactivation && (
        <div
          role="status"
          className="flex items-center gap-2.5 px-4 py-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200 text-xs"
        >
          <UserPlus className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <span>
            Reactivated on <strong>{record.latest_reactivation.effective_date || "—"}</strong> under{" "}
            <strong>{record.latest_reactivation.department_name}</strong> ({record.latest_reactivation.reason}).
            Prior clearance records remain intact below.
          </span>
        </div>
      )}

      {/* Pending / Rejected Write-Off Approval Blocker Notice */}
      {record.status === "In clearance" &&
        ((record.pending_approvals_count ?? 0) > 0 ||
          (record.rejected_approvals_count ?? 0) > 0) && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200 text-xs"
          >
            <div className="flex items-center gap-2.5">
              <Clock className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <span>
                {(record.pending_approvals_count ?? 0) > 0 ? (
                  <>
                    <strong>{record.pending_approvals_count}</strong> asset write-off
                    disposition(s) are still <strong>Pending approval</strong>.{" "}
                    <strong>Issue clearance</strong> remains disabled until all dispositions are
                    approved.
                  </>
                ) : (
                  <>
                    <strong>{record.rejected_approvals_count}</strong> asset disposition(s) were{" "}
                    <strong>Rejected</strong> and must be resolved before issuing clearance.
                  </>
                )}
              </span>
            </div>
            <Link
              href="/fm/asset-management/approvals"
              className="font-semibold underline underline-offset-2 hover:text-amber-950 dark:hover:text-amber-100 shrink-0"
            >
              Go to Approvals →
            </Link>
          </div>
        )}

      {/* Lock Notice when Clearance has not been initiated yet */}
      {!isClearanceInitiated && record.assets.length > 0 && record.status === "Active" && (
        <div
          role="status"
          className="flex items-center gap-2.5 px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs"
        >
          <Lock className="h-4 w-4 shrink-0 text-amber-700" />
          <span>
            Asset clearance actions are locked while this employee is <strong>Active</strong>. Click{" "}
            <strong>Start clearance</strong> and record the required <strong>Clearance Date</strong>{" "}
            before processing items.
          </span>
        </div>
      )}

      {/* Main Asset Clearance Table (Assets currently held) */}
      <div className="bg-card border rounded-xl shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b font-semibold text-muted-foreground bg-muted/40">
              <tr>
                <th className="py-3 px-4">Asset held</th>
                <th className="py-3 px-4 text-right">Carrying amount</th>
                <th className="py-3 px-4 w-[170px]">Condition</th>
                <th className="py-3 px-4 w-[420px]">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {record.assets.length > 0 ? (
                record.assets.map((asset: ClearanceAssetItem) => {
                  const state = itemStates[asset.id] || {
                    conditionId: "",
                    conditionName: asset.condition || "",
                    action: "" as ClearanceActionCode | "",
                    holdDepartmentId: "",
                    storageLocation: "",
                    reassignedToUserId: "",
                    amountCharged: "",
                  };

                  return (
                    <tr key={asset.id} className="hover:bg-muted/15 transition-colors align-top">
                      {/* Col 1: Static Full Asset Name + Asset Tag (no cross-module link) */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-start gap-2.5">
                          <div className="h-7 w-7 rounded-md bg-muted/70 flex items-center justify-center shrink-0 mt-0.5">
                            <Package className="h-4 w-4 text-muted-foreground" />
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-foreground">
                                {asset.item_name || "Unnamed Asset"}
                              </span>
                              <span className="text-muted-foreground">&mdash;</span>
                              <span className="font-mono font-semibold text-muted-foreground">
                                {asset.asset_tag}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                              RFID {asset.rfid_code || "—"}
                              {asset.serial ? ` · S/N ${asset.serial}` : ""}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Col 2: Carrying Amount */}
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-foreground">
                        {formatCurrency(asset.carrying_amount)}
                      </td>

                      {/* Col 3: Live Condition Searchable Select */}
                      <td className="py-3.5 px-4">
                        <SearchableSelect
                          options={conditionOptions}
                          value={state.conditionId}
                          onChange={(val) => {
                            const found = conditions.find((c) => String(c.id) === val);
                            updateItemState(asset.id, {
                              conditionId: val,
                              conditionName: found?.condition_name || state.conditionName,
                            });
                          }}
                          placeholder="Select condition..."
                          searchPlaceholder="Search condition..."
                          disabled={!isClearanceInitiated}
                          className="w-36 h-8"
                        />
                      </td>

                      {/* Col 4: Action & Sub-options */}
                      <td className="py-3.5 px-4 space-y-2">
                        <SearchableSelect
                          options={ACTION_OPTIONS}
                          value={state.action}
                          onChange={(val) => {
                            const nextAction = val as ClearanceActionCode;
                            updateItemState(asset.id, {
                              action: nextAction,
                              holdDepartmentId:
                                nextAction === "RETURNED_TO_STOCK" && !state.holdDepartmentId
                                  ? defaultAdminDepartmentId
                                  : state.holdDepartmentId,
                            });
                          }}
                          placeholder="Select action..."
                          searchPlaceholder="Search action..."
                          disabled={!isClearanceInitiated}
                          className="w-full h-8 border-primary/40 focus:ring-primary"
                        />

                        {/* Sub-inputs when Returned to Stock */}
                        {state.action === "RETURNED_TO_STOCK" && (
                          <div className="space-y-1.5 pt-0.5">
                            <SearchableSelect
                              options={holdDepartmentOptions}
                              value={state.holdDepartmentId}
                              onChange={(val) =>
                                updateItemState(asset.id, { holdDepartmentId: val })
                              }
                              placeholder="Select holding department..."
                              searchPlaceholder="Search hold department..."
                              disabled={!isClearanceInitiated}
                              className="w-full h-8"
                            />

                            <Input
                              placeholder="Storage location, e.g. Admin stockroom"
                              value={state.storageLocation}
                              onChange={(e) =>
                                updateItemState(asset.id, { storageLocation: e.target.value })
                              }
                              disabled={!isClearanceInitiated}
                              className="h-8 text-xs bg-background"
                            />
                          </div>
                        )}

                        {/* Sub-inputs when Reassigned (Active employees only) */}
                        {state.action === "REASSIGNED" && (
                          <div className="space-y-1.5 pt-0.5">
                            <SearchableSelect
                              options={reassignmentOptions}
                              value={state.reassignedToUserId}
                              onChange={(val) =>
                                updateItemState(asset.id, { reassignedToUserId: val })
                              }
                              placeholder="Select active employee..."
                              searchPlaceholder="Search by name or department..."
                              disabled={!isClearanceInitiated}
                              className="w-full h-8"
                            />
                          </div>
                        )}

                        {/* Sub-inputs when Lost: optional amount charged to employee */}
                        {state.action === "LOST" && (
                          <div className="space-y-1.5 pt-0.5">
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="Amount charged to employee (₱, optional — defaults to 0)"
                              value={state.amountCharged}
                              onChange={(e) =>
                                updateItemState(asset.id, { amountCharged: e.target.value })
                              }
                              disabled={!isClearanceInitiated}
                              className="h-8 text-xs font-mono bg-background"
                            />
                            <p className="text-[11px] text-destructive italic">
                              Transfers to Unassigned and posts a disposal write-off (proceeds =
                              amount charged), subject to approval.
                            </p>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-muted-foreground italic">
                    No active assets held by this employee.
                    {record.status === "In clearance"
                      ? (record.pending_approvals_count ?? 0) > 0
                        ? " Awaiting approval of pending write-off disposition(s) before clearance can be issued."
                        : ' Click "Issue clearance" above to finalize.'
                      : ""}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Footer Actions */}
      {record.assets.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
          <p className="text-[11px] text-muted-foreground italic">
            &quot;Lost&quot; posts a write-off (proceeds = amount charged to the employee), subject
            to approval.
          </p>

          <Button
            onClick={handleProcessAll}
            disabled={!isClearanceInitiated || submitting || record.assets.length === 0}
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium px-5 h-9 text-xs"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
            ) : (
              <CheckCircle2 className="h-4 w-4 mr-1.5" />
            )}
            Process {record.assets.length} item(s)
          </Button>
        </div>
      )}

      {/* Processed Clearance Lines History (from asset_clearance_lines) */}
      {record.processed_lines.length > 0 && (
        <div className="space-y-2 pt-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Processed Clearance Items ({record.processed_lines.length})
          </h2>
          <div className="bg-card border rounded-xl shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b font-semibold text-muted-foreground bg-muted/40">
                  <tr>
                    <th className="py-2.5 px-4">Asset</th>
                    <th className="py-2.5 px-4">Condition</th>
                    <th className="py-2.5 px-4">Action</th>
                    <th className="py-2.5 px-4">Destination</th>
                    <th className="py-2.5 px-4 text-right">Amount Charged</th>
                    <th className="py-2.5 px-4">Approval Status</th>
                    <th className="py-2.5 px-4">Processed At</th>
                    {record.status === "Cleared" && (
                      <th className="py-2.5 px-4 text-right">Recovery</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {record.processed_lines.map((line) => (
                    <tr key={line.id} className="hover:bg-muted/15">
                      <td className="py-2.5 px-4">
                        <span className="font-semibold text-foreground">
                          {line.item_name || "Unnamed Asset"}
                        </span>
                        <span className="text-muted-foreground"> &mdash; </span>
                        <span className="font-mono font-semibold text-muted-foreground">
                          {line.asset_tag}
                        </span>
                      </td>
                      <td className="py-2.5 px-4">{line.condition_name}</td>
                      <td className="py-2.5 px-4 font-medium">{line.action_label}</td>
                      <td className="py-2.5 px-4 text-muted-foreground">
                        {line.to_department_name}
                        {line.to_user_name !== "Unassigned" ? ` · ${line.to_user_name}` : ""}
                        {line.to_location ? ` (${line.to_location})` : ""}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono">
                        {line.amount_charged !== null ? formatCurrency(line.amount_charged) : "—"}
                      </td>
                      <td className="py-2.5 px-4">
                        {line.approval_status === "Pending approval" ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                            <Clock className="h-3 w-3" />
                            Pending approval
                          </span>
                        ) : line.approval_status === "Approved" ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            <CheckCircle2 className="h-3 w-3" />
                            Approved
                          </span>
                        ) : line.approval_status === "Rejected" ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-100 text-red-800 border border-red-200">
                            <AlertTriangle className="h-3 w-3" />
                            Rejected
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-muted-foreground">
                        {line.processed_at ? line.processed_at.split("T")[0] : "—"}
                      </td>
                      {record.status === "Cleared" && (
                        <td className="py-2.5 px-4 text-right">
                          {line.action_code === "LOST" ? (
                            line.is_recovered ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                <PackageCheck className="h-3 w-3" />
                                Recovered
                              </span>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleOpenRecoverModal(line)}
                                className="h-7 px-2.5 text-[11px] gap-1"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Recover asset
                              </Button>
                            )
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Intact Prior Clearance Records (for Rehired / Reactivated employees) */}
      {record.prior_clearances && record.prior_clearances.length > 0 && (
        <div className="space-y-3 pt-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Prior Clearance Records ({record.prior_clearances.length})
          </h2>
          {record.prior_clearances.map((prior) => (
            <div
              key={prior.clearance_request_id}
              className="bg-card border rounded-xl shadow-2xs overflow-hidden"
            >
              <div className="px-4 py-2.5 bg-muted/30 border-b flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                    Cleared (Closed)
                  </span>
                  <span className="font-mono text-muted-foreground">
                    Request #{prior.clearance_request_id}
                  </span>
                </div>
                <span className="text-muted-foreground">
                  Last day: {prior.last_day || "—"}
                  {prior.reason ? ` · ${prior.reason}` : ""}
                  {prior.cleared_at ? ` · Cleared ${prior.cleared_at.split("T")[0]}` : ""}
                </span>
              </div>
              {prior.processed_lines.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b font-semibold text-muted-foreground bg-muted/20">
                      <tr>
                        <th className="py-2 px-4">Asset</th>
                        <th className="py-2 px-4">Condition</th>
                        <th className="py-2 px-4">Action</th>
                        <th className="py-2 px-4">Destination</th>
                        <th className="py-2 px-4 text-right">Amount Charged</th>
                        <th className="py-2 px-4 text-right">Recovery</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {prior.processed_lines.map((line) => (
                        <tr key={line.id}>
                          <td className="py-2 px-4">
                            <span className="font-semibold text-foreground">{line.item_name}</span>
                            <span className="text-muted-foreground"> — </span>
                            <span className="font-mono text-muted-foreground">{line.asset_tag}</span>
                          </td>
                          <td className="py-2 px-4">{line.condition_name}</td>
                          <td className="py-2 px-4 font-medium">{line.action_label}</td>
                          <td className="py-2 px-4 text-muted-foreground">
                            {line.to_department_name}
                            {line.to_user_name !== "Unassigned" ? ` · ${line.to_user_name}` : ""}
                          </td>
                          <td className="py-2 px-4 text-right font-mono">
                            {line.amount_charged !== null ? formatCurrency(line.amount_charged) : "—"}
                          </td>
                          <td className="py-2 px-4 text-right">
                            {line.action_code === "LOST" ? (
                              line.is_recovered ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  <PackageCheck className="h-3 w-3" />
                                  Recovered
                                </span>
                              ) : (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleOpenRecoverModal(line)}
                                  className="h-7 px-2.5 text-[11px] gap-1"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Recover asset
                                </Button>
                              )
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-4 py-3 text-xs text-muted-foreground italic">
                  Cleared with zero assets held.
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Start Clearance Dialog */}
      <Dialog open={startModalOpen} onOpenChange={handleStartModalOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">
              Start clearance — {record.employee_name}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Record the Clearance Date and reason. Once in clearance, this employee can no longer
              be assigned new assets and item clearance actions will be unlocked.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleStartClearance} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Clearance Date (Last working day) <span className="text-destructive">*</span>
              </label>
              <DualDateInput
                value={startClearanceDate}
                onChange={(d) => setStartClearanceDate(d ?? null)}
                placeholder="mm/dd/yyyy"
                nullable
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Reason <span className="text-destructive">*</span>
              </label>
              <SearchableSelect
                options={CLEARANCE_REASON_OPTIONS}
                value={startReason}
                onChange={(val) => {
                  setStartReason(val);
                  if (val !== "Other") setStartOtherDetails("");
                }}
                placeholder="Select clearance reason..."
                searchPlaceholder="Search reason..."
                className="h-9 text-xs"
              />
            </div>

            {startReason === "Other" && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Specify details / remarks (optional)
                </label>
                <Input
                  placeholder="Enter additional clearance details..."
                  value={startOtherDetails}
                  onChange={(e) => setStartOtherDetails(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleStartModalOpenChange(false)}
                disabled={startingClearance}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={startingClearance}
                className="bg-amber-600 hover:bg-amber-700 text-white text-xs"
              >
                {startingClearance && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                Start clearance
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cancel Clearance Dialog (Resignation Withdrawn while In clearance) */}
      <Dialog open={cancelModalOpen} onOpenChange={setCancelModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">
              Cancel clearance — {record.employee_name}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Reverts status from <strong>In clearance</strong> back to <strong>Active</strong>.
              Any assets already returned to stock or reassigned will remain in their updated
              locations/custody.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCancelClearance} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Cancellation reason <span className="text-destructive">*</span>
              </label>
              <Textarea
                rows={3}
                placeholder="e.g. Resignation withdrawn by employee"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="text-xs"
                required
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCancelModalOpen(false)}
                disabled={cancellingClearance}
                className="text-xs"
              >
                Back
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="destructive"
                disabled={cancellingClearance || !cancelReason.trim()}
                className="text-xs"
              >
                {cancellingClearance && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                Confirm cancellation
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Post-Clearance Asset Recovery Dialog */}
      <Dialog
        open={Boolean(recoverTargetLine)}
        onOpenChange={(open) => {
          if (!open) setRecoverTargetLine(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold">
              Recover asset — {recoverTargetLine?.asset_tag}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Transfers <strong>{recoverTargetLine?.item_name}</strong> directly to the receiving
              department as <strong>Unassigned</strong>. Does not reassign to the cleared employee
              and does not reopen the closed clearance.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRecoverAsset} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Receiving department <span className="text-destructive">*</span>
              </label>
              <SearchableSelect
                options={plainDepartmentOptions}
                value={recoverDeptId}
                onChange={setRecoverDeptId}
                placeholder="Select receiving department..."
                searchPlaceholder="Search department..."
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Storage location (optional)
              </label>
              <Input
                placeholder="e.g. Admin stockroom"
                value={recoverLocation}
                onChange={(e) => setRecoverLocation(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Condition on recovery
              </label>
              <SearchableSelect
                options={conditionOptions}
                value={recoverConditionId}
                onChange={setRecoverConditionId}
                placeholder="Select condition..."
                searchPlaceholder="Search condition..."
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Transfer reason <span className="text-destructive">*</span>
              </label>
              <Input
                value={recoverReason}
                onChange={(e) => setRecoverReason(e.target.value)}
                className="h-9 text-xs"
                required
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRecoverTargetLine(null)}
                disabled={recovering}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={recovering || !recoverDeptId || !recoverReason.trim()}
                className="bg-primary hover:bg-primary/90 text-primary-foreground text-xs"
              >
                {recovering && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                Transfer as Unassigned
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Printable Employee Clearance PDF Preview Modal */}
      {pdfPreviewOpen && (
        <ClearancePdfPreviewModal
          open={pdfPreviewOpen}
          onOpenChange={setPdfPreviewOpen}
          record={record}
        />
      )}
    </div>
  );
}
