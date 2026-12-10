import type { CountAdjustment, CountReconciliation } from "../replenishment-types";
import { voucherCents } from "./voucherMoney";

export function isReimbursable(adjustment: CountAdjustment, calculationVersion?: number) {
  if (calculationVersion != null && calculationVersion < 3) return true;
  return typeof adjustment.reimbursable === "boolean" ? adjustment.reimbursable : adjustment.role === "CASH_OVER_SHORT";
}

export function excludedAdjustments(reconciliation: CountReconciliation | null | undefined): CountAdjustment[] {
  if (!reconciliation) return [];
  return reconciliation.adjustments.filter(adjustment => !isReimbursable(adjustment, reconciliation.calculationVersion));
}

export function includedAdjustments(reconciliation: CountReconciliation | null | undefined): CountAdjustment[] {
  if (!reconciliation) return [];
  return reconciliation.adjustments.filter(adjustment => isReimbursable(adjustment, reconciliation.calculationVersion));
}

export function varianceTotal(adjustments: CountAdjustment[]) {
  const cents = adjustments.reduce((total, adjustment) => total + voucherCents(adjustment.variance), 0n);
  const positive = cents < 0n ? -cents : cents;
  return `${cents < 0n ? "-" : ""}${positive / 100n}.${String(positive % 100n).padStart(2, "0")}`;
}

export function custodianVarianceLabel(adjustments: CountAdjustment[]) {
  const roles = new Set(adjustments.map(adjustment => adjustment.role));
  if (roles.size === 1 && roles.has("DUE_FROM_CUSTODIAN")) return "Custodian receivable";
  if (roles.size === 1 && roles.has("DUE_TO_CUSTODIAN")) return "Custodian payable";
  return "Custodian receivable / payable";
}

export function exclusionLabel(adjustments: CountAdjustment[]) {
  return `${custodianVarianceLabel(adjustments)} — excluded from reimbursement`;
}
