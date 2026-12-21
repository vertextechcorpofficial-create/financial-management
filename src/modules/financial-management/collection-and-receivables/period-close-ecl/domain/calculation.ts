import type { AgingRecord } from "../../workflow-workspace/production";

export type EclRate = {
  minDays: number;
  maxDays: number | null;
  rateBps: number;
};

export function calculateEcl(rows: AgingRecord[], rates: EclRate[]) {
  return rows.map((row) => {
    const rate = rates.find((candidate) => row.daysOverdue >= candidate.minDays && (candidate.maxDays === null || row.daysOverdue <= candidate.maxDays));
    const eclCents = rate ? Number((BigInt(row.openAmountCents) * BigInt(rate.rateBps) + 5000n) / 10000n) : 0;
    return { ...row, eclRateBps: rate?.rateBps ?? null, eclCents };
  });
}
