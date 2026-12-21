import type { AgingRecord } from "../../workflow-workspace/production";

export type EclRate = {
  minDays: number;
  maxDays: number | null;
  rateBps: number;
};

export function parseEclRate(row: Record<string, unknown>): EclRate | null {
  const integer = (value: unknown) => value === null || value === undefined || value === "" ? null : Number.isSafeInteger(Number(value)) ? Number(value) : null;
  const bucket = String(row.bucket_code ?? "").toUpperCase().replace(/^DAYS?_?/, "").replace(/\s/g, "");
  const range = bucket.match(/^(\d+)[_-](\d+)$/);
  const open = bucket.match(/^(\d+)\+$/);
  const minDays = integer(row.min_days_overdue ?? row.bucket_min_days ?? row.days_from ?? row.min_days)
    ?? (bucket === "CURRENT" || bucket === "0" ? 0 : bucket === "OVER_90" ? 91 : range ? Number(range[1]) : open ? Number(open[1]) : null);
  const maxDays = integer(row.max_days_overdue ?? row.bucket_max_days ?? row.days_to ?? row.max_days)
    ?? (bucket === "CURRENT" || bucket === "0" ? 0 : range ? Number(range[2]) : null);
  const bps = row.loss_rate_bps ?? row.rate_bps ?? row.ecl_rate_bps;
  const percent = row.rate_percent ?? row.ecl_rate_percent ?? row.rate ?? row.ecl_rate;
  const rateBps = bps !== undefined && bps !== null ? integer(bps) : percent !== undefined && percent !== null ? Math.round(Number(percent) * 100) : null;
  if (minDays === null || minDays < 0 || (maxDays !== null && maxDays < minDays) || rateBps === null || !Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10000) return null;
  return { minDays, maxDays, rateBps };
}

export function calculateEcl(rows: AgingRecord[], rates: EclRate[]) {
  const buckets = [[0, 0], [1, 30], [31, 60], [61, 90], [91, null]];
  if (rates.length !== buckets.length || buckets.some(([min, max]) => rates.filter(rate => rate.minDays === min && rate.maxDays === max && Number.isSafeInteger(rate.rateBps) && rate.rateBps >= 0 && rate.rateBps <= 10000).length !== 1)) {
    throw new Error("Exactly five non-overlapping ECL buckets must cover current, 1-30, 31-60, 61-90 and over 90 days.");
  }
  return rows.map((row) => {
    if (!Number.isSafeInteger(row.openAmountCents) || row.openAmountCents < 0 || !Number.isSafeInteger(row.daysOverdue) || row.daysOverdue < 0) throw new Error(`Invalid aging basis for ${row.invoiceNo}.`);
    const matches = rates.filter((candidate) => row.daysOverdue >= candidate.minDays && (candidate.maxDays === null || row.daysOverdue <= candidate.maxDays));
    if (matches.length !== 1) throw new Error(`Exactly one ECL rate must cover ${row.daysOverdue} days overdue (${row.invoiceNo}).`);
    const rate = matches[0];
    const eclCents = rate ? Number((BigInt(row.openAmountCents) * BigInt(rate.rateBps) + 5000n) / 10000n) : 0;
    return { ...row, eclRateBps: rate?.rateBps ?? null, eclCents };
  });
}
