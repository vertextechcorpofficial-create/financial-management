import { statusText } from "./members/format";

// Approval requests and savings withdrawals share one status vocabulary in the Request queue.
export const REQUEST_STATUS_LABEL: Record<string, string> = {
  ALL: "All statuses",
  PENDING: "Pending",
  APPROVED: "Approved",
  RELEASED: "Released",
  REJECTED: "For revision",
  CANCELLED: "Cancelled",
};

export const requestStatusLabel = (value: string) => REQUEST_STATUS_LABEL[value] ?? statusText(value);

export const DIVIDEND_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  PENDING: "For approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  REVISION: "For revision",
  POSTED: "Posted",
};

export const dividendStatusLabel = (value: string) => DIVIDEND_STATUS_LABEL[value] ?? statusText(value);
