/**
 * Fixed vocabulary and colour choices for the check dashboard.
 *
 * Colours are semantic tokens only. Text always carries the status word, so a reader
 * who cannot separate the hues still gets the meaning from the label beside the dot.
 */

/** A check with no clearing outcome after this many days is called stale here. */
export const STALE_DAYS = 30;

/** The period selector opens on the last twelve months, this month included. */
export const PERIOD_MONTHS = 12;

/** One bounded register read; a longer register is reported as truncated, not silently cut. */
export const REGISTER_CAP = 5000;

/** Statuses where money has not settled yet: still at risk, still counted as outstanding. */
export const OUTSTANDING_STATUSES = [
  "PENDING",
  "RECEIVED",
  "IN_CLEARING",
  "ON_HAND",
  "DEPOSITED",
  "AWAITING_DEPOSIT",
] as const;

export const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pending",
  RECEIVED: "Received",
  IN_CLEARING: "In clearing",
  /** Received check still held by us: sitting on hand, not yet in a deposit slip. */
  ON_HAND: "On hand",
  /** Received check inside a deposit slip that has not cleared yet. */
  DEPOSITED: "Deposited, for clearing",
  /** A check collection in hand that is not on a deposit slip yet: money waiting to reach the bank. */
  AWAITING_DEPOSIT: "Awaiting deposit",
  CLEARED: "Cleared",
  RETURNED: "Returned",
  CANCELLED: "Cancelled",
  BOUNCED: "Bounced",
  REPLACED: "Replaced",
};

export function statusLabel(status: string): string {
  if (!status) return "—";
  const known = STATUS_LABELS[status.toUpperCase()];
  if (known) return known;
  const words = status.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const STATUS_TONE: Record<string, Tone> = {
  PENDING: "neutral",
  RECEIVED: "info",
  IN_CLEARING: "warning",
  ON_HAND: "neutral",
  DEPOSITED: "info",
  AWAITING_DEPOSIT: "warning",
  CLEARED: "success",
  RETURNED: "danger",
  CANCELLED: "neutral",
  BOUNCED: "danger",
  REPLACED: "neutral",
};

const TONE_DOT: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  info: "bg-info",
  neutral: "bg-muted-foreground",
};

export function statusDotClass(status: string): string {
  return TONE_DOT[STATUS_TONE[status?.toUpperCase()] ?? "neutral"];
}

/** Chart ink, all from the theme so light and dark both resolve. */
export const CHART = {
  issued: "hsl(var(--primary))",
  cleared: "hsl(var(--success))",
  pending: "hsl(var(--muted-foreground))",
  received: "hsl(var(--info))",
  inClearing: "hsl(var(--warning))",
  returned: "hsl(var(--destructive))",
  cancelled: "hsl(var(--border))",
  grid: "hsl(var(--border))",
  axis: "hsl(var(--muted-foreground))",
} as const;

export function sliceColor(status: string): string {
  switch (status?.toUpperCase()) {
    case "CLEARED":
      return CHART.cleared;
    case "IN_CLEARING":
      return CHART.inClearing;
    case "RECEIVED":
      return CHART.received;
    case "ON_HAND":
      return CHART.pending;
    case "DEPOSITED":
      return CHART.received;
    case "AWAITING_DEPOSIT":
      return CHART.inClearing;
    case "RETURNED":
    case "BOUNCED":
      return CHART.returned;
    case "PENDING":
      return CHART.pending;
    default:
      return CHART.cancelled;
  }
}

export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
