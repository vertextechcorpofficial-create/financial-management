import "server-only";

import { z } from "zod";
import { revisionDraftFromLoan, type RevisionDraft } from "../loan-revision";
import { cooperativeAuditEvent } from "../../server/audit";
import { assessLoanEnrollment, loanDraftSchema } from "./loan-enrollment";
import { findLoanCommand, loanDigest, staleLoanReview, writeLoanCommand, type LoanActor } from "./loan-commands";
import { LoanError, hasBlockingDocumentGap, readLoanForChange } from "./loans";
import { todayManila } from "../members/server/member-read";

const submission = z.object({
  draft: loanDraftSchema,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  requestKey: z.uuid(),
  signed: z.literal(true, { error: "Confirm that the member signed the revised agreement." }),
  revision: z.number().int().nonnegative(),
});

export type LoanRevisionResult = {
  id: number; loanNo: string; agreementNo: string; status: "DRAFT" | "PENDING"; duplicate?: boolean;
};

export type LoanRevisionSeed = {
  canRevise: true; message: null; revision: number;
  loan: {
    id: number; loanNo: string; agreementNo: string;
    member: { id: number; employeeNumber: string; name: string; department: string | null };
  };
  draft: RevisionDraft; reason: string | null;
} | {
  canRevise: false; message: string; revision: number;
  loan: null; draft: null; reason: null;
};

function inputError(error: z.ZodError) {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.filter(part => part !== "draft").join(".");
    fields[path || "form"] = issue.message;
  }
  return new LoanError(422, "Check the loan details.", "LOAN_INPUT", fields);
}

export async function getLoanRevision(id: number): Promise<LoanRevisionSeed> {
  const { loan, revision } = await readLoanForChange(id, todayManila());
  if (loan.status !== "REJECTED") {
    return {
      canRevise: false, message: "This loan is not waiting for revision.", revision,
      loan: null, draft: null, reason: null,
    };
  }
  return {
    canRevise: true, message: null, revision,
    loan: {
      id: loan.id, loanNo: loan.loanNo, agreementNo: loan.agreementNo,
      member: {
        id: loan.memberId, employeeNumber: loan.memberNo ?? String(loan.memberId),
        name: loan.memberName, department: loan.department,
      },
    },
    draft: revisionDraftFromLoan({
      productId: loan.productId, productKind: loan.productKind, principal: loan.principal, rate: loan.rate,
      method: loan.method, months: loan.months, frequency: loan.frequency, mode: loan.mode,
      itemId: loan.itemId, itemQuantity: loan.itemQuantity, releaseMethod: loan.releaseMethod, purpose: loan.purpose,
    }),
    reason: loan.decisionReason,
  };
}

export async function reviseLoan(id: number, payload: unknown, actor: LoanActor) {
  const parsed = submission.safeParse(payload);
  if (!parsed.success) throw inputError(parsed.error);
  const { draft, fingerprint, requestKey, revision } = parsed.data;

  const command = { loanId: id, type: "LOAN_REVISION", key: requestKey, hash: loanDigest([id, actor.actorId, parsed.data]) };
  const prior = await findLoanCommand<LoanRevisionResult>(command);
  if (prior) return prior;

  const { loan, revision: current } = await readLoanForChange(id, todayManila());
  if (loan.status !== "REJECTED") {
    throw new LoanError(409, "This loan is not waiting for revision.", "LOAN_NOT_REVISABLE");
  }
  if (revision !== current) throw staleLoanReview();
  if (draft.memberId !== loan.memberId) {
    throw new LoanError(422, "The borrower cannot be changed. Enroll a new loan instead.", "LOAN_INPUT", {
      memberId: "The borrower cannot be changed.",
    });
  }

  const assessment = await assessLoanEnrollment(draft);
  if (fingerprint !== assessment.fingerprint) {
    throw new LoanError(409, "The assessment changed. Review the updated terms and confirm signing again.", "STALE_ASSESSMENT");
  }
  if (!assessment.canEnroll) {
    throw new LoanError(422, "Resolve the loan eligibility checks before resubmitting.", "NOT_ELIGIBLE");
  }

  const { snapshot } = assessment;
  const status = hasBlockingDocumentGap(snapshot) ? "DRAFT" as const : "PENDING" as const;
  const result: LoanRevisionResult = { id, loanNo: loan.loanNo, agreementNo: loan.agreementNo, status };
  const terms = { ...snapshot, loanNo: loan.loanNo, agreementNo: loan.agreementNo, signed: true, recordedBy: actor.actorId };

  return writeLoanCommand(command, current, actor, async now => {
    if (todayManila(now) !== snapshot.signingDate) throw staleLoanReview();
    const audit = cooperativeAuditEvent(actor, {
      subject: { type: "LOAN", id },
      action: "LOAN_REVISED",
      before: {
        productId: loan.productId, productCode: loan.productCode,
        principal: loan.principal, rate: String(Number(loan.productKind === "GOODS" ? loan.markup : loan.rate)),
        method: loan.method, months: loan.months, frequency: loan.frequency, mode: loan.mode,
        releaseMethod: loan.releaseMethod, purpose: loan.purpose, totalPayable: loan.totalPayable,
        status: loan.status, decisionReason: loan.decisionReason,
      },
      after: {
        productId: snapshot.productId, productCode: snapshot.productCode,
        principal: snapshot.principal, rate: snapshot.ratePercent,
        method: snapshot.method.toUpperCase(), months: snapshot.term,
        frequency: snapshot.frequency.toUpperCase(), mode: snapshot.mode.toUpperCase(),
        releaseMethod: snapshot.releaseMethod, purpose: snapshot.purpose || null,
        totalPayable: snapshot.pricing.totalPayable, status, decisionReason: null,
      },
    }, now);
    return {
      result,
      changes: {
        status,
        decision_reason: null,
        product_id: snapshot.productId,
        product_code: snapshot.productCode,
        product_name: snapshot.productName,
        product_kind: snapshot.kind,
        product_item_id: snapshot.item?.id ?? null,
        item_name: snapshot.item?.name ?? null,
        item_quantity: snapshot.item?.quantity ?? 1,
        principal: snapshot.principal,
        rate: snapshot.kind === "CASH" ? snapshot.ratePercent : "0.000000",
        markup: snapshot.kind === "GOODS" ? snapshot.ratePercent : "0.000000",
        method: snapshot.method.toUpperCase(),
        months: snapshot.term,
        frequency: snapshot.frequency.toUpperCase(),
        mode: snapshot.mode.toUpperCase(),
        purpose: snapshot.purpose || null,
        release_method: snapshot.releaseMethod,
        processing_fee: snapshot.processingFee,
        penalty_percent: snapshot.penaltyPercent,
        grace_days: snapshot.graceDays,
        total_payable: snapshot.pricing.totalPayable,
        agreement_signed: true,
        terms_snapshot: terms,
        policy_version_id: snapshot.policyVersionId ?? null,
        last_event_id: { ...audit, actor_name: actor.actorName },
      },
    };
  });
}
