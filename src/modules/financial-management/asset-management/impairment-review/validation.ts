import type { ReviewLineItem } from "./types";

export const NEAR_ZERO_THRESHOLD = 10;

export const LIGHTWEIGHT_CONCLUSION_PREFIXES = {
  IMMATERIAL: "[IMMATERIAL]",
  FULLY_DEPRECIATED_IN_USE: "[FULLY_DEPRECIATED_IN_USE]",
} as const;

export type EffectiveConclusionCode =
  | "TEST"
  | "NOT_SIGNIFICANT"
  | "AMPLE_HEADROOM"
  | "CGU_NO_IMPAIRMENT"
  | "NO_REVERSAL"
  | "REVISE_ESTIMATE"
  | "HELD_FOR_SALE"
  | "WRITE_OFF"
  | "IMMATERIAL"
  | "FULLY_DEPRECIATED_IN_USE"
  | string;

export function getEffectiveConclusionCode(
  code?: string | null,
  notes?: string | null
): EffectiveConclusionCode | null {
  const trimmedNotes = (notes || "").trim();
  if (trimmedNotes.startsWith(LIGHTWEIGHT_CONCLUSION_PREFIXES.IMMATERIAL)) {
    return "IMMATERIAL";
  }
  if (trimmedNotes.startsWith(LIGHTWEIGHT_CONCLUSION_PREFIXES.FULLY_DEPRECIATED_IN_USE)) {
    return "FULLY_DEPRECIATED_IN_USE";
  }
  return code || null;
}

export function stripLightweightPrefix(notes?: string | null): string {
  const raw = (notes || "").trim();
  if (raw.startsWith(LIGHTWEIGHT_CONCLUSION_PREFIXES.IMMATERIAL)) {
    return raw.slice(LIGHTWEIGHT_CONCLUSION_PREFIXES.IMMATERIAL.length).trim();
  }
  if (raw.startsWith(LIGHTWEIGHT_CONCLUSION_PREFIXES.FULLY_DEPRECIATED_IN_USE)) {
    return raw.slice(LIGHTWEIGHT_CONCLUSION_PREFIXES.FULLY_DEPRECIATED_IN_USE.length).trim();
  }
  return raw;
}

export function isMeaningfulNarrative(text?: string | null, minLength = 5): boolean {
  const trimmed = (text || "").trim();
  if (trimmed.length < minLength) return false;
  // Reject pure numeric / punctuation dummy strings like "123" or "123123"
  const letters = trimmed.match(/[a-zA-Z]/g) || [];
  if (letters.length < 2) return false;
  // Reject single repeated character like "aaaaaa"
  if (/^(.)\1+$/.test(trimmed.replace(/\s+/g, ""))) return false;
  return true;
}

export function isNearZeroCarryingAmount(carryingAmount?: number | null): boolean {
  const val = Number(carryingAmount ?? 0);
  return Number.isFinite(val) && val > 0 && val <= NEAR_ZERO_THRESHOLD;
}

export function isObsoleteHighRecoverable(
  line: Pick<ReviewLineItem, "is_obsolete" | "carrying_amount" | "fvlcd" | "viu">,
  code?: string | null
): boolean {
  if (code !== "TEST" || !line.is_obsolete) return false;
  const hasAmount =
    (line.fvlcd !== null && line.fvlcd !== undefined) ||
    (line.viu !== null && line.viu !== undefined);
  if (!hasAmount) return false;
  const carrying = Number(line.carrying_amount || 0);
  if (carrying <= 0) return false;
  const recoverable = Math.max(Number(line.fvlcd ?? 0), Number(line.viu ?? 0));
  return recoverable >= carrying * 0.9;
}

export function hasPas1654Warning(
  line: Pick<ReviewLineItem, "carrying_amount" | "new_residual_value">,
  code?: string | null
): boolean {
  return (
    code === "REVISE_ESTIMATE" &&
    line.new_residual_value !== null &&
    line.new_residual_value !== undefined &&
    Number(line.new_residual_value) >= Number(line.carrying_amount || 0)
  );
}

export function isEntryPostingCode(code?: string | null): boolean {
  return Boolean(
    code && ["TEST", "REVISE_ESTIMATE", "HELD_FOR_SALE", "WRITE_OFF"].includes(code)
  );
}

