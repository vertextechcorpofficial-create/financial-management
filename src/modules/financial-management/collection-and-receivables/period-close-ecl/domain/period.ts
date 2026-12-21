const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface SelectedPeriod {
  period: string;
  asOfDate: string;
  isCurrentPeriod: boolean;
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function monthEnd(period: string): string {
  const date = new Date(`${period}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

export function selectedPeriod(requested: unknown, businessDate: string): SelectedPeriod {
  if (!isIsoDate(businessDate)) throw new Error("The business date is invalid.");
  const currentPeriod = businessDate.slice(0, 7);
  const period = requested === undefined || requested === null || requested === ""
    ? currentPeriod
    : String(requested);
  if (!PERIOD_PATTERN.test(period)) throw new Error("Accounting period must use YYYY-MM format.");
  if (period > currentPeriod) throw new Error("A future accounting period cannot be selected.");
  const isCurrentPeriod = period === currentPeriod;
  return {
    period,
    asOfDate: isCurrentPeriod ? businessDate : monthEnd(period),
    isCurrentPeriod,
  };
}

export function receiptBusinessDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$)/.exec(text);
  if (!match || !isIsoDate(match[1])) return null;
  if (text.length > 10 && Number.isNaN(Date.parse(text))) return null;
  return match[1];
}
