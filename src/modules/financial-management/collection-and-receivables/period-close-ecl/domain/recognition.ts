import { isIsoDate } from "./period";

export type RevenueSchedule = {
  id: string;
  companyId: number;
  sourceEntryId: string;
  obligationKind: "subscription" | "service";
  obligationId: string;
  startDate: string;
  endDate: string;
  amountCents: number;
  reason: string;
};

export function validateRevenueSchedule(schedule: RevenueSchedule) {
  if (!schedule.id || !Number.isSafeInteger(schedule.companyId) || schedule.companyId <= 0 || !schedule.sourceEntryId ||
      !["subscription", "service"].includes(schedule.obligationKind) || !schedule.obligationId ||
      !isIsoDate(schedule.startDate) || !isIsoDate(schedule.endDate) || schedule.endDate < schedule.startDate ||
      !Number.isSafeInteger(schedule.amountCents) || schedule.amountCents <= 0 || !schedule.reason.trim() || schedule.reason.length > 500) {
    throw new Error("A verified obligation, funding journal, service dates, positive whole-cent amount and reason are required.");
  }
}

// Inclusive service days; cumulative rounding leaves no residual cent at expiry
// and produces the same total for daily runs and a single catch-up run.
export function earnedRevenueCents(schedule: RevenueSchedule, throughDate: string): number {
  validateRevenueSchedule(schedule);
  if (!isIsoDate(throughDate)) throw new Error("Recognition cutoff must be an ISO calendar date.");
  if (throughDate < schedule.startDate) return 0;
  if (throughDate >= schedule.endDate) return schedule.amountCents;
  const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86400000;
  const duration = BigInt(day(schedule.endDate) - day(schedule.startDate) + 1);
  const elapsed = BigInt(day(throughDate) - day(schedule.startDate) + 1);
  return Number((BigInt(schedule.amountCents) * elapsed + duration / 2n) / duration);
}
