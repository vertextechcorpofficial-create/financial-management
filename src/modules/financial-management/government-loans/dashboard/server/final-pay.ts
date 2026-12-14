import { centavos } from "./contract";
import type { MonthlyResult } from "./monthly-payroll";
import { amountFromCentavos } from "./position";

export function finalPayEvidence(history: MonthlyResult[], statement?: {
  id: string; statement_date: string; balance: string;
}) {
  const result = history.filter(item => item.status === "X").sort((a, b) => b.month.localeCompare(a.month))[0];
  if (!result) return null;
  const difference = centavos(result.expected) - centavos(result.amount);
  const cutoff = result.evidence.map(item => item.cutoff).sort().at(-1);
  const proof = difference > 0n && cutoff && statement && statement.statement_date > cutoff &&
    centavos(statement.balance) === 0n ? statement : null;
  return {
    expected: result.expected, withheld: result.amount, cutoff,
    shortfall: amountFromCentavos(difference > 0n ? difference : 0n),
    unpaid: amountFromCentavos(difference > 0n && !proof ? difference : 0n),
    settlementStatementId: proof?.id ?? null, settledOn: proof?.statement_date ?? null,
  };
}
