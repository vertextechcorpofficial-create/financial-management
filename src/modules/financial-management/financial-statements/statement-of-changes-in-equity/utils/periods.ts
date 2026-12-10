import { SCEViewBy } from "../types";

export interface PeriodDateRange {
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  daysCount: number;
  label: string;
  isToDate: boolean;
}

export const SCE_MONTHS = [
  { value: 1, label: "January", short: "Jan" },
  { value: 2, label: "February", short: "Feb" },
  { value: 3, label: "March", short: "Mar" },
  { value: 4, label: "April", short: "Apr" },
  { value: 5, label: "May", short: "May" },
  { value: 6, label: "June", short: "Jun" },
  { value: 7, label: "July", short: "Jul" },
  { value: 8, label: "August", short: "Aug" },
  { value: 9, label: "September", short: "Sep" },
  { value: 10, label: "October", short: "Oct" },
  { value: 11, label: "November", short: "Nov" },
  { value: 12, label: "December", short: "Dec" },
] as const;

export const SCE_QUARTERS = [
  { value: 1, label: "Q1 (Jan–Mar)", short: "Q1" },
  { value: 2, label: "Q2 (Apr–Jun)", short: "Q2" },
  { value: 3, label: "Q3 (Jul–Sep)", short: "Q3" },
  { value: 4, label: "Q4 (Oct–Dec)", short: "Q4" },
] as const;

export function getSCEAvailableYears(): number[] {
  const currentYear = Math.max(new Date().getFullYear(), 2026);
  const years: number[] = [];
  for (let y = currentYear + 1; y >= 2020; y--) {
    years.push(y);
  }
  return years;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

function parseYMD(dateStr: string): { year: number; month: number; day: number } {
  const parts = dateStr.split("-").map(Number);
  if (parts.length === 3 && !parts.some(Number.isNaN)) {
    return { year: parts[0], month: parts[1], day: parts[2] };
  }
  const d = new Date(dateStr);
  return {
    year: d.getFullYear() || 2026,
    month: (d.getMonth() || 0) + 1,
    day: d.getDate() || 1,
  };
}

export function getDaysCount(startDateStr: string, endDateStr: string): number {
  const s = parseYMD(startDateStr);
  const e = parseYMD(endDateStr);
  const start = new Date(s.year, s.month - 1, s.day);
  const end = new Date(e.year, e.month - 1, e.day);
  const diffTime = Math.abs(end.getTime() - start.getTime());
  return Math.round(diffTime / (1000 * 60 * 60 * 24)) + 1;
}

export function computeDateRange(
  viewBy: SCEViewBy,
  baseDateStr: string,
  customStartDate?: string,
  customEndDate?: string
): PeriodDateRange {
  if (viewBy === "Custom" && customStartDate && customEndDate) {
    const safeEnd = customEndDate < customStartDate ? customStartDate : customEndDate;
    return {
      startDate: customStartDate,
      endDate: safeEnd,
      daysCount: getDaysCount(customStartDate, safeEnd),
      label: `${customStartDate} – ${safeEnd}`,
      isToDate: false,
    };
  }

  const { year, month } = parseYMD(baseDateStr);

  if (viewBy === "Monthly") {
    const lastDay = daysInMonth(year, month);
    const startStr = `${year}-${pad2(month)}-01`;
    const endStr = `${year}-${pad2(month)}-${pad2(lastDay)}`;
    const monthName = SCE_MONTHS[month - 1]?.label || String(month);

    return {
      startDate: startStr,
      endDate: endStr,
      daysCount: getDaysCount(startStr, endStr),
      label: `${monthName} ${year}`,
      isToDate: false,
    };
  }

  if (viewBy === "Quarterly") {
    const quarter = Math.floor((month - 1) / 3) + 1; // 1..4
    const startMonth = (quarter - 1) * 3 + 1;
    const endMonth = quarter * 3;
    const lastDay = daysInMonth(year, endMonth);

    const startStr = `${year}-${pad2(startMonth)}-01`;
    const endStr = `${year}-${pad2(endMonth)}-${pad2(lastDay)}`;

    return {
      startDate: startStr,
      endDate: endStr,
      daysCount: getDaysCount(startStr, endStr),
      label: `Q${quarter} ${year}`,
      isToDate: false,
    };
  }

  // Annually (Full Fiscal Year Jan 1 – Dec 31)
  const startStr = `${year}-01-01`;
  const endStr = `${year}-12-31`;

  return {
    startDate: startStr,
    endDate: endStr,
    daysCount: getDaysCount(startStr, endStr),
    label: `FY ${year}`,
    isToDate: false,
  };
}

export function stepPeriod(
  viewBy: SCEViewBy,
  currentDateStr: string,
  direction: "prev" | "next"
): string {
  const { year, month } = parseYMD(currentDateStr);
  const delta = direction === "next" ? 1 : -1;
  const maxYear = Math.max(new Date().getFullYear(), 2026) + 1;

  let nextYear = year;
  let nextMonth = month;

  if (viewBy === "Monthly") {
    const totalMonths = year * 12 + (month - 1) + delta;
    nextYear = Math.floor(totalMonths / 12);
    nextMonth = (totalMonths % 12) + 1;
  } else if (viewBy === "Quarterly") {
    const currentQ = Math.floor((month - 1) / 3); // 0..3
    const totalQuarters = year * 4 + currentQ + delta;
    nextYear = Math.floor(totalQuarters / 4);
    nextMonth = ((totalQuarters % 4) + 1) * 3;
  } else {
    nextYear = year + delta;
    nextMonth = 12;
  }

  if (nextYear < 2020) {
    return "2020-01-31";
  }
  if (nextYear > maxYear) {
    return `${maxYear}-12-31`;
  }

  const lastDay = daysInMonth(nextYear, nextMonth);
  return `${nextYear}-${pad2(nextMonth)}-${pad2(lastDay)}`;
}

export function getComparisonDateRange(
  startDateStr: string,
  endDateStr: string,
  mode: "previous_period" | "same_period_last_year"
): { startDate: string; endDate: string } {
  const s = parseYMD(startDateStr);
  const e = parseYMD(endDateStr);

  if (mode === "same_period_last_year") {
    const prevSYear = s.year - 1;
    const prevEYear = e.year - 1;
    const clampedSDay = Math.min(s.day, daysInMonth(prevSYear, s.month));
    const clampedEDay = Math.min(e.day, daysInMonth(prevEYear, e.month));
    return {
      startDate: `${prevSYear}-${pad2(s.month)}-${pad2(clampedSDay)}`,
      endDate: `${prevEYear}-${pad2(e.month)}-${pad2(clampedEDay)}`,
    };
  }

  // Previous period: shift back by same duration
  const days = getDaysCount(startDateStr, endDateStr);
  const prevEnd = new Date(s.year, s.month - 1, s.day);
  prevEnd.setDate(prevEnd.getDate() - 1);
  const prevStart = new Date(prevEnd);
  prevStart.setDate(prevStart.getDate() - days + 1);

  return {
    startDate: `${prevStart.getFullYear()}-${pad2(prevStart.getMonth() + 1)}-${pad2(prevStart.getDate())}`,
    endDate: `${prevEnd.getFullYear()}-${pad2(prevEnd.getMonth() + 1)}-${pad2(prevEnd.getDate())}`,
  };
}