export function getNextMonthLabel(reviewDate?: string | null): string {
  if (!reviewDate) return "next month";
  const parts = reviewDate.slice(0, 10).split("-").map(Number);
  if (parts.length < 2 || parts.some((n) => Number.isNaN(n))) return "next month";
  const next = new Date(parts[0], parts[1], 1); // month is 1-based in parts[1], so parts[1] is next month in 0-based Date
  return next.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

export function alignYearEndReviewDate(
  rawDate: string | null | undefined,
  reviewName: string | null | undefined
): string {
  const cleanDate = rawDate ? rawDate.split("T")[0] : "";
  const isYearEnd = /year[\s-]?end|\bfy\s*\d{4}\b/i.test(reviewName || "");
  if (isYearEnd) {
    const yearMatch =
      (reviewName || "").match(/\b(20\d{2})\b/) || cleanDate.match(/^(20\d{2})-/);
    const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
    return `${year}-12-31`;
  }
  return cleanDate || `${new Date().getFullYear()}-12-31`;
}

export function formatIsoDateDisplay(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split("-").map(Number);
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return isoDate;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export interface LineValidationResult {
  isValid: boolean;
  isConcluded: boolean;
  errors: string[];
  warnings: string[];
  cguNameError?: string;
  notesError?: string;
}

export function validateReviewLine(
  line: Pick<
    ReviewLineItem,
    | "conclusion_id"
    | "conclusion_code"
    | "event_id"
    | "carrying_amount"
    | "is_obsolete"
    | "fvlcd"
    | "viu"
    | "fvlcts"
    | "cgu_name"
    | "new_remaining_months"
    | "new_residual_value"
    | "notes"
  >,
  explicitCode?: string | null
): LineValidationResult {
  const baseCode = explicitCode ?? line.conclusion_code;
  const code = getEffectiveConclusionCode(baseCode, line.notes);
  const errors: string[] = [];
  const warnings: string[] = [];
  let cguNameError: string | undefined;
  let notesError: string | undefined;

  if (!line.conclusion_id || !code) {
    return { isValid: false, isConcluded: false, errors, warnings };
  }

  if (code === "IMMATERIAL" || code === "FULLY_DEPRECIATED_IN_USE") {
    return { isValid: true, isConcluded: true, errors, warnings };
  }

  if (code === "TEST") {
    const hasAmount =
      (line.fvlcd !== null && line.fvlcd !== undefined) ||
      (line.viu !== null && line.viu !== undefined);
    if (!hasAmount) {
      errors.push("Enter Fair value less costs of disposal or Value in use.");
    }
    const recoverable = Math.max(Number(line.fvlcd ?? 0), Number(line.viu ?? 0));
    const hasLoss = hasAmount && Number(line.carrying_amount || 0) > recoverable;

    if (isObsoleteHighRecoverable(line, code)) {
      if (!isMeaningfulNarrative(line.notes, 8)) {
        notesError =
          "Explanatory note required (min 8 chars) when an Obsolete asset has Recoverable Amount near or above Carrying Amount.";
        errors.push(notesError);
      }
      warnings.push(
        "Asset is flagged Obsolete — consider shortening its remaining useful life (IAS 36.17)."
      );
    }

    const isValid = errors.length === 0;
    // If no impairment loss (recoverable >= carrying), no accounting entry is required to conclude!
    const isConcluded = isValid && (hasLoss ? Boolean(line.event_id) : true);
    return { isValid, isConcluded, errors, warnings, notesError };
  }

  if (code === "REVISE_ESTIMATE") {
    const hasLife =
      line.new_remaining_months !== null &&
      line.new_remaining_months !== undefined &&
      Number(line.new_remaining_months) > 0;
    if (!hasLife) {
      errors.push("Enter a valid new remaining life (months > 0).");
    }
    if (hasPas1654Warning(line, code)) {
      warnings.push(
        "Depreciation will stop: residual ≥ carrying amount (PAS 16.54)."
      );
    }
    const isValid = errors.length === 0;
    const isConcluded = isValid && Boolean(line.event_id);
    return { isValid, isConcluded, errors, warnings };
  }

  if (code === "HELD_FOR_SALE") {
    const hasFvlcts = line.fvlcts !== null && line.fvlcts !== undefined;
    if (!hasFvlcts) {
      errors.push("Enter fair value less costs to sell.");
    }
    const isValid = errors.length === 0;
    const isConcluded = isValid && Boolean(line.event_id);
    return { isValid, isConcluded, errors, warnings };
  }

  if (code === "WRITE_OFF") {
    if (!isMeaningfulNarrative(line.notes, 5)) {
      notesError = "Enter a meaningful reason for write-off (min 5 characters, not numbers only).";
      errors.push(notesError);
    }
    const isValid = errors.length === 0;
    const isConcluded = isValid && Boolean(line.event_id);
    return { isValid, isConcluded, errors, warnings, notesError };
  }

  if (code === "CGU_NO_IMPAIRMENT") {
    if (!isMeaningfulNarrative(line.cgu_name, 3)) {
      cguNameError =
        "Enter a meaningful CGU name (min 3 characters with letters, e.g. Plant 1 production line).";
      errors.push(cguNameError);
    }
    if (!isMeaningfulNarrative(line.notes, 10)) {
      notesError =
        "Enter a meaningful unit-level test basis/result (min 10 characters with letters — dummy numbers rejected).";
      errors.push(notesError);
    }
    const isValid = errors.length === 0;
    return { isValid, isConcluded: isValid, errors, warnings, cguNameError, notesError };
  }

  // NOT_SIGNIFICANT, AMPLE_HEADROOM, NO_REVERSAL
  const cleanNotes = stripLightweightPrefix(line.notes);
  if (!isMeaningfulNarrative(cleanNotes, 5)) {
    notesError = "Enter a meaningful explanation (min 5 characters with letters).";
    errors.push(notesError);
  }
  const isValid = errors.length === 0;
  return { isValid, isConcluded: isValid, errors, warnings, notesError };
}
