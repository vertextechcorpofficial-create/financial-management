export type RevisionDraft = {
  productId: number;
  principal: string;
  itemId: string;
  quantity: string;
  rate: string;
  method: "diminishing" | "flat" | "upfront" | "markup";
  term: number;
  frequency: "monthly" | "cutoff";
  mode: "payroll" | "otc";
  releaseMethod: "CASH" | "PAYROLL" | "VENDOR";
  purpose: string;
};

export type RevisionLoan = {
  productId: number;
  productKind: "CASH" | "GOODS";
  principal: string;
  rate: string;
  method: string;
  months: number;
  frequency: string;
  mode: string;
  itemId: number | null;
  itemQuantity: number;
  releaseMethod: string | null;
  purpose: string | null;
};

const methods = new Set(["diminishing", "flat", "upfront", "markup"]);

// Strip trailing zeros so a stored 1.250000 passes the draft rate pattern.
function rateText(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? String(parsed) : "";
}

function releaseMethodOf(value: string | null): "CASH" | "PAYROLL" {
  return value?.trim().toUpperCase() === "CASH" ? "CASH" : "PAYROLL";
}

export function revisionDraftFromLoan(loan: RevisionLoan): RevisionDraft {
  const goods = loan.productKind === "GOODS";
  const method = loan.method.trim().toLowerCase();
  return {
    productId: loan.productId,
    principal: goods ? "" : loan.principal,
    itemId: goods && loan.itemId ? String(loan.itemId) : "",
    quantity: goods ? String(Math.max(1, loan.itemQuantity)) : "1",
    rate: goods ? "" : rateText(loan.rate),
    method: (methods.has(method) ? method : goods ? "markup" : "diminishing") as RevisionDraft["method"],
    term: loan.months,
    frequency: loan.frequency.trim().toUpperCase() === "MONTHLY" ? "monthly" : "cutoff",
    mode: loan.mode.trim().toUpperCase() === "OTC" ? "otc" : "payroll",
    releaseMethod: goods ? "VENDOR" : releaseMethodOf(loan.releaseMethod),
    purpose: loan.purpose ?? "",
  };
}
