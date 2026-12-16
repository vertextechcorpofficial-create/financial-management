import { CFSCompareOption, CFSViewBy } from "../types";

export const CFS_MONTHS = [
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

export const CFS_QUARTERS = [
  { value: 1, label: "Q1 (Jan–Mar)", short: "Q1" },
  { value: 2, label: "Q2 (Apr–Jun)", short: "Q2" },
  { value: 3, label: "Q3 (Jul–Sep)", short: "Q3" },
  { value: 4, label: "Q4 (Oct–Dec)", short: "Q4" },
] as const;

export function getAvailableYears(): number[] {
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

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const m = CFS_MONTHS[month - 1];
  if (!m || Number.isNaN(day) || Number.isNaN(year)) return isoDate;
  return `${m.short} ${day}, ${year}`;
}

export function formatDateRangeLabel(startDate: string, endDate: string): string {
  const sParts = startDate.split("-");
  const eParts = endDate.split("-");
  if (sParts.length !== 3 || eParts.length !== 3) {
    return `${startDate} – ${endDate}`;
  }
  const sYear = Number(sParts[0]);
  const sMonth = Number(sParts[1]);
  const sDay = Number(sParts[2]);
  const eYear = Number(eParts[0]);
  const eMonth = Number(eParts[1]);
  const eDay = Number(eParts[2]);

  const sm = CFS_MONTHS[sMonth - 1]?.short;
  const em = CFS_MONTHS[eMonth - 1]?.short;
  if (!sm || !em) return `${startDate} – ${endDate}`;

  if (sYear === eYear) {
    return `${sm} ${sDay} – ${em} ${eDay}, ${eYear}`;
  }
  return `${sm} ${sDay}, ${sYear} – ${em} ${eDay}, ${eYear}`;
}

export interface ComputedCFSPeriod {
  viewBy: CFSViewBy;
  startDate: string;
  endDate: string;
  periodDate: string;
  periodLabel: string;
  dateRangeLabel: string;
  compareStartDate: string;
  compareEndDate: string;
  comparePeriodLabel: string;
}

export function computeCFSComparison(
  viewBy: CFSViewBy,
  startDate: string,
  endDate: string,
  compareOption: CFSCompareOption,
): { compareStartDate: string; compareEndDate: string; comparePeriodLabel: string } {
  const [sYear, sMonth, sDay] = startDate.split("-").map(Number);
  const [eYear, eMonth, eDay] = endDate.split("-").map(Number);

  if (compareOption === "previous_year" || viewBy === "Annually") {
    const prevSYear = sYear - 1;
    const prevEYear = eYear - 1;
    const clampedEDay = Math.min(eDay, daysInMonth(prevEYear, eMonth));
    const compareStartDate = `${prevSYear}-${pad2(sMonth)}-${pad2(Math.min(sDay, daysInMonth(prevSYear, sMonth)))}`;
    const compareEndDate = `${prevEYear}-${pad2(eMonth)}-${pad2(clampedEDay)}`;
    const comparePeriodLabel =
      viewBy === "Annually"
        ? `Previous year (FY ${prevSYear})`
        : `Same period last year (${formatDateRangeLabel(compareStartDate, compareEndDate)})`;
    return { compareStartDate, compareEndDate, comparePeriodLabel };
  }

  // previous_period
  if (viewBy === "Monthly") {
    const prevMonth = sMonth === 1 ? 12 : sMonth - 1;
    const prevYear = sMonth === 1 ? sYear - 1 : sYear;
    const lastDay = daysInMonth(prevYear, prevMonth);
    const compareStartDate = `${prevYear}-${pad2(prevMonth)}-01`;
    const compareEndDate = `${prevYear}-${pad2(prevMonth)}-${pad2(lastDay)}`;
    const mName = CFS_MONTHS[prevMonth - 1]?.short || "";
    return {
      compareStartDate,
      compareEndDate,
      comparePeriodLabel: `Previous month (${mName} ${prevYear})`,
    };
  }

  if (viewBy === "Quarterly") {
    const currentQ = Math.floor((sMonth - 1) / 3) + 1;
    const prevQ = currentQ === 1 ? 4 : currentQ - 1;
    const prevYear = currentQ === 1 ? sYear - 1 : sYear;
    const qStartMonth = (prevQ - 1) * 3 + 1;
    const qEndMonth = prevQ * 3;
    const lastDay = daysInMonth(prevYear, qEndMonth);
    const compareStartDate = `${prevYear}-${pad2(qStartMonth)}-01`;
    const compareEndDate = `${prevYear}-${pad2(qEndMonth)}-${pad2(lastDay)}`;
    return {
      compareStartDate,
      compareEndDate,
      comparePeriodLabel: `Previous quarter (Q${prevQ} ${prevYear})`,
    };
  }

  // Custom: shift back by same day duration
  const start = new Date(sYear, sMonth - 1, sDay);
  const end = new Date(eYear, eMonth - 1, eDay);
  const diffDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1);
  const prevEnd = new Date(start);
  prevEnd.setDate(prevEnd.getDate() - 1);
  const prevStart = new Date(prevEnd);
  prevStart.setDate(prevStart.getDate() - diffDays + 1);

  const compareStartDate = `${prevStart.getFullYear()}-${pad2(prevStart.getMonth() + 1)}-${pad2(prevStart.getDate())}`;
  const compareEndDate = `${prevEnd.getFullYear()}-${pad2(prevEnd.getMonth() + 1)}-${pad2(prevEnd.getDate())}`;

  return {
    compareStartDate,
    compareEndDate,
    comparePeriodLabel: `Previous period (${formatDateRangeLabel(compareStartDate, compareEndDate)})`,
  };
}

