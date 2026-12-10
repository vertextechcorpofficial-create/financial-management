import type { DividendApproval, DividendWorkflow, DividendWorkflowStatus } from "./types";

export const editableDividendStatuses: readonly DividendWorkflowStatus[] = ["DRAFT", "REJECTED", "REVISION"];

export function dividendIsEditable(status: DividendWorkflowStatus) {
  return editableDividendStatuses.includes(status);
}

/**
 * Effective workflow state for a year: a posted run always wins, an approval
 * only applies while it still references the latest saved draft, and everything
 * else is a fresh draft.
 */
export function dividendWorkflowState(input: {
  posted: boolean;
  draftId: number | null;
  approval: DividendApproval | null;
}): Pick<DividendWorkflow, "status" | "resetValues"> {
  if (input.posted) return { status: "POSTED", resetValues: false };
  if (input.approval && input.draftId !== null && input.approval.draftId === input.draftId) {
    return {
      status: input.approval.status,
      resetValues: input.approval.status === "REJECTED",
    };
  }
  return { status: "DRAFT", resetValues: false };
}
