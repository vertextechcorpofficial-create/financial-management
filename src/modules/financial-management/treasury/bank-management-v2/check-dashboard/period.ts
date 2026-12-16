/**
 * Period maths shared by the route (server) and the period selector (client).
 *
 * Plain functions with no I/O, so both sides agree on what "the last 12 months" means.
 */

export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const pad2 = (value: number) => String(value).padStart(2, "0");

/** Today's calendar day in PHT (UTC+8), the anchor for every default range. */
export function phtToday(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/** Default period: this month and the eleven before it. `today` is `YYYY-MM-DD`. */
export function defaultPeriod(today: string = phtToday()): { from: string; to: string } {
  const [year, month] = today.split("-").map(Number);
  let startYear = year;
  let startMonth = month - 11;
  while (startMonth <= 0) {
    startMonth += 12;
    startYear -= 1;
  }
  return {
    from: `${startYear}-${String(startMonth).padStart(2, "0")}-01`,
    to: `${year}-${String(month).padStart(2, "0")}-${today.slice(8, 10)}`,
  };
}

export function monthKey(date: string): string {
  return date.slice(0, 7);
}

/** `2026-09` becomes `2026-09-01` and `2026-09-30`. */
export function monthBounds(month: string): { first: string; last: string } {
  const [year, index] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(lastDay).padStart(2, "0")}` };
}

/** Every month between two dates, inclusive, so the trend line has no silent gaps. */
export function monthKeys(from: string, to: string): string[] {
  const keys: string[] = [];
  const [fromYear, fromMonth] = from.split("-").map(Number);
  const [toYear, toMonth] = to.split("-").map(Number);
  let year = fromYear;
  let month = fromMonth;
  // A custom period could span decades; the chart and its table only read 36 months.
  while ((year < toYear || (year === toYear && month <= toMonth)) && keys.length < 36) {
    keys.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return keys;
}

export function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return `${MONTH_SHORT[month - 1] ?? ""} ${String(year).slice(2)}`;
}
