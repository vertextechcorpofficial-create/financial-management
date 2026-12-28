import "server-only";

import { cooperativeAuditEvent } from "../../server/audit";
import { loanDigest, writeLoanCommand, type LoanActor } from "./loan-commands";
import { LoanError, readLoanForChange } from "./loans";
import { todayManila } from "../members/server/member-read";

export type LoanSubmitResult = { id: number; status: "PENDING"; duplicate?: boolean };

/** Explicitly submits a draft loan to Approvals once its required documents are on file. */
export async function submitLoanDraft(id: number, actor: LoanActor): Promise<LoanSubmitResult> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new LoanError(400, "Choose a valid loan.");
  const view = await readLoanForChange(id, todayManila(), true);
  if (view.loan.status !== "DRAFT") {
    throw new LoanError(409, "Only draft loans can be submitted for approval.", "LOAN_NOT_DRAFT");
  }
  if (view.loan.documents.blocks.length > 0) {
    throw new LoanError(409, "Upload all required documents before submitting for approval.", "LOAN_DOCUMENTS_INCOMPLETE");
  }
  const command = {
    loanId: id, type: "LOAN_SUBMITTED",
    key: `submit:${id}:${view.revision}`, hash: loanDigest([id, actor.actorId, view.revision]),
  };
  return writeLoanCommand(command, view.revision, actor, async now => {
    const audit = cooperativeAuditEvent(actor, {
      subject: { type: "LOAN", id }, action: "LOAN_SUBMITTED",
      before: { status: "DRAFT" }, after: { status: "PENDING" },
    }, now);
    return {
      result: { id, status: "PENDING" as const },
      changes: { status: "PENDING", last_event_id: { ...audit, actor_name: actor.actorName } },
    };
  });
}
