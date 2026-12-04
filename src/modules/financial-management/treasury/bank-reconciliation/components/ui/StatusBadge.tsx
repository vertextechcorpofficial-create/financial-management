import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

/** Badge and accent tints shared by every Bank Reconciliation surface. */
const TONE_CLASS: Record<Tone, string> = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300",
  warning: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300",
  danger: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300",
  info: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300",
  neutral: "border-border bg-muted text-muted-foreground",
};

export function toneClass(tone: Tone): string {
  return TONE_CLASS[tone];
}

const SUCCESS = new Set(["POSTED", "RECONCILED", "CLOSED", "CLEARED", "ACTIVE"]);
const WARNING = new Set(["READY", "PENDING", "DRAFT", "OPEN", "UNPOSTED", "NEEDS_ACCOUNT"]);
const DANGER = new Set(["FAILED", "UNRECONCILED", "ERROR", "REJECTED"]);
const INFO = new Set(["CLASSIFIED", "MATCHED", "PREPARED", "SUBMITTED", "EXPORTED", "REVERSED", "REVERSAL"]);

export function statusTone(value: string | null | undefined, fallback: Tone = "neutral"): Tone {
  const status = (value ?? "").trim().toUpperCase();
  if (!status) return fallback;
  if (SUCCESS.has(status)) return "success";
  if (WARNING.has(status)) return "warning";
  if (DANGER.has(status)) return "danger";
  if (INFO.has(status)) return "info";
  return "neutral";
}

export function StatusBadge({ status, label, tone, className }: {
  status: string;
  label?: string;
  tone?: Tone;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("max-w-full truncate text-[11px] font-semibold", toneClass(tone ?? statusTone(status)), className)}
    >
      {label ?? status}
    </Badge>
  );
}