export function buildMonthlyPeriod(
  year: number,
  month: number,
  compareOption: CFSCompareOption = "previous_period",
): ComputedCFSPeriod {
  const lastDay = daysInMonth(year, month);
  const startDate = `${year}-${pad2(month)}-01`;
  const endDate = `${year}-${pad2(month)}-${pad2(lastDay)}`;
  const m = CFS_MONTHS[month - 1];
  const periodLabel = `${m?.label || month} ${year}`;
  const dateRangeLabel = formatDateRangeLabel(startDate, endDate);
  const comp = computeCFSComparison("Monthly", startDate, endDate, compareOption);

  return {
    viewBy: "Monthly",
    startDate,
    endDate,
    periodDate: endDate,
    periodLabel,
    dateRangeLabel,
    ...comp,
  };
}

export function buildQuarterlyPeriod(
  year: number,
  quarter: number,
  compareOption: CFSCompareOption = "previous_period",
): ComputedCFSPeriod {
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = quarter * 3;
  const lastDay = daysInMonth(year, endMonth);
  const startDate = `${year}-${pad2(startMonth)}-01`;
  const endDate = `${year}-${pad2(endMonth)}-${pad2(lastDay)}`;
  const periodLabel = `Q${quarter} ${year}`;
  const dateRangeLabel = formatDateRangeLabel(startDate, endDate);
  const comp = computeCFSComparison("Quarterly", startDate, endDate, compareOption);

  return {
    viewBy: "Quarterly",
    startDate,
    endDate,
    periodDate: endDate,
    periodLabel,
    dateRangeLabel,
    ...comp,
  };
}

export function buildAnnualPeriod(
  year: number,
  compareOption: CFSCompareOption = "previous_year",
): ComputedCFSPeriod {
  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;
  const periodLabel = `FY ${year}`;
  const dateRangeLabel = formatDateRangeLabel(startDate, endDate);
  const comp = computeCFSComparison("Annually", startDate, endDate, compareOption);

  return {
    viewBy: "Annually",
    startDate,
    endDate,
    periodDate: endDate,
    periodLabel,
    dateRangeLabel,
    ...comp,
  };
}

export function buildCustomPeriod(
  startDate: string,
  endDate: string,
  compareOption: CFSCompareOption = "previous_period",
): ComputedCFSPeriod {
  const safeEnd = endDate < startDate ? startDate : endDate;
  const dateRangeLabel = formatDateRangeLabel(startDate, safeEnd);
  const comp = computeCFSComparison("Custom", startDate, safeEnd, compareOption);

  return {
    viewBy: "Custom",
    startDate,
    endDate: safeEnd,
    periodDate: safeEnd,
    periodLabel: "Custom Range",
    dateRangeLabel,
    ...comp,
  };
}
