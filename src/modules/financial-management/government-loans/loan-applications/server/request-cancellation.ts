import "server-only";

import { z } from "zod";
import { GOVERNMENT_LOAN_CHANGE_INSTRUCTIONS, GOVERNMENT_LOAN_PAYROLL_RESULTS } from "./directus";
import { readEnrollmentRows, readGroups } from "./enrollment-sources";
import { hasPayrollLease, readPayrollHandoff } from "./payroll-handoff-store";
import { canCancelRequest } from "./request-rules";
import type { RequestStatus } from "./types-requests";

const instruction = z.object({ id: z.string(), action: z.string(), state: z.string() });

export async function cancellationCheck(row: {
  id: number; status: RequestStatus; requested_at: string | null; payroll_loan_id: number | null;
  enrollment: { installmentsPaid: number; priorLoanId?: number | null } | null;
}) {
  if (!row.requested_at || !canCancelRequest(row.status)) return null;
  if (!row.enrollment && !row.payroll_loan_id && ["REQUESTED", "APPROVED"].includes(row.status)) {
    return { policy: { blocker: null, requiresStop: false, renewal: false }, patch: {}, handoffState: null };
  }

  const [result, changes, handoff, payroll] = await Promise.all([
    readEnrollmentRows(GOVERNMENT_LOAN_PAYROLL_RESULTS, z.object({ id: z.unknown() }), "id",
      { request_id: { _eq: row.id }, amount: { _gt: 0 }, status: { _in: ["D", "P"] } }, 1),
    readGroups<z.output<typeof instruction>, number>(GOVERNMENT_LOAN_CHANGE_INSTRUCTIONS, instruction,
      [row.id], ids => ({ request_id: { _in: ids } }), "id"),
    readPayrollHandoff(row.id),
    row.payroll_loan_id ? readEnrollmentRows("benefit_loans",
      z.object({ paid_installments: z.coerce.number().nonnegative().nullable(), status: z.string().nullable() }),
      "paid_installments,status", { loan_id: { _eq: row.payroll_loan_id } }, 1) : [],
  ]);

  const paid = Boolean(row.enrollment?.installmentsPaid || result.length || payroll[0]?.paid_installments ||
    payroll[0]?.status === "PAID" || changes.some(item => item.action === "PAID_DIRECTLY"));
  // Activation queues the file. Only export or delivery puts it in Payroll's hands.
  const requiresStop = Boolean(row.payroll_loan_id || (handoff
    ? handoff.delivery.lastExportedAt || handoff.delivery.acknowledgements.length ||
      !["QUEUED", "CANCELLED"].includes(handoff.state)
    : row.status === "ACTIVE"));
  const renewal = Boolean(handoff?.payload.stop || row.enrollment?.priorLoanId);
  const blocker = paid ? "A payment is recorded. This request can no longer be cancelled."
    : row.payroll_loan_id && !payroll.length ? "The linked Payroll loan could not be verified."
    : handoff && hasPayrollLease(handoff) ? "Payroll delivery is in progress. Refresh before cancelling."
    : null;
  const pending = changes.filter(item => ["QUEUED", "RETRYABLE", "EXPORTED", "REVERSING"].includes(item.state));
  return {
    policy: { blocker, requiresStop, renewal }, handoffState: handoff?.state ?? null,
    patch: {
      ...(handoff ? { payroll_handoffs: { update: [{
        id: handoff.id, state: "CANCELLED", prior_payroll_loan_id: null, updated_at: new Date().toISOString(),
      }] } } : {}),
      ...(pending.length ? { change_instructions: { update: pending.map(({ id }) => ({ id, state: "CANCELLED" })) } } : {}),
    },
  };
}
