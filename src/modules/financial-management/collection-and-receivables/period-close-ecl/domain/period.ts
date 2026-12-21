const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface SelectedPeriod {
  period: string;
  asOfDate: string;
  isCurrentPeriod: boolean;
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function monthEnd(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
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
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!text) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  if (match && isIsoDate(match[1])) return match[1];
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}
