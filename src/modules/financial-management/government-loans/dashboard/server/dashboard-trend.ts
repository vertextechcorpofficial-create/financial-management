import { amountFromCentavos } from "./position";
import { centavos } from "./contract";
import { monthAfter } from "./monthly-payroll";
import type { PayrollReceipt } from "./payroll-month-store";
import type { RemittanceOverview } from "./remittance-records";

export type LoanTrendPoint = { month: string; amortization: string; withheld: string; remitted: string };

type Withholding = { receiptId: string; agencyId: number; amount: bigint };

/**
 * Builds the dashboard trend over the last recorded payroll months (newest last).
 * Amortization is the payroll-expected deduction, withheld the confirmed deduction,
 * and remitted the approved remittance per payroll month.
 */
export function buildLoanTrend({
  month,
  receipts,
  withholding,
  expectedTotals,
  payments,
  limit = 6,
}: {
  month: string;
  receipts: ReadonlyMap<string, PayrollReceipt>;
  withholding: readonly Withholding[];
  expectedTotals: ReadonlyMap<string, bigint>;
  payments: readonly RemittanceOverview[];
  limit?: number;
}): LoanTrendPoint[] {
  const monthByReceipt = new Map([...receipts].map(([period, receipt]) => [receipt.id, period]));
  const deducted = new Map<string, bigint>();
  for (const row of withholding) {
    const period = monthByReceipt.get(row.receiptId);
    if (period) deducted.set(period, (deducted.get(period) ?? 0n) + row.amount);
  }
  const remitted = new Map<string, bigint>();
  for (const row of payments) {
    if (row.state !== "APPROVED") continue;
    remitted.set(row.payroll_month, (remitted.get(row.payroll_month) ?? 0n) + centavos(row.withheld));
  }
  const months: string[] = [];
  for (let offset = 0, period = month; offset < limit; offset += 1, period = monthAfter(period, -1)) {
    if (receipts.has(period)) months.push(period);
  }
  return months.reverse().map(period => ({
    month: period,
    amortization: amountFromCentavos(expectedTotals.get(receipts.get(period)!.id) ?? 0n),
    withheld: amountFromCentavos(deducted.get(period) ?? 0n),
    remitted: amountFromCentavos(remitted.get(period) ?? 0n),
  }));
}
