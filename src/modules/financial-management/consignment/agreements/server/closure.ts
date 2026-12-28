import "server-only";
import { z } from "zod";
import { AgreementFailure, query } from "./directus";
import type { AgreementClosureBlocker, AgreementClosureReadiness } from "../../agreement-types";

const statusShape = { status: z.string() };
const documentShape = { document_id: z.coerce.string() };
const feeShape = { schedule_id: z.coerce.string() };

export async function closureBlockers(agreementId: string): Promise<AgreementClosureBlocker[]> {
  const blockers: AgreementClosureBlocker[] = [];
  try {
    const pending = await query("consignment_document", documentShape, {
      agreement_id: { _eq: agreementId }, status: { _in: ["DRAFT", "PENDING"] },
    }, { page: 1, pageSize: 1 });
    if (pending.total > 0) {
      blockers.push({ code: "PENDING_DOCUMENTS", message: "Pending agreement documents must be resolved first." });
    }
    const outstanding = await query("consignment_document", documentShape, {
      agreement_id: { _eq: agreementId }, status: { _nin: ["DRAFT", "PENDING", "VOIDED", "REJECTED"] },
    }, { page: 1, pageSize: 1 });
    if (outstanding.total > 0) {
      blockers.push({
        code: "OUTSTANDING_CONSIGNMENT_ACTIVITY",
        message: "Posted shipment, sale, return, or fee records exist. Stock and financial clearance cannot be verified until posting and settlement features are implemented.",
      });
    }
    const unpaidFees = await query("consignment_listing_fee_schedule", feeShape, {
      remaining_amount: { _gt: 0 },
      fee_document_line_id: { document_id: { agreement_id: { _eq: agreementId } } },
    }, { page: 1, pageSize: 1 });
    if (unpaidFees.total > 0) {
      blockers.push({ code: "OUTSTANDING_PREPAID_FEES", message: "Unamortized listing-fee balances must be cleared first." });
    }
  } catch {
    blockers.push({ code: "CLOSURE_CHECKS_UNAVAILABLE", message: "Closure dependency checks are unavailable. Retry after the database is available." });
  }
  return blockers;
}

export async function agreementClosureReadiness(id: string): Promise<AgreementClosureReadiness> {
  const { items: [row] } = await query("consignment_agreement", statusShape, { agreement_id: { _eq: id } });
  if (!row) throw new AgreementFailure(404, "Agreement not found.");
  if (row.status !== "ACTIVE") {
    return { canClose: false, blockers: [{ code: "AGREEMENT_NOT_ACTIVE", message: "Only Active agreements can be closed." }] };
  }
  const blockers = await closureBlockers(id);
  return { canClose: blockers.length === 0, blockers };
}
