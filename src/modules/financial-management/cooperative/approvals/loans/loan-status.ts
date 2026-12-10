import { statusText } from "../../shared/format";

// Loan status labels. The stored value stays REJECTED; only the wording changes.
export const LOAN_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  PENDING: "For approval",
  APPROVED: "For release",
  ACTIVE: "Active",
  FULLY_PAID: "Fully paid",
  REJECTED: "For revision",
  DEFAULTED: "Defaulted",
  PAST_DUE: "Past due",
  MISSING_DOCS: "Missing docs",
};

export const loanStatusLabel = (value: string) => LOAN_STATUS_LABEL[value] ?? statusText(value);
