"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  FileSpreadsheet,
  FileText,
  Loader2,
  Radio,
  ClipboardList,
  Search,
  ChevronDown,
  ChevronRight,
  Package,
  Link2,
  Plus,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SearchableSelect } from "./SearchableSelect";
import { LinkAssetModal, type LinkAssetContext } from "./LinkAssetModal";
import AddAssetModal from "../../registration/components/modals/AddAssetModal";
import type { AssetTableData } from "../../registration/types";
import dynamic from "next/dynamic";
import type { AssetPdfSpec } from "./PdfPreviewModal";

const AssetPdfPreviewModal = dynamic(() => import("./PdfPreviewModal"), {
  ssr: false,
});
import {
  fetchCountSessionDetail,
  completeCountApi,
  recordReadApi,
  resolveItemApi,
  linkCountItemApi,
} from "../providers/fetchProvider";
import {
  CountSession,
  CountItemResult,
  CountResultType,
  RegisterAssetCandidate,
  CountPoolSummary,
} from "../types";

interface CountSessionDetailPageProps {
  sessionId: string;
}

const formatPHP = (val: number | string | null | undefined) => {
  const num = Number(val || 0);
  return `₱${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

export default function CountSessionDetailPage({
  sessionId,
}: CountSessionDetailPageProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<CountSession | null>(null);
  const [items, setItems] = useState<CountItemResult[]>([]);
  const [expectedAssets, setExpectedAssets] = useState<CountItemResult[]>([]);
  const [registerAssets, setRegisterAssets] = useState<RegisterAssetCandidate[]>([]);
  const [poolSummary, setPoolSummary] = useState<CountPoolSummary | null>(null);
  const [recentReads, setRecentReads] = useState<
    { epc: string; matched_tag?: string; item_name?: string; is_unknown?: boolean }[]
  >([]);

  // Scan modes: "RFID reader" | "Manual checklist"
  const [scanMode, setScanMode] = useState<"rfid" | "manual">("rfid");
  const [checklistPool, setChecklistPool] = useState<"untagged" | "all">("untagged");

  // Link to existing asset modal
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkModalContext, setLinkModalContext] = useState<LinkAssetContext | null>(null);

  // RFID inputs
  const [activeTab, setActiveTab] = useState<CountResultType>("missing");
  const [tagInput, setTagInput] = useState("");

  // Manual checklist filter
  const [checklistSearch, setChecklistSearch] = useState("");
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  // Add untagged form collapsible
  const [untaggedOpen, setUntaggedOpen] = useState(false);
  const [untaggedDesc, setUntaggedDesc] = useState("");
  const [untaggedSerial, setUntaggedSerial] = useState("");

  // PDF Preview Modal state
  const [pdfPreviewOpen, setPdfPreviewOpen] = useState(false);

  const pdfSpec = useMemo<AssetPdfSpec | null>(() => {
    if (!session) return null;
    const totalCarrying = items.reduce((s, i) => s + Number(i.carrying_amount || 0), 0);
    return {
      title: `Asset Count — ${session.transaction_no} (${session.name})`,
      subtitle: `${session.count_date || ""} · ${session.departments.join(", ") || "All Departments"} · Status: ${session.status}`,
      fileName: `Asset_Count_${session.transaction_no || session.id}_${session.count_date || new Date().toISOString().split("T")[0]}`,
      landscape: true,
      columns: [
        { header: "Asset Tag" },
        { header: "Item Name" },
        { header: "RFID" },
        { header: "Department" },
        { header: "Holder" },
        { header: "Condition" },
        { header: "Result" },
        { header: "Resolution" },
        { header: "Carrying Amount", numeric: true },
      ],
      rows: [
        ...items.map((i) => ({
          cells: [
            i.asset_tag || "—",
            i.item_name || i.description || "—",
            i.rfid_code || "—",
            i.department_name || "Unassigned",
            i.holder_name || "Unassigned",
            i.condition_observed || "—",
            i.result_type.toUpperCase(),
            i.resolution || "—",
            i.carrying_amount || 0,
          ],
        })),
        ...(items.length > 0
          ? [
              {
                isTotal: true,
                cells: ["Total", "", "", "", "", "", "", "", totalCarrying],
              },
            ]
          : []),
      ],
    };
  }, [session, items]);

  const tagInputRef = useRef<HTMLInputElement | null>(null);
  const scanQueueRef = useRef<string[]>([]);
  const isProcessingQueueRef = useRef(false);
  const hasInitializedModeRef = useRef(false);
  const [isRecordingRead, setIsRecordingRead] = useState(false);

  const focusTagInput = useCallback(() => {
    requestAnimationFrame(() => {
      tagInputRef.current?.focus();
    });
  }, []);

  const loadSession = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetchCountSessionDetail(sessionId);
      setSession(res.session);
      if (!hasInitializedModeRef.current) {
        const isManual =
          Number(res.session.method_id) === 2 ||
          String(res.session.method_name || "").toLowerCase() === "manual";
        setScanMode(isManual ? "manual" : "rfid");
        hasInitializedModeRef.current = true;
      }
      setItems(res.items);
      setExpectedAssets(res.expectedAssets);
      setRegisterAssets(res.registerAssets || []);
      setPoolSummary(res.poolSummary || null);
      setRecentReads(res.recentReads);
      const foundIds = res.items
        .filter((i) => i.result_type === "found")
        .map((i) => String(i.id));
      setCheckedIds(foundIds);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Failed to load count session"
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    loadSession(false);
  }, [loadSession]);

  useEffect(() => {
    if (!loading && scanMode === "rfid") {
      focusTagInput();
    }
  }, [loading, scanMode, focusTagInput]);

  const processScanQueue = useCallback(async () => {
    if (isProcessingQueueRef.current) return;
    isProcessingQueueRef.current = true;
    setIsRecordingRead(true);

    try {
      while (scanQueueRef.current.length > 0) {
        const nextEpc = scanQueueRef.current.shift();
        if (!nextEpc) continue;
        try {
          const res = await recordReadApi(sessionId, { epc: nextEpc, source: "RFID" });
          const firstMatch = res.matches?.[0];
          if (firstMatch?.duplicate) {
            toast.warning(
              `Duplicate RFID scan ignored: ${nextEpc}${
                firstMatch.tag ? ` (${firstMatch.tag})` : ""
              } was already scanned in this session.`
            );
          } else if (firstMatch?.matched) {
            toast.success(
              `Matched ${firstMatch.tag}${firstMatch.itemName ? ` · ${firstMatch.itemName}` : ""}`
            );
          } else {
            toast.warning(`Unknown RFID tag logged: ${nextEpc}`);
          }
        } catch (err: unknown) {
          toast.error(err instanceof Error ? err.message : "Failed to record RFID scan");
        }
      }
      await loadSession(true);
    } finally {
      isProcessingQueueRef.current = false;
      setIsRecordingRead(false);
      focusTagInput();
    }
  }, [sessionId, loadSession, focusTagInput]);

  // Enter-to-scan single RFID EPC (queued & non-blocking so continuous scans never drop focus)
  const handleScanSingleTag = () => {
    const epc = tagInput.trim();
    if (!epc) {
      focusTagInput();
      return;
    }
    setTagInput("");

    const normalized = epc.toLowerCase();
    const alreadyScanned =
      recentReads.some((r) => String(r.epc || "").trim().toLowerCase() === normalized) ||
      scanQueueRef.current.some((queued) => queued.trim().toLowerCase() === normalized);

    if (alreadyScanned) {
      toast.warning(`Duplicate RFID scan ignored: ${epc} was already scanned in this session.`);
      focusTagInput();
      return;
    }

    scanQueueRef.current.push(epc);
    focusTagInput();
    void processScanQueue();
  };

  const handleClearAllReads = async () => {
    if (isRecordingRead) return;
    setIsRecordingRead(true);
    try {
      await recordReadApi(sessionId, { clearAll: true, source: "RFID" });
      toast.success("All reads cleared");
      await loadSession(true);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to clear reads");
    } finally {
      setIsRecordingRead(false);
    }
  };

  const handleExportCSV = () => {
    if (items.length === 0) {
      toast.info("No count items to export");
      return;
    }
    const headers = [
      "Asset Tag",
      "Item Name",
      "RFID",
      "Department",
      "Holder",
      "Condition",
      "Result",
      "Resolution",
      "Carrying Amount",
    ];
    const rows = items.map((i) => [
      `"${(i.asset_tag || "").replace(/"/g, '""')}"`,
      `"${(i.item_name || i.description || "").replace(/"/g, '""')}"`,
      `"${(i.rfid_code || "").replace(/"/g, '""')}"`,
      `"${(i.department_name || "").replace(/"/g, '""')}"`,
      `"${(i.holder_name || "").replace(/"/g, '""')}"`,
      `"${(i.condition_observed || "").replace(/"/g, '""')}"`,
      `"${i.result_type.toUpperCase()}"`,
      `"${(i.resolution || "").replace(/"/g, '""')}"`,
      i.carrying_amount || 0,
    ]);
    const csv = "\uFEFF" + [headers.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Physical_Count_${session?.id || sessionId}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("CSV exported successfully");
  };

  // Resolution selection handler -> persists to Directus
  const handleResolutionChange = async (itemId: string | number, resolution: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, resolution } : item
      )
    );
    try {
      await resolveItemApi(sessionId, itemId, { resolution });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to save resolution");
    }
  };

  // Condition observation change -> persists directly to assets_and_equipment
  const handleConditionChange = async (itemId: string | number, cond: string) => {
    const targetItem = items.find((i) => i.id === itemId);
    setItems((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, condition_observed: cond } : item
      )
    );
    if (targetItem?.asset_id) {
      try {
        await resolveItemApi(sessionId, itemId, {
          assetId: targetItem.asset_id,
          condition: cond,
        });
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : "Failed to save condition");
      }
    }
  };

  // Ignore unknown/untagged read dialog (requires explicit reason)
  const [ignoreTarget, setIgnoreTarget] = useState<CountItemResult | null>(null);
  const [ignoreReason, setIgnoreReason] = useState("");
  const [ignoring, setIgnoring] = useState(false);

  const handleConfirmIgnoreUnknown = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ignoreTarget) return;
    if (!ignoreReason.trim()) {
      toast.error("Please enter a reason for ignoring this tag/item.");
      return;
    }
    setIgnoring(true);
    try {
      await resolveItemApi(sessionId, ignoreTarget.id, {
        ignoreUnknown: true,
        epc: ignoreTarget.rfid_code,
        note: ignoreReason.trim(),
      });
      toast.success("Exception ignored and logged.");
      setIgnoreTarget(null);
      setIgnoreReason("");
      await loadSession(true);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to ignore read");
    } finally {
      setIgnoring(false);
    }
  };

  // Manual tick item (persisted to Directus asset_count_reads)
  const handleToggleChecklist = async (item: CountItemResult) => {
    if (!item.asset_id || isRecordingRead) return;
    const idStr = String(item.id);
    const isNowChecked = !checkedIds.includes(idStr);

    setIsRecordingRead(true);
    try {
      if (isNowChecked) {
        await recordReadApi(sessionId, { asset_id: item.asset_id, source: "Manual" });
        toast.success(`Verified ${item.asset_tag}`);
      } else {
        await recordReadApi(sessionId, { removeAssetId: item.asset_id, source: "Manual" });
        toast.info(`Marked ${item.asset_tag} as missing`);
      }
      await loadSession(true);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to update verification");
    } finally {
      setIsRecordingRead(false);
    }
  };

  // Add untagged item (persisted to Directus asset_count_reads)
  const handleAddUntagged = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!untaggedDesc.trim()) {
      toast.error("Please enter a description for the untagged item");
      return;
    }
    setIsRecordingRead(true);
    try {
      await recordReadApi(sessionId, {
        source: "Manual",
        untagged_description: untaggedDesc.trim(),
        serial: untaggedSerial.trim() || undefined,
      });
      setUntaggedDesc("");
      setUntaggedSerial("");
      setUntaggedOpen(false);
      toast.success("Untagged item logged in Unknown / untagged tab");
      await loadSession(true);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to add untagged item");
    } finally {
      setIsRecordingRead(false);
    }
  };

  const openLinkModal = (ctx: LinkAssetContext) => {
    setLinkModalContext(ctx);
    setLinkModalOpen(true);
  };

  // In-page Register Asset modal (keeps user inside the current Asset Count session)
  const [registerTarget, setRegisterTarget] = useState<CountItemResult | null>(null);

  const registerPrefill = useMemo(() => {
    if (!registerTarget) return null;
    return {
      rfid_code: registerTarget.rfid_code || "",
      item_name: registerTarget.description || "",
      serial: registerTarget.serial || "",
      lockRfid: Boolean(registerTarget.rfid_code?.trim()),
    };
  }, [registerTarget]);

  const handleAssetRegisteredInPage = async (created: AssetTableData) => {
    if (!registerTarget || !created?.id) return;
    try {
      await linkCountItemApi(sessionId, {
        readId: registerTarget.read_id ?? null,
        sourceEpc: registerTarget.rfid_code || null,
        targetAssetId: created.id,
        mode: "link_untagged",
      });
      toast.success(
        `Registered ${created.asset_tag} and linked to this count session.`
      );
    } catch (err: unknown) {
      toast.warning(
        err instanceof Error
          ? `Asset ${created.asset_tag} registered, but auto-link returned: ${err.message}`
          : `Asset ${created.asset_tag} registered.`
      );
    } finally {
      setRegisterTarget(null);
      await loadSession(true);
    }
  };

  // Complete Count -> writes asset_count_results & marks session completed in Directus
  const handleCompleteCount = async () => {
    try {
      await completeCountApi(sessionId, items);
      router.push("/fm/asset-management/physical-count");
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Failed to complete count"
      );
    }
  };

  // Separated expected pools: Tagged (RFID) vs Untagged (Manual checklist)
  const taggedExpected = expectedAssets.filter((a) => a.has_rfid ?? Boolean(a.rfid_code?.trim()));
  const untaggedExpected = expectedAssets.filter((a) => !(a.has_rfid ?? Boolean(a.rfid_code?.trim())));
  const allMissingItems = items.filter((i) => i.result_type === "missing");
  const missingTaggedItems = allMissingItems.filter((i) => i.has_rfid ?? Boolean(i.rfid_code?.trim()));
  const missingUntaggedItems = allMissingItems.filter((i) => !(i.has_rfid ?? Boolean(i.rfid_code?.trim())));
  // In RFID reader mode, untagged assets are verified via Manual checklist — never falsely flagged as RFID-missing
  const missingItems =
    scanMode === "rfid" && taggedExpected.length > 0
      ? missingTaggedItems
      : allMissingItems;
  const foundItems = items.filter((i) => i.result_type === "found");
  const misplacedItems = items.filter((i) => i.result_type === "misplaced");
  const unknownItems = items.filter((i) => i.result_type === "unknown");
  const derecognisedItems = items.filter(
    (i) => i.result_type === "derecognised"
  );

  const missingValue = missingItems.reduce(
    (sum, i) => sum + (i.carrying_amount || 0),
    0
  );

  const unresolvedMissingCount = allMissingItems.filter((i) => !i.resolution).length;
  const unresolvedMisplacedCount = misplacedItems.filter((i) => !i.resolution).length;
  const unresolvedUnknownCount = unknownItems.length;
  const unresolvedDerecognisedCount = derecognisedItems.filter((i) => !i.resolution).length;

  const pendingExceptions =
    unresolvedMissingCount +
    unresolvedMisplacedCount +
    unresolvedUnknownCount +
    unresolvedDerecognisedCount;

  if (loading) {
    return (
      <div className="flex h-[450px] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Breadcrumb & Action Toolbar matching Image 3 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link
              href="/fm/asset-management/physical-count"
              className="hover:underline flex items-center gap-1"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Asset count
            </Link>
            <span>/</span>
            <span className="font-mono">{session?.transaction_no || session?.name}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-black font-serif tracking-tight text-foreground">
              {session?.name}
            </h1>
            {session?.transaction_no && (
              <Badge
                variant="secondary"
                className="font-mono text-[11px] font-semibold"
              >
                {session.transaction_no}
              </Badge>
            )}
            <Badge
              variant="outline"
              className="bg-primary/10 text-primary border-primary/20 text-[11px] font-semibold"
            >
              {session?.status}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {session?.count_date} · {session?.departments.join(", ")} · started by{" "}
            {session?.counted_by_name}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            className="text-xs h-9 px-3 gap-1.5"
            onClick={handleExportCSV}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Export CSV
          </Button>
          <Button
            variant="outline"
            className="text-xs h-9 px-3 gap-1.5"
            onClick={() => setPdfPreviewOpen(true)}
          >
            <FileText className="h-3.5 w-3.5" /> Export PDF
          </Button>
        </div>
      </div>

      {/* KPI Cards Row matching Image 3 */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Expected
          </span>
          <span className="text-xl font-bold font-mono text-foreground mt-1 block">
            {session?.expected_count ?? 9}
          </span>
        </div>

        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Found
          </span>
          <span className="text-xl font-bold font-mono text-foreground mt-1 block">
            {foundItems.length}
          </span>
        </div>

        <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50/40 dark:bg-rose-950/20">
          <span className="text-[10px] font-bold text-rose-700 dark:text-rose-400 uppercase tracking-wider block">
            Missing · Value
          </span>
          <span className="text-base font-bold font-mono text-rose-900 dark:text-rose-200 mt-1 block">
            {missingItems.length} · {formatPHP(missingValue)}
          </span>
        </div>

        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Misplaced
          </span>
          <span className="text-xl font-bold font-mono text-foreground mt-1 block">
            {misplacedItems.length}
          </span>
        </div>

        <div className="p-3.5 rounded-xl border bg-card">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
            Unknown / Untagged
          </span>
          <span className="text-xl font-bold font-mono text-foreground mt-1 block">
            {unknownItems.length}
          </span>
        </div>

        <div className="p-3.5 rounded-xl border border-primary bg-primary text-primary-foreground">
          <span className="text-[10px] font-bold text-primary-foreground/80 uppercase tracking-wider block">
            Accuracy
          </span>
          <span className="text-xl font-bold font-mono text-white mt-1 block">
            {session?.accuracy_percent ?? 88.9}%
          </span>
        </div>
      </div>

      {/* Reader Mode Selector Switch (RFID reader vs Manual checklist) */}
      <div className="rounded-xl border bg-card p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between border-b pb-3">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            {scanMode === "rfid" ? "Scan" : "Manual Checklist"}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setScanMode("rfid")}
              className={`px-3.5 py-1.5 text-xs rounded-xl border transition-all flex items-center gap-1.5 shadow-2xs ${
                scanMode === "rfid"
                  ? "bg-primary text-primary-foreground border-primary font-semibold shadow-sm"
                  : "bg-background text-muted-foreground border-border font-medium hover:bg-accent hover:text-accent-foreground"
              }`}
            >
              <Radio className="h-3.5 w-3.5" /> RFID reader
            </button>
            <button
              type="button"
              onClick={() => setScanMode("manual")}
              className={`px-3.5 py-1.5 text-xs rounded-xl border transition-all flex items-center gap-1.5 shadow-2xs ${
                scanMode === "manual"
                  ? "bg-primary text-primary-foreground border-primary font-semibold shadow-sm"
                  : "bg-background text-muted-foreground border-border font-medium hover:bg-accent hover:text-accent-foreground"
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" /> Manual checklist
            </button>
          </div>
        </div>

        {scanMode === "rfid" ? (
          /* RFID Reader View matching Image 3 & 4 */
          <div className="space-y-4">
            {/* Separated pool summary bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium text-foreground">
                  RFID Pool:{" "}
                  <span className="font-mono font-bold text-primary">
                    {poolSummary?.taggedFound ??
                      taggedExpected.filter((a) => a.result_type === "found").length}
                    /{poolSummary?.taggedExpected ?? taggedExpected.length}
                  </span>{" "}
                  tagged asset(s) scanned
                </span>
                {untaggedExpected.length > 0 ? (
                  <span className="text-muted-foreground">
                    · {untaggedExpected.length} untagged asset(s) excluded from RFID sweep (verify in Manual checklist)
                  </span>
                ) : null}
              </div>
              {missingUntaggedItems.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setChecklistPool("untagged");
                    setScanMode("manual");
                  }}
                  className="h-7 cursor-pointer text-[11px]"
                >
                  Verify {missingUntaggedItems.length} untagged in Manual checklist
                </Button>
              ) : null}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Click in the box and pull the reader trigger — a USB/Bluetooth reader types each EPC followed by Enter.
              </p>

              <div className="flex gap-2">
                <Input
                  ref={tagInputRef}
                  autoFocus
                  placeholder="Waiting for tag... (press Enter to scan)"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleScanSingleTag();
                    }
                  }}
                  className="h-10 text-xs font-mono"
                />
              </div>

              <div className="flex items-center justify-between">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleClearAllReads}
                  disabled={isRecordingRead || recentReads.length === 0}
                  className="h-8 px-2 text-xs text-rose-600 hover:text-rose-700"
                >
                  Clear all reads
                </Button>
                <span className="text-[11px] text-muted-foreground font-mono">
                  {recentReads.length} reads · {new Set(recentReads.map((r) => r.epc)).size} unique
                </span>
              </div>
            </div>

            {/* Recent Reads Stream List */}
            <div className="space-y-2 border-l pl-0 md:pl-6">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
                Recent Reads
              </span>
              <div className="max-h-[190px] overflow-y-auto space-y-1.5 font-mono text-[11px] pr-2">
                {recentReads.map((r, i) => (
                  <div key={i} className="flex items-center justify-between py-0.5">
                    <span className="text-muted-foreground truncate mr-2">
                      {r.epc}
                    </span>
                    {r.is_unknown ? (
                      <span className="text-rose-600 font-sans font-semibold text-[10px]">
                        unknown
                      </span>
                    ) : (
                      <span className="text-foreground font-sans text-right truncate">
                        <span className="font-bold">{r.matched_tag}</span>{" "}
                        {r.item_name}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
          </div>
        ) : (
          /* Manual Checklist View matching Image 9 & 10 */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Verify untagged assets (no RFID) or manually confirm items when the reader is down. Confirm against serial number or barcode before ticking.
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setChecklistPool("untagged")}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    checklistPool === "untagged"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-accent"
                  }`}
                >
                  Untagged ({untaggedExpected.length})
                </button>
                <button
                  type="button"
                  onClick={() => setChecklistPool("all")}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    checklistPool === "all"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-accent"
                  }`}
                >
                  All expected ({expectedAssets.length})
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search tag, serial, barcode, name, holder..."
                  value={checklistSearch}
                  onChange={(e) => setChecklistSearch(e.target.value)}
                  className="pl-9 h-9 text-xs"
                />
              </div>
              {(() => {
                const poolList =
                  checklistPool === "untagged" ? untaggedExpected : expectedAssets;
                const poolChecked = poolList.filter((a) =>
                  checkedIds.includes(String(a.id))
                ).length;
                return (
                  <span className="text-xs font-mono text-muted-foreground shrink-0">
                    {poolChecked} of {poolList.length} verified ·{" "}
                    {Math.max(0, poolList.length - poolChecked)} to go
                  </span>
                );
              })()}
            </div>

            {/* Checklist Table */}
            <div className="max-h-[300px] overflow-y-auto border rounded-xl divide-y">
              {(checklistPool === "untagged" ? untaggedExpected : expectedAssets)
                .filter((a) => {
                  if (!checklistSearch.trim()) return true;
                  const q = checklistSearch.toLowerCase();
                  return (
                    a.asset_tag?.toLowerCase().includes(q) ||
                    a.item_name?.toLowerCase().includes(q) ||
                    a.serial?.toLowerCase().includes(q) ||
                    a.barcode?.toLowerCase().includes(q) ||
                    a.holder_name?.toLowerCase().includes(q)
                  );
                })
                .map((item) => {
                  const isChecked = checkedIds.includes(String(item.id));
                  return (
                    <div
                      key={item.id}
                      onClick={() => handleToggleChecklist(item)}
                      className={`p-3.5 flex items-center justify-between cursor-pointer transition-colors ${
                        isChecked
                          ? "bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50/70"
                          : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}} // handled by row click
                          className="h-4 w-4 rounded border-muted-foreground/30 accent-primary focus:ring-primary"
                        />
                        <div>
                          <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                            <span>
                              {item.asset_tag} · {item.item_name}
                            </span>
                            {item.has_rfid ? (
                              <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[10px] font-normal">
                                RFID
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="h-4 px-1.5 text-[10px] font-normal">
                                No RFID
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                            {item.serial ? `S/N ${item.serial} · ` : ""}
                            BC {item.barcode || item.asset_tag?.replace("-", "")}
                            {item.brand ? ` · ${item.brand} ${item.model || ""}` : ""}
                          </div>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-xs text-foreground font-medium">
                          {item.department_name}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {item.holder_name}
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>

            {/* Collapsible: Found an item that isn't in the register or has no tag? (Image 10) */}
            <div className="border rounded-xl p-3 bg-muted/10 space-y-3">
              <button
                type="button"
                onClick={() => setUntaggedOpen(!untaggedOpen)}
                className="flex items-center gap-2 text-xs font-bold text-foreground w-full select-none"
              >
                {untaggedOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                Found an item that isn&apos;t in the register or has no tag?
              </button>

              {untaggedOpen && (
                <form onSubmit={handleAddUntagged} className="pt-2 space-y-2.5">
                  <div className="flex flex-wrap gap-2.5">
                    <Input
                      placeholder="Description, e.g. Black office chair, no tag"
                      value={untaggedDesc}
                      onChange={(e) => setUntaggedDesc(e.target.value)}
                      className="flex-1 min-w-[220px] h-9 text-xs"
                      required
                    />
                    <Input
                      placeholder="Serial no. (if any)"
                      value={untaggedSerial}
                      onChange={(e) => setUntaggedSerial(e.target.value)}
                      className="w-48 h-9 text-xs font-mono"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      className="h-8 px-3 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-medium"
                    >
                      Add to untagged list
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        openLinkModal({
                          mode: "link_untagged",
                          itemDescription: untaggedDesc.trim() || "Untagged physical item",
                          itemSerial: untaggedSerial.trim() || undefined,
                        })
                      }
                      className="h-8 px-3 text-xs gap-1.5"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Link to existing asset
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        openLinkModal({
                          mode: "link_and_assign_rfid",
                          itemDescription: untaggedDesc.trim() || "Untagged physical item",
                          itemSerial: untaggedSerial.trim() || undefined,
                        })
                      }
                      className="h-8 px-3 text-xs gap-1.5"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      Link &amp; assign RFID
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setRegisterTarget({
                          id: "new-untagged",
                          read_id: null,
                          asset_id: null,
                          rfid_code: "",
                          description: untaggedDesc.trim(),
                          serial: untaggedSerial.trim(),
                          carrying_amount: 0,
                          condition_observed: "Good",
                          result_type: "unknown",
                        })
                      }
                      className="h-8 px-3 text-xs gap-1.5"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Register new asset
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Tabs Row for Results breakdown matching Image 4, 5, 6, 7, 8 */}
      <Tabs
        value={activeTab}
        onValueChange={(val) => setActiveTab(val as CountResultType)}
        className="space-y-4"
      >
        <div className="bg-card border rounded-2xl p-2 shadow-2xs overflow-x-auto">
          <TabsList className="bg-transparent h-auto p-0 flex flex-nowrap sm:flex-wrap items-center gap-2 justify-start w-max sm:w-full">
            <TabsTrigger
              value="missing"
              className="group rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Missing{" "}
              <span className="ml-1.5 text-[11px] font-bold text-rose-600 group-data-[state=active]:text-primary-foreground">
                {missingItems.length}
              </span>
            </TabsTrigger>

            <TabsTrigger
              value="found"
              className="group rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Found{" "}
              <span className="ml-1.5 text-[11px] font-bold text-muted-foreground group-data-[state=active]:text-primary-foreground">
                {foundItems.length}
              </span>
            </TabsTrigger>

            <TabsTrigger
              value="misplaced"
              className="group rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Misplaced{" "}
              <span className="ml-1.5 text-[11px] font-bold text-rose-600 group-data-[state=active]:text-primary-foreground">
                {misplacedItems.length}
              </span>
            </TabsTrigger>

            <TabsTrigger
              value="unknown"
              className="group rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Unknown / untagged{" "}
              <span className="ml-1.5 text-[11px] font-bold text-rose-600 group-data-[state=active]:text-primary-foreground">
                {unknownItems.length}
              </span>
            </TabsTrigger>

            <TabsTrigger
              value="derecognised"
              className="group rounded-xl border border-border bg-background px-4 py-2 text-xs font-medium text-muted-foreground shadow-2xs transition-all hover:bg-accent hover:text-accent-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:border-primary data-[state=active]:font-semibold data-[state=active]:shadow-sm whitespace-nowrap"
            >
              Derecognised but found{" "}
              <span className="ml-1.5 text-[11px] font-bold text-muted-foreground group-data-[state=active]:text-primary-foreground">
                {derecognisedItems.length}
              </span>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab 1: Missing Items (Image 4) */}
        <TabsContent value="missing" className="space-y-4">
          <div className="border rounded-xl bg-card overflow-hidden shadow-sm">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">Asset</th>
                  <th className="py-3 px-3">Recorded department / holder</th>
                  <th className="py-3 px-3 text-right">Carrying amount</th>
                  <th className="py-3 px-3 w-64">Resolution</th>
                  <th className="py-3 px-4">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {missingItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-muted-foreground">
                      No missing items. All expected assets accounted for.
                    </td>
                  </tr>
                ) : (
                  missingItems.map((item) => (
                    <tr key={item.id} className="hover:bg-muted/20">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <Package className="h-4 w-4 text-muted-foreground/60 shrink-0" />
                          <div>
                            <span className="font-bold text-foreground hover:underline cursor-pointer">
                              {item.asset_tag}
                            </span>{" "}
                            · {item.item_name}
                            <div className="text-[10px] font-mono text-muted-foreground mt-0.5">
                              RFID {item.rfid_code}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-muted-foreground">
                        <div className="text-foreground font-medium">
                          {item.department_name}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {item.holder_name}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-foreground">
                        {formatPHP(item.carrying_amount)}
                      </td>
                      <td className="py-3 px-3">
                        <SearchableSelect
                          options={[
                            { label: "Confirmed lost", value: "Confirmed lost" },
                            { label: "Investigating / search underway", value: "Investigating" },
                            { label: "Sent for external repair", value: "External repair" },
                            { label: "Wrong department assigned", value: "Wrong department" },
                          ]}
                          value={item.resolution || ""}
                          onChange={(val) => handleResolutionChange(item.id, val)}
                          placeholder="Select resolution..."
                          searchPlaceholder="Search resolution..."
                        />
                      </td>
                      <td className="py-3 px-4">
                        <Input
                          placeholder="Where was it last seen?"
                          value={item.note || ""}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((i) =>
                                i.id === item.id ? { ...i, note: e.target.value } : i
                              )
                            )
                          }
                          onBlur={(e) => {
                            resolveItemApi(sessionId, item.id, { note: e.target.value }).catch(
                              () => {}
                            );
                          }}
                          className="h-9 text-xs"
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* Tab 2: Found Items (Image 5) */}
        <TabsContent value="found" className="space-y-4">
          <div className="border rounded-xl bg-card overflow-hidden shadow-sm">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">Asset</th>
                  <th className="py-3 px-3">Department / holder</th>
                  <th className="py-3 px-3 text-right">Carrying amount</th>
                  <th className="py-3 px-3">Verified by</th>
                  <th className="py-3 px-4 w-44">Condition observed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {foundItems.map((item) => (
                  <tr key={item.id} className="hover:bg-muted/20">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <Package className="h-4 w-4 text-muted-foreground/60 shrink-0" />
                        <div>
                          <span className="font-bold text-foreground">
                            {item.asset_tag}
                          </span>{" "}
                          · {item.item_name}
                          <div className="text-[10px] font-mono text-muted-foreground mt-0.5">
                            RFID {item.rfid_code}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-foreground font-medium">
                        {item.department_name}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {item.holder_name}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-foreground">
                      {formatPHP(item.carrying_amount)}
                    </td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                        {item.verified_by || "RFID read"}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <SearchableSelect
                        options={[
                          { label: "New", value: "New" },
                          { label: "Good", value: "Good" },
                          { label: "Fair", value: "Fair" },
                          { label: "Poor", value: "Poor" },
                          { label: "Damaged", value: "Damaged" },
                          { label: "For repair", value: "For repair" },
                        ]}
                        value={item.condition_observed}
                        onChange={(val) => handleConditionChange(item.id, val)}
                        placeholder="Condition"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* Tab 3: Misplaced Items (Image 6) */}
        <TabsContent value="misplaced" className="space-y-4">
          <div className="border rounded-xl bg-card overflow-hidden shadow-sm">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">Asset</th>
                  <th className="py-3 px-3">Recorded department / holder</th>
                  <th className="py-3 px-3 text-right">Carrying amount</th>
                  <th className="py-3 px-4 w-72">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {misplacedItems.map((item) => (
                  <tr key={item.id} className="hover:bg-muted/20">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <Package className="h-4 w-4 text-muted-foreground/60 shrink-0" />
                        <div>
                          <span className="font-bold text-foreground">
                            {item.asset_tag}
                          </span>{" "}
                          · {item.item_name}
                          <div className="text-[10px] font-mono text-muted-foreground mt-0.5">
                            RFID {item.rfid_code}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-foreground font-medium">
                        {item.department_name}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {item.holder_name}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-foreground">
                      {formatPHP(item.carrying_amount)}
                    </td>
                    <td className="py-3 px-4 space-y-1.5">
                      <SearchableSelect
                        options={[
                          { label: "Transfer custody to new department", value: "Transfer" },
                          { label: "Keep in current department (temp borrow)", value: "Keep" },
                          { label: "Return to registered location", value: "Return" },
                        ]}
                        value={item.resolution || "Transfer"}
                        onChange={(val) => handleResolutionChange(item.id, val)}
                        placeholder="Select action..."
                      />
                      <SearchableSelect
                        options={[
                          { label: "Finance", value: "Finance" },
                          { label: "Human Resources", value: "Human Resources" },
                          { label: "IT", value: "IT" },
                          { label: "Admin", value: "Admin" },
                        ]}
                        value={item.actual_department_name || "Finance"}
                        onChange={(val) =>
                          setItems((prev) =>
                            prev.map((i) =>
                              i.id === item.id
                                ? { ...i, actual_department_name: val }
                                : i
                            )
                          )
                        }
                        placeholder="Select department..."
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* Tab 4: Unknown / Untagged (Image 7) */}
        <TabsContent value="unknown" className="space-y-4">
          <div className="border rounded-xl bg-card overflow-hidden shadow-sm">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">RFID (EPC) / Type</th>
                  <th className="py-3 px-3">Meaning / Details</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {unknownItems.length === 0 ? (
                  <tr>
                    <td
                      colSpan={3}
                      className="py-10 text-center text-muted-foreground"
                    >
                      No unrecognized RFID tags or untagged items recorded.
                    </td>
                  </tr>
                ) : (
                  unknownItems.map((item) => {
                    const isUnknownRfid = Boolean(item.rfid_code && item.rfid_code.trim());
                    return (
                      <tr key={item.id} className="hover:bg-muted/20">
                        <td className="py-3 px-4 font-mono font-bold text-foreground">
                          {isUnknownRfid ? (
                            item.rfid_code
                          ) : (
                            <Badge variant="outline" className="font-sans text-[11px]">
                              Untagged
                            </Badge>
                          )}
                        </td>
                        <td className="py-3 px-3 text-muted-foreground">
                          <div className="font-medium text-foreground">
                            {item.description ||
                              (isUnknownRfid
                                ? "Unknown RFID tag"
                                : "Untagged physical item")}
                          </div>
                          {item.serial ? (
                            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                              S/N {item.serial}
                            </div>
                          ) : null}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {isUnknownRfid ? (
                              <>
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() =>
                                    openLinkModal({
                                      mode: "link_unknown_epc",
                                      readId: item.read_id ?? null,
                                      sourceEpc: item.rfid_code || null,
                                    })
                                  }
                                  className="h-8 cursor-pointer gap-1.5 text-xs font-semibold"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                  Link to existing asset
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() => setRegisterTarget(item)}
                                  className="h-8 cursor-pointer text-xs font-semibold"
                                >
                                  Register asset
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() =>
                                    openLinkModal({
                                      mode: "link_untagged",
                                      readId: item.read_id ?? null,
                                      itemDescription: item.description,
                                      itemSerial: item.serial,
                                    })
                                  }
                                  className="h-8 cursor-pointer gap-1.5 text-xs font-semibold"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                  Link to existing asset
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() =>
                                    openLinkModal({
                                      mode: "link_and_assign_rfid",
                                      readId: item.read_id ?? null,
                                      itemDescription: item.description,
                                      itemSerial: item.serial,
                                    })
                                  }
                                  className="h-8 cursor-pointer gap-1.5 text-xs font-semibold"
                                >
                                  <Radio className="h-3.5 w-3.5" />
                                  Link &amp; assign RFID
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() => setRegisterTarget(item)}
                                  className="h-8 cursor-pointer text-xs font-semibold"
                                >
                                  Register new asset
                                </Button>
                              </>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => {
                                setIgnoreReason("");
                                setIgnoreTarget(item);
                              }}
                              className="h-8 cursor-pointer text-xs text-muted-foreground hover:text-foreground"
                            >
                              Ignore
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* Tab 5: Derecognised but Found (Image 8) */}
        <TabsContent value="derecognised" className="space-y-4">
          <div className="border rounded-xl bg-card overflow-hidden shadow-sm">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">Asset</th>
                  <th className="py-3 px-3">Last department</th>
                  <th className="py-3 px-3 text-right">Carrying amount</th>
                  <th className="py-3 px-4">What it means</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td
                    colSpan={4}
                    className="py-12 text-center text-muted-foreground font-medium"
                  >
                    None.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </TabsContent>
      </Tabs>

      {/* Completion Banner matching Image 4, 5, 6, 7 */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2">
        <p className="text-[11px] text-muted-foreground leading-relaxed">
          On completion: &ldquo;Confirmed lost&rdquo; items are derecognised with a loss equal to their carrying amount (IAS 16.67(b), 16.71); &ldquo;Transfer&rdquo; items get a dated custody transfer; observed condition changes are saved. Results are frozen and logged.
        </p>

        <div className="flex items-center gap-3 shrink-0 flex-wrap justify-end">
          {pendingExceptions > 0 && (
            <span className="text-xs text-rose-600 font-medium">
              {pendingExceptions} open exception(s) remain (
              {[
                unresolvedUnknownCount > 0 ? `${unresolvedUnknownCount} unknown/untagged` : null,
                unresolvedMissingCount > 0 ? `${unresolvedMissingCount} missing` : null,
                unresolvedMisplacedCount > 0 ? `${unresolvedMisplacedCount} misplaced` : null,
                unresolvedDerecognisedCount > 0
                  ? `${unresolvedDerecognisedCount} derecognised`
                  : null,
              ]
                .filter(Boolean)
                .join(", ")}
              ) — settle all before completing
            </span>
          )}
          <Button
            onClick={handleCompleteCount}
            disabled={pendingExceptions > 0 || session?.status === "Completed"}
            title={
              pendingExceptions > 0
                ? "Resolve all unknown/untagged RFID reads and open exceptions before completing this count."
                : undefined
            }
            className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium text-xs h-9 px-4 disabled:opacity-50"
          >
            {session?.status === "Completed" ? "Completed" : "Complete count"}
          </Button>
        </div>
      </div>

      {/* Mandatory Reason Dialog for Ignoring Unknown / Untagged RFID Reads */}
      <Dialog
        open={Boolean(ignoreTarget)}
        onOpenChange={(open) => {
          if (!open) setIgnoreTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">
              Ignore exception — {ignoreTarget?.rfid_code || ignoreTarget?.description || "Untagged item"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Provide a mandatory reason for ignoring this unknown/untagged read. This decision will
              be recorded in the audit log.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmIgnoreUnknown} className="space-y-4 pt-2">
            <Textarea
              rows={3}
              placeholder="e.g. Non-company vendor tag, personal item, or duplicate test tag"
              value={ignoreReason}
              onChange={(e) => setIgnoreReason(e.target.value)}
              className="text-xs"
              required
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIgnoreTarget(null)}
                disabled={ignoring}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={ignoring || !ignoreReason.trim()}
              >
                {ignoring && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                Confirm Ignore
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {pdfPreviewOpen && (
        <AssetPdfPreviewModal
          open={pdfPreviewOpen}
          onOpenChange={setPdfPreviewOpen}
          spec={pdfSpec}
        />
      )}

      <LinkAssetModal
        open={linkModalOpen}
        onOpenChange={setLinkModalOpen}
        sessionId={sessionId}
        context={linkModalContext}
        registerAssets={registerAssets}
        onLinked={() => loadSession(true)}
      />

      {/* In-Page Register Asset Modal (keeps user inside current Asset Count session) */}
      <AddAssetModal
        hideTrigger
        open={Boolean(registerTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setRegisterTarget(null);
        }}
        prefill={registerPrefill}
        onLocalAppend={(created) => void handleAssetRegisteredInPage(created)}
        onSuccess={() => void loadSession(true)}
      />
    </div>
  );
}
