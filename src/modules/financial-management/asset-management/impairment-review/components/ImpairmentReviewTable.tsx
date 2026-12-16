"use client";

import React from "react";
import Link from "next/link";
import {
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Info,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CurrencyInput } from "../../registration/components/CurrencyInput";
import type { ReviewLineItem, UpdateLinePayload } from "../types";
import { SearchableSelect, type SearchableSelectOption } from "./SearchableSelect";
import {
  getEffectiveConclusionCode,
  getNextMonthLabel,
  hasPas1654Warning,
  isEntryPostingCode,
  isNearZeroCarryingAmount,
  isObsoleteHighRecoverable,
  LIGHTWEIGHT_CONCLUSION_PREFIXES,
  stripLightweightPrefix,
  validateReviewLine,
} from "../validation";

const formatCurrency = (val?: number | null) => {
  if (val === null || val === undefined) return "—";
  return `₱${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

interface ImpairmentReviewTableProps {
  lines: ReviewLineItem[];
  conclusions: Array<{ id: number; code: string; name: string }>;
  onUpdateLine: (lineId: number, payload: UpdateLinePayload) => void;
  onToggleObsolete: (lineId: number, isObsolete: boolean) => void;
  onPostEntries: () => Promise<void>;
  onSignOff: () => Promise<void>;
  isPosting: boolean;
  isSigningOff: boolean;
  isSignedOff: boolean;
  reviewDate: string;
}

export default function ImpairmentReviewTable({
  lines,
  conclusions,
  onUpdateLine,
  onToggleObsolete,
  onPostEntries,
  onSignOff,
  isPosting,
  isSigningOff,
  isSignedOff,
  reviewDate,
}: ImpairmentReviewTableProps) {
  const notSignificantConclusionId =
    conclusions.find((c) => c.code === "NOT_SIGNIFICANT")?.id ??
    conclusions[0]?.id ??
    2;

  const nextMonthLabel = getNextMonthLabel(reviewDate);

  const getOptionsForLine = (line: ReviewLineItem): SearchableSelectOption[] => {
    const base: SearchableSelectOption[] = conclusions.map((c) => ({
      label: c.name,
      value: String(c.id),
    }));
    if (isNearZeroCarryingAmount(line.carrying_amount)) {
      base.push(
        {
          label: "Immaterial (near-zero carrying amount)",
          value: "LIGHTWEIGHT:IMMATERIAL",
        },
        {
          label: "Fully depreciated, still in use",
          value: "LIGHTWEIGHT:FULLY_DEPRECIATED_IN_USE",
        }
      );
    }
    return base;
  };

  const getSelectValueForLine = (line: ReviewLineItem, baseCode?: string | null): string => {
    const eff = getEffectiveConclusionCode(baseCode, line.notes);
    if (eff === "IMMATERIAL") return "LIGHTWEIGHT:IMMATERIAL";
    if (eff === "FULLY_DEPRECIATED_IN_USE") return "LIGHTWEIGHT:FULLY_DEPRECIATED_IN_USE";
    return line.conclusion_id ? String(line.conclusion_id) : "";
  };

  const getConclusionDisplayName = (line: ReviewLineItem, baseCode?: string | null): string => {
    const eff = getEffectiveConclusionCode(baseCode, line.notes);
    if (eff === "IMMATERIAL") return "Immaterial (near-zero carrying amount)";
    if (eff === "FULLY_DEPRECIATED_IN_USE") return "Fully depreciated, still in use";
    const matched = conclusions.find((c) => c.id === line.conclusion_id);
    return matched?.name || line.conclusion_name || "Concluded";
  };

  const flaggedLines = lines.filter((l) => l.indicators.length > 0 || l.is_obsolete);

  const unconcludedCount = flaggedLines.filter((l) => {
    const matched = conclusions.find((c) => c.id === l.conclusion_id);
    return !validateReviewLine(l, matched?.code || l.conclusion_code).isConcluded;
  }).length;

  const invalidEntryCount = lines.filter((l) => {
    const matched = conclusions.find((c) => c.id === l.conclusion_id);
    const c = matched?.code || l.conclusion_code;
    if (!isEntryPostingCode(c) || l.event_id) return false;
    return !validateReviewLine(l, c).isValid;
  }).length;

  const postableEntriesCount = lines.filter((l) => {
    const matched = conclusions.find((c) => c.id === l.conclusion_id);
    const c = matched?.code || l.conclusion_code;
    if (!isEntryPostingCode(c) || l.event_id) return false;
    const v = validateReviewLine(l, c);
    if (!v.isValid) return false;
    // TEST with no impairment loss (recoverable >= carrying) requires no accounting entry
    if (c === "TEST") {
      const recoverable = Math.max(Number(l.fvlcd ?? 0), Number(l.viu ?? 0));
      if (recoverable >= Number(l.carrying_amount || 0)) return false;
    }
    return true;
  }).length;

  return (
    <div className="space-y-4">
      {/* Main Table */}
      <div className="bg-card border rounded-xl shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b font-semibold text-muted-foreground bg-muted/40">
              <tr>
                <th className="py-3 px-4">Asset</th>
                <th className="py-3 px-4 text-right">Carrying amount</th>
                <th className="py-3 px-4 w-[260px]">Indicators found</th>
                <th className="py-3 px-4 w-[440px]">Conclusion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {lines.length > 0 ? (
                lines.map((line) => {
                  const matchedConclusion = conclusions.find((c) => c.id === line.conclusion_id);
                  const baseCode = matchedConclusion?.code || line.conclusion_code;
                  const code = getEffectiveConclusionCode(baseCode, line.notes);
                  const validation = validateReviewLine(line, baseCode);
                  const isNearZero = isNearZeroCarryingAmount(line.carrying_amount);
                  const isLocked =
                    isSignedOff ||
                    (Boolean(line.event_id) && validation.isValid && isEntryPostingCode(baseCode));

                  const renderStatusBadge = () => {
                    if (!validation.isValid) return null;

                    if (code === "TEST") {
                      const recoverable = Math.max(Number(line.fvlcd ?? 0), Number(line.viu ?? 0));
                      const hasLoss = Number(line.carrying_amount || 0) > recoverable;
                      if (!hasLoss) {
                        return (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            <CheckCircle2 className="h-3 w-3" /> Concluded &middot; no entry
                          </span>
                        );
                      }
                      if (line.event_id) {
                        return (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            <CheckCircle2 className="h-3 w-3" /> Entry posted (impairment loss)
                          </span>
                        );
                      }
                      return null;
                    }

                    if (code === "REVISE_ESTIMATE") {
                      if (!line.event_id) return null;
                      return (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                          <CheckCircle2 className="h-3 w-3" /> Estimate change recorded &middot; effective {nextMonthLabel} (PAS 8, no journal entry)
                        </span>
                      );
                    }

                    if (code === "HELD_FOR_SALE" && line.event_id) {
                      const writeDown = Math.max(
                        0,
                        Number(line.carrying_amount || 0) - Number(line.fvlcts ?? line.carrying_amount)
                      );
                      return (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          <CheckCircle2 className="h-3 w-3" />{" "}
                          {writeDown > 0 ? "Entry posted (write-down)" : "Reclassified · no write-down"}
                        </span>
                      );
                    }

                    if (code === "WRITE_OFF" && line.event_id) {
                      return (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          <CheckCircle2 className="h-3 w-3" /> Entry posted (write-off)
                        </span>
                      );
                    }

                    if (validation.isConcluded) {
                      return (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          <CheckCircle2 className="h-3 w-3" /> Concluded
                        </span>
                      );
                    }

                    return null;
                  };

                  return (
                    <tr key={line.id} className="hover:bg-muted/15 transition-colors align-top">
                      {/* Col 1: Asset Details */}
                      <td className="py-3.5 px-4 space-y-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Link
                              href={`/fm/asset-management/registration/${line.asset_id}`}
                              className="font-mono font-bold text-primary hover:underline"
                            >
                              {line.asset_tag}
                            </Link>
                            <span className="text-muted-foreground">&bull;</span>
                            <span className="font-semibold text-foreground">{line.item_name}</span>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            {line.classification_name} &bull; {line.department_name} &bull;{" "}
                            {line.condition_name}
                          </div>
                        </div>

                        {line.pending_approval_notice && (
                          <div className="bg-amber-500/10 border border-amber-500/25 rounded-lg p-2.5 text-[11px] text-amber-800 dark:text-amber-300 leading-snug">
                            {line.pending_approval_notice}
                          </div>
                        )}
                      </td>

                      {/* Col 2: Carrying Amount */}
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-foreground">
                        <div>{formatCurrency(line.carrying_amount)}</div>
                        {isNearZero && (
                          <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 font-sans text-[10px] font-medium text-muted-foreground">
                            Near-zero
                          </span>
                        )}
                      </td>

                      {/* Col 3: Indicators Found */}
                      <td className="py-3.5 px-4 space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {line.indicators.map((ind) => {
                            if (ind.type === "condition") {
                              return (
                                <span
                                  key={ind.id}
                                  className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-red-50 text-red-700 border border-red-200"
                                >
                                  {ind.label}
                                </span>
                              );
                            }
                            if (ind.type === "idle") {
                              return (
                                <span
                                  key={ind.id}
                                  className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200"
                                >
                                  {ind.label}
                                </span>
                              );
                            }
                            if (ind.type === "previously_impaired") {
                              return (
                                <span
                                  key={ind.id}
                                  className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-primary/10 text-primary border border-primary/20"
                                >
                                  {ind.label}
                                </span>
                              );
                            }
                            if (ind.type === "obsolete") {
                              return (
                                <span
                                  key={ind.id}
                                  className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-amber-100 text-amber-900 border border-amber-300"
                                >
                                  {ind.label}
                                </span>
                              );
                            }
                            return (
                              <span
                                key={ind.id}
                                className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-muted text-muted-foreground border"
                              >
                                {ind.label}
                              </span>
                            );
                          })}
                        </div>

                        {!isSignedOff && !isLocked && (
                          <div>
                            {line.is_obsolete ? (
                              <button
                                type="button"
                                onClick={() => onToggleObsolete(line.id, false)}
                                className="text-[11px] text-primary hover:underline font-medium"
                              >
                                Remove obsolete flag
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onToggleObsolete(line.id, true)}
                                className="text-[11px] text-primary hover:underline font-medium"
                              >
                                + Flag obsolete
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Col 4: Conclusion (Locked Plain-Text Summary vs Editable Inputs) */}
                      <td className="py-3.5 px-4 space-y-2.5">
                        {isLocked ? (
                          /* Read-Only Plain Text Locking After Posting / Sign-Off */
                          <div className="rounded-lg border bg-muted/20 p-3 space-y-2 text-[11px]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground text-xs">
                                <Lock className="h-3 w-3 text-muted-foreground shrink-0" />
                                {getConclusionDisplayName(line, baseCode)}
                              </span>
                              {renderStatusBadge()}
                            </div>

                            {code === "TEST" && (
                              <div className="space-y-1 text-foreground">
                                <div className="grid grid-cols-2 gap-2 font-mono">
                                  <div>
                                    <span className="text-[10px] font-sans text-muted-foreground block">
                                      FVLCD
                                    </span>
                                    <span className="font-semibold">{formatCurrency(line.fvlcd)}</span>
                                  </div>
                                  <div>
                                    <span className="text-[10px] font-sans text-muted-foreground block">
                                      Value in use
                                    </span>
                                    <span className="font-semibold">{formatCurrency(line.viu)}</span>
                                  </div>
                                </div>
                                {(() => {
                                  const recoverable = Math.max(
                                    Number(line.fvlcd ?? 0),
                                    Number(line.viu ?? 0)
                                  );
                                  const loss = Math.max(0, line.carrying_amount - recoverable);
                                  return (
                                    <div
                                      className={
                                        loss > 0
                                          ? "text-red-600 font-semibold"
                                          : "text-emerald-700 font-semibold"
                                      }
                                    >
                                      Recoverable amount: {formatCurrency(recoverable)} &mdash;{" "}
                                      {loss > 0
                                        ? `Impairment loss of ${formatCurrency(loss)}`
                                        : "No impairment loss"}
                                    </div>
                                  );
                                })()}
                                {line.notes?.trim() ? (
                                  <div className="pt-1 border-t border-border/60 text-foreground">
                                    <span className="text-muted-foreground">Note: </span>
                                    {line.notes}
                                  </div>
                                ) : null}
                              </div>
                            )}

                            {code === "REVISE_ESTIMATE" && (
                              <div className="space-y-1 text-foreground">
                                <div className="font-mono font-semibold">
                                  New remaining life: {line.new_remaining_months} months
                                  {line.new_residual_value !== null &&
                                  line.new_residual_value !== undefined
                                    ? ` · Residual: ${formatCurrency(line.new_residual_value)}`
                                    : ""}
                                </div>
                                {hasPas1654Warning(line, code) && (
                                  <div className="flex items-start gap-1.5 text-[10px] text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1">
                                    <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
                                    <span>
                                      Depreciation will stop: residual &ge; carrying amount (PAS 16.54).
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}

                            {code === "HELD_FOR_SALE" && (
                              <div className="font-mono font-semibold text-foreground">
                                Fair value less costs to sell: {formatCurrency(line.fvlcts)}
                              </div>
                            )}

                            {code === "CGU_NO_IMPAIRMENT" && (
                              <div className="space-y-1 text-foreground">
                                <div>
                                  <span className="text-muted-foreground">CGU: </span>
                                  <span className="font-semibold">{line.cgu_name || "—"}</span>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Basis: </span>
                                  <span>{line.notes || "—"}</span>
                                </div>
                              </div>
                            )}

                            {(code === "NOT_SIGNIFICANT" ||
                              code === "AMPLE_HEADROOM" ||
                              code === "NO_REVERSAL" ||
                              code === "WRITE_OFF" ||
                              code === "IMMATERIAL" ||
                              code === "FULLY_DEPRECIATED_IN_USE") && (
                              <div className="text-foreground">
                                {stripLightweightPrefix(line.notes) ||
                                  (code === "IMMATERIAL"
                                    ? "Carrying amount is immaterial (near-zero)."
                                    : code === "FULLY_DEPRECIATED_IN_USE"
                                    ? "Fully depreciated asset remaining in active use."
                                    : "—")}
                              </div>
                            )}
                          </div>
                        ) : (
                          <>
                            <SearchableSelect
                              options={getOptionsForLine(line)}
                              value={getSelectValueForLine(line, baseCode)}
                              onChange={(val) => {
                                if (val === "LIGHTWEIGHT:IMMATERIAL") {
                                  onUpdateLine(line.id, {
                                    conclusion_id: notSignificantConclusionId,
                                    notes: `${LIGHTWEIGHT_CONCLUSION_PREFIXES.IMMATERIAL} Carrying amount is immaterial (near-zero).`,
                                  });
                                  return;
                                }
                                if (val === "LIGHTWEIGHT:FULLY_DEPRECIATED_IN_USE") {
                                  onUpdateLine(line.id, {
                                    conclusion_id: notSignificantConclusionId,
                                    notes: `${LIGHTWEIGHT_CONCLUSION_PREFIXES.FULLY_DEPRECIATED_IN_USE} Fully depreciated asset remaining in active use.`,
                                  });
                                  return;
                                }
                                const newId = val ? Number(val) : null;
                                const cleanedNotes = stripLightweightPrefix(line.notes);
                                onUpdateLine(line.id, {
                                  conclusion_id: newId,
                                  ...(cleanedNotes !== (line.notes || "").trim()
                                    ? { notes: "" }
                                    : {}),
                                });
                              }}
                              placeholder="— Conclude —"
                              searchPlaceholder="Search conclusion..."
                              disabled={isSignedOff}
                              className="h-8 w-full"
                            />

                            {/* Near-zero carrying amount reviewer guidance */}
                            {isNearZero && !line.conclusion_id && (
                              <div className="flex items-start gap-1.5 rounded border border-sky-200 bg-sky-50/70 px-2.5 py-1.5 text-[10px] text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
                                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                                <span>
                                  Near-zero carrying amount ({formatCurrency(line.carrying_amount)}):
                                  you may select <strong>Immaterial</strong>,{" "}
                                  <strong>Fully depreciated, still in use</strong>, or{" "}
                                  <strong>Write off</strong> to derecognize if permanently idle (PAS 16.67).
                                </span>
                              </div>
                            )}

                            {/* 1. TEST: estimate recoverable amount */}
                            {code === "TEST" && (() => {
                              const hasAmount =
                                (line.fvlcd !== null && line.fvlcd !== undefined) ||
                                (line.viu !== null && line.viu !== undefined);
                              const recoverable = Math.max(
                                Number(line.fvlcd ?? 0),
                                Number(line.viu ?? 0)
                              );
                              const loss = Math.max(0, line.carrying_amount - recoverable);
                              const obsoleteHigh = isObsoleteHighRecoverable(line, code);

                              return (
                                <div className="space-y-1.5 pt-1 text-[11px]">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="text-muted-foreground font-mono">
                                      IAS 36.18&ndash;59
                                    </span>
                                    {renderStatusBadge()}
                                  </div>
                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <span className="text-[10px] text-muted-foreground block mb-0.5">
                                        Fair value less costs of disposal
                                      </span>
                                      <div className="relative">
                                        <span className="absolute left-2.5 top-2 text-muted-foreground z-10">
                                          ₱
                                        </span>
                                        <CurrencyInput
                                          placeholder="0.00"
                                          value={line.fvlcd}
                                          onChange={(val) =>
                                            onUpdateLine(line.id, {
                                              fvlcd: val !== undefined ? val : null,
                                            })
                                          }
                                          className="h-8 pl-6 text-xs bg-background placeholder:text-muted-foreground/50"
                                        />
                                      </div>
                                    </div>
                                    <div>
                                      <span className="text-[10px] text-muted-foreground block mb-0.5">
                                        Value in use
                                      </span>
                                      <div className="relative">
                                        <span className="absolute left-2.5 top-2 text-muted-foreground z-10">
                                          ₱
                                        </span>
                                        <CurrencyInput
                                          placeholder="0.00"
                                          value={line.viu}
                                          onChange={(val) =>
                                            onUpdateLine(line.id, {
                                              viu: val !== undefined ? val : null,
                                            })
                                          }
                                          className="h-8 pl-6 text-xs bg-background placeholder:text-muted-foreground/50"
                                        />
                                      </div>
                                    </div>
                                  </div>

                                  {obsoleteHigh && (
                                    <div className="space-y-1.5 pt-1">
                                      <div className="flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[10px] text-amber-900">
                                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                                        <span>
                                          Asset is flagged <strong>Obsolete</strong>, yet Recoverable
                                          Amount is near or above Carrying Amount. Document your
                                          rationale below and consider shortening remaining useful
                                          life (IAS 36.17).
                                        </span>
                                      </div>
                                      <Input
                                        placeholder="Required rationale: why an obsolete asset retains full recoverable value..."
                                        value={line.notes ?? ""}
                                        onChange={(e) =>
                                          onUpdateLine(line.id, { notes: e.target.value })
                                        }
                                        className={`h-8 text-xs bg-background ${
                                          validation.notesError ? "border-destructive" : ""
                                        }`}
                                      />
                                      {validation.notesError && (
                                        <p className="text-[10px] text-destructive font-medium">
                                          {validation.notesError}
                                        </p>
                                      )}
                                    </div>
                                  )}

                                  {!hasAmount ? (
                                    <div className="text-[10px] text-muted-foreground">
                                      Enter at least one amount
                                    </div>
                                  ) : (
                                    <div className="text-[10px] space-y-0.5">
                                      <div
                                        className={
                                          loss > 0
                                            ? "text-red-600 font-medium"
                                            : "text-emerald-700 font-medium"
                                        }
                                      >
                                        Recoverable amount: {formatCurrency(recoverable)} &mdash;{" "}
                                        {loss > 0
                                          ? `Impairment loss of ${formatCurrency(loss)}`
                                          : "No impairment loss (no accounting entry required)"}
                                      </div>
                                      {loss > 0 && !line.event_id && validation.isValid && (
                                        <div className="text-muted-foreground">
                                          Ready &mdash; posts impairment loss when you click &quot;Post entries&quot;
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {/* Lightweight near-zero conclusions */}
                            {(code === "IMMATERIAL" || code === "FULLY_DEPRECIATED_IN_USE") && (
                              <div className="space-y-1.5 pt-1 text-[11px]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-muted-foreground font-mono">
                                    PAS 16.67 &bull; Materiality
                                  </span>
                                  {renderStatusBadge()}
                                </div>
                                <Input
                                  placeholder="Optional reviewer note (e.g. still in daily operation, or schedule derecognition if permanently idle)"
                                  value={stripLightweightPrefix(line.notes)}
                                  onChange={(e) => {
                                    const prefix =
                                      code === "IMMATERIAL"
                                        ? LIGHTWEIGHT_CONCLUSION_PREFIXES.IMMATERIAL
                                        : LIGHTWEIGHT_CONCLUSION_PREFIXES.FULLY_DEPRECIATED_IN_USE;
                                    onUpdateLine(line.id, {
                                      notes: `${prefix} ${e.target.value}`.trim(),
                                    });
                                  }}
                                  className="h-8 text-xs bg-background"
                                />
                              </div>
                            )}

                            {/* 2. NOT_SIGNIFICANT */}
                            {code === "NOT_SIGNIFICANT" && (
                              <div className="space-y-1.5 pt-1 text-[11px]">
                                <div className="flex items-center justify-between">
                                  <span className="text-muted-foreground font-mono">
                                    IAS 36.15&ndash;16
                                  </span>
                                  {renderStatusBadge()}
                                </div>
                                <Input
                                  placeholder="Why the indicator is not significant, e.g. repaired and back in service"
                                  value={line.notes ?? ""}
                                  onChange={(e) => onUpdateLine(line.id, { notes: e.target.value })}
                                  className={`h-8 text-xs bg-background ${
                                    line.notes && validation.notesError ? "border-destructive" : ""
                                  }`}
                                />
                                {line.notes && validation.notesError && (
                                  <p className="text-[10px] text-destructive font-medium">
                                    {validation.notesError}
                                  </p>
                                )}
                              </div>
                            )}

                            {/* 3. AMPLE_HEADROOM */}
                            {code === "AMPLE_HEADROOM" && (
                              <div className="space-y-1.5 pt-1 text-[11px]">
                                <div className="flex items-center justify-between">
                                  <span className="text-muted-foreground font-mono">IAS 36.15</span>
                                  {renderStatusBadge()}
                                </div>
                                <Input
                                  placeholder="Which earlier calculation, and why it still holds (required)"
                                  value={line.notes ?? ""}
                                  onChange={(e) => onUpdateLine(line.id, { notes: e.target.value })}
                                  className={`h-8 text-xs bg-background ${
                                    line.notes && validation.notesError ? "border-destructive" : ""
                                  }`}
                                />
                                {line.notes && validation.notesError && (
                                  <p className="text-[10px] text-destructive font-medium">
                                    {validation.notesError}
                                  </p>
                                )}
                              </div>
                            )}

                            {/* 4. CGU_NO_IMPAIRMENT */}
                            {code === "CGU_NO_IMPAIRMENT" && (
                              <div className="space-y-1.5 pt-1 text-[11px]">
                                <div className="flex items-center justify-between">
                                  <span className="text-muted-foreground font-mono">
                                    IAS 36.22, 36.66&ndash;67
                                  </span>
                                  {renderStatusBadge()}
                                </div>
                                <Input
                                  placeholder="Cash-generating unit name, e.g. Plant 1 production line (required)"
                                  value={line.cgu_name ?? ""}
                                  onChange={(e) =>
                                    onUpdateLine(line.id, { cgu_name: e.target.value })
                                  }
                                  className={`h-8 text-xs bg-background ${
                                    line.cgu_name && validation.cguNameError
                                      ? "border-destructive"
                                      : ""
                                  }`}
                                />
                                {validation.cguNameError && (
                                  <p className="text-[10px] text-destructive font-medium">
                                    {validation.cguNameError}
                                  </p>
                                )}
                                <Input
                                  placeholder="Unit-level test basis & result (min 10 chars, e.g. FY26 DCF headroom > 25%)"
                                  value={line.notes ?? ""}
                                  onChange={(e) => onUpdateLine(line.id, { notes: e.target.value })}
                                  className={`h-8 text-xs bg-background ${
                                    line.notes && validation.notesError ? "border-destructive" : ""
                                  }`}
                                />
                                {validation.notesError && (
                                  <p className="text-[10px] text-destructive font-medium">
                                    {validation.notesError}
                                  </p>
                                )}
                              </div>
                            )}

                            {/* 5. NO_REVERSAL */}
                            {code === "NO_REVERSAL" && (
                              <div className="space-y-1.5 pt-1 text-[11px]">
                                <div className="flex items-center justify-between">
                                  <span className="text-muted-foreground font-mono">
                                    IAS 36.110&ndash;112
                                  </span>
                                  {renderStatusBadge()}
                                </div>
                                <Input
                                  placeholder="Reason no reversal indicated (required)"
                                  value={line.notes ?? ""}
                                  onChange={(e) => onUpdateLine(line.id, { notes: e.target.value })}
                                  className={`h-8 text-xs bg-background ${
                                    line.notes && validation.notesError ? "border-destructive" : ""
                                  }`}
                                />
                                {line.notes && validation.notesError && (
                                  <p className="text-[10px] text-destructive font-medium">
                                    {validation.notesError}
                                  </p>
                                )}
                              </div>
                            )}

                            {/* 6. REVISE_ESTIMATE */}
                            {code === "REVISE_ESTIMATE" && (() => {
                              const hasLife =
                                line.new_remaining_months !== null &&
                                line.new_remaining_months !== undefined &&
                                Number(line.new_remaining_months) > 0;
                              const pas1654Warning = hasPas1654Warning(line, code);

                              return (
                                <div className="space-y-1.5 pt-1 text-[11px]">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="text-muted-foreground font-mono">
                                      IAS 36.17 &bull; IAS 8.36
                                    </span>
                                    {renderStatusBadge()}
                                  </div>
                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <span className="text-[10px] text-muted-foreground block mb-0.5">
                                        New remaining life (months)
                                      </span>
                                      <Input
                                        type="number"
                                        min={1}
                                        placeholder="e.g. 24"
                                        value={line.new_remaining_months ?? ""}
                                        onChange={(e) =>
                                          onUpdateLine(line.id, {
                                            new_remaining_months: e.target.value
                                              ? Number(e.target.value)
                                              : null,
                                          })
                                        }
                                        className="h-8 text-xs font-mono bg-background placeholder:text-muted-foreground/50"
                                      />
                                    </div>
                                    <div>
                                      <span className="text-[10px] text-muted-foreground block mb-0.5">
                                        New residual value (optional)
                                      </span>
                                      <div className="relative">
                                        <span className="absolute left-2.5 top-2 text-muted-foreground z-10">
                                          ₱
                                        </span>
                                        <CurrencyInput
                                          placeholder="0.00"
                                          value={line.new_residual_value}
                                          onChange={(val) =>
                                            onUpdateLine(line.id, {
                                              new_residual_value: val !== undefined ? val : null,
                                            })
                                          }
                                          className={`h-8 pl-6 text-xs bg-background placeholder:text-muted-foreground/50 ${
                                            pas1654Warning
                                              ? "border-amber-400 focus-visible:ring-amber-400"
                                              : ""
                                          }`}
                                        />
                                      </div>
                                    </div>
                                  </div>

                                  {pas1654Warning && (
                                    <div className="flex items-start gap-1.5 text-[10px] text-amber-800 dark:text-amber-300 font-medium bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1.5">
                                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                                      <span>
                                        Depreciation will stop: residual &ge; carrying amount (PAS
                                        16.54).
                                      </span>
                                    </div>
                                  )}

                                  {!hasLife ? (
                                    <div className="text-[10px] text-muted-foreground">
                                      Enter the new remaining life
                                    </div>
                                  ) : (
                                    <div className="text-[10px] text-muted-foreground">
                                      <span className="text-foreground font-medium">
                                        New remaining life: {line.new_remaining_months} months
                                        {line.new_residual_value !== null &&
                                        line.new_residual_value !== undefined
                                          ? ` · Residual: ${formatCurrency(line.new_residual_value)}`
                                          : ""}
                                      </span>
                                      {!line.event_id && (
                                        <div>
                                          Ready &mdash; records prospective estimate change effective{" "}
                                          {nextMonthLabel} (no journal entry) when you click
                                          &quot;Post entries&quot;
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {/* 7. HELD_FOR_SALE */}
                            {code === "HELD_FOR_SALE" && (() => {
                              const hasFvlcts =
                                line.fvlcts !== null && line.fvlcts !== undefined;
                              const writeDown = hasFvlcts
                                ? Math.max(0, line.carrying_amount - Number(line.fvlcts))
                                : 0;
                              return (
                                <div className="space-y-1.5 pt-1 text-[11px]">
                                  <div className="flex items-center justify-between">
                                    <span className="text-muted-foreground font-mono">
                                      IFRS 5.6&ndash;15
                                    </span>
                                    {renderStatusBadge()}
                                  </div>
                                  <div>
                                    <span className="text-[10px] text-muted-foreground block mb-0.5">
                                      Fair value less costs to sell
                                    </span>
                                    <div className="relative">
                                      <span className="absolute left-2.5 top-2 text-muted-foreground z-10">
                                        ₱
                                      </span>
                                      <CurrencyInput
                                        placeholder="0.00"
                                        value={line.fvlcts}
                                        onChange={(val) =>
                                          onUpdateLine(line.id, {
                                            fvlcts: val !== undefined ? val : null,
                                          })
                                        }
                                        className="h-8 pl-6 text-xs bg-background placeholder:text-muted-foreground/50"
                                      />
                                    </div>
                                  </div>
                                  {!hasFvlcts ? (
                                    <div className="text-[10px] text-muted-foreground">
                                      Enter fair value less costs to sell
                                    </div>
                                  ) : (
                                    <div className="text-[10px] space-y-0.5">
                                      <div
                                        className={
                                          writeDown > 0
                                            ? "text-red-600 font-medium"
                                            : "text-emerald-700 font-medium"
                                        }
                                      >
                                        {writeDown > 0
                                          ? `Write-down of ${formatCurrency(writeDown)} on reclassification`
                                          : "No write-down required"}
                                      </div>
                                      {!line.event_id && (
                                        <div className="text-muted-foreground">
                                          Ready &mdash; posts when you click &quot;Post entries&quot;
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {/* 8. WRITE_OFF */}
                            {code === "WRITE_OFF" && (
                              <div className="space-y-1.5 pt-1 text-[11px]">
                                <div className="flex items-center justify-between">
                                  <span className="text-muted-foreground font-mono">
                                    IAS 16.67(b), 16.71
                                  </span>
                                  {renderStatusBadge()}
                                </div>
                                <Input
                                  placeholder="What happened, e.g. destroyed, beyond economic repair"
                                  value={line.notes ?? ""}
                                  onChange={(e) => onUpdateLine(line.id, { notes: e.target.value })}
                                  className={`h-8 text-xs bg-background ${
                                    line.notes && validation.notesError ? "border-destructive" : ""
                                  }`}
                                />
                                {line.notes && validation.notesError && (
                                  <p className="text-[10px] text-destructive font-medium">
                                    {validation.notesError}
                                  </p>
                                )}
                                <div className="text-[11px] text-red-600 font-medium">
                                  Derecognised &mdash; loss of {formatCurrency(line.carrying_amount)}{" "}
                                  in profit or loss
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-muted-foreground italic">
                    No flagged assets found with impairment indicators.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Footer controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
        <div>
          {unconcludedCount > 0 ? (
            <span className="text-xs text-red-600 font-medium">
              {unconcludedCount} flagged asset(s) still need a valid conclusion (entries posted,
              meaningful notes completed)
            </span>
          ) : (
            <span className="text-xs text-emerald-600 font-medium">
              All flagged assets have been validly concluded.
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onPostEntries}
            disabled={
              isPosting ||
              isSignedOff ||
              postableEntriesCount === 0 ||
              invalidEntryCount > 0
            }
            className="h-8 text-xs font-medium shadow-2xs"
          >
            {isPosting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            Post entries{postableEntriesCount > 0 ? ` (${postableEntriesCount})` : ""}
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={onSignOff}
            disabled={
              isSigningOff ||
              isSignedOff ||
              unconcludedCount > 0 ||
              invalidEntryCount > 0
            }
            className="h-8 text-xs font-medium bg-primary hover:bg-primary/90 text-primary-foreground shadow-2xs"
          >
            {isSigningOff ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            {isSignedOff ? "Review signed off" : "Sign off review"}
          </Button>
        </div>
      </div>

      {/* Bottom explanatory note */}
      <p className="text-[11px] text-muted-foreground">
        &quot;Post entries&quot; creates accounting entries for impairment losses, held-for-sale
        reclassifications, write-offs, and prospective useful-life estimate changes (PAS 8) dated{" "}
        {reviewDate}. Amounts &ge; &#8369;50,000.00 go to Approvals. Signing off freezes the review
        as evidence for the auditor.
      </p>
    </div>
  );
}
