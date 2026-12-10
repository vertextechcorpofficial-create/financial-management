import "server-only";

import { z } from "zod";
import type { ReplenishmentReview } from "../replenishment-types";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { decidedReplenishmentReview, savedReplenishment } from "./replenishment-reads";
import { replenishmentPreviewToken } from "./replenishment-preview";
import { prepareReplenishmentApproval } from "./replenishment-review";

const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Receipt = z.object({ approvedId: directusId, version });
const operation = "REPLENISHMENT_APPROVED", workspace = "replenishment-approval";

export async function approvedReplenishmentResult(receipt: z.output<typeof Receipt>, canViewJournal: boolean, signal: AbortSignal) {
  const request = await savedReplenishment(String(receipt.approvedId), signal);
  if (!request || request.version !== receipt.version || request.state !== "POSTED") throw new Error("Completed approval could not be loaded.");
  return decidedReplenishmentReview(request, canViewJournal, signal);
}

export async function approveReplenishment(id: string, body: unknown, actor: number, canViewJournal: boolean, signal: AbortSignal) {
  const owner = directusId.safeParse(id);
  const parsed = z.object({ requestId: fundRequestKey, version, reviewToken: z.string().regex(/^[a-f0-9]{64}$/),
    cashConfirmed: z.literal(true), remarks: z.string().trim().max(1000).default(""),
  }).safeParse(body);
  if (!owner.success || !parsed.success) throw new FundCommandError(400, "VALIDATION_FAILED", "Review the request and confirm the reimbursement and counted cash.");
  const input = parsed.data;
  const hash = replenishmentPreviewToken({ actor, operation, workspace, payload: { id: owner.data, input } });
  const changed = () => new FundCommandError(409, "CONFLICT", "The request, documents, accounts or accounting date changed. Reload the review.");
  async function replay() {
    const [saved] = await readPettyCashRows("petty_cash_requests", z.object({ actor_user_id: directusId, operation: z.string(), workspace: z.string(),
      payload_hash: z.string(), state: z.string(), result_json: z.unknown(),
    }), { fields: "actor_user_id,operation,workspace,payload_hash,state,result_json", limit: "1",
      filter: JSON.stringify({ request_key: { _eq: input.requestId } }),
    }, signal);
    if (!saved) return null;
    if (saved.actor_user_id !== actor || saved.workspace !== workspace || saved.operation !== operation || saved.payload_hash !== hash)
      throw new FundCommandError(409, "CONFLICT", "This request key was already used for different content or another actor.");
    if (saved.state !== "COMPLETED") throw new FundCommandError(409, "CONFLICT", "This request is still in progress. Check its status before retrying.");
    const receipt = Receipt.safeParse(saved.result_json);
    if (receipt.success) return approvedReplenishmentResult(receipt.data, canViewJournal, signal);
    const { record } = z.object({ record: z.custom<ReplenishmentReview>() }).parse(saved.result_json);
    return { ...record, row: { ...record.row, canViewJournal } };
  }
  const prior = await replay();
  if (prior) return prior;
  const request = await savedReplenishment(id, signal);
  if (!request || request.state === "DRAFT") throw new FundCommandError(404, "NOT_FOUND", "Submitted replenishment not found.");
  if (request.state !== "PENDING" || request.version !== input.version) throw changed();
  const { review, evidence } = await prepareReplenishmentApproval(request, canViewJournal, signal);
  if (!review.canApprove) throw new FundCommandError(409, "CONFLICT", review.blockers.join(" "));
  if (review.reviewToken !== input.reviewToken) throw changed();
  try {
    const result = await submitPettyCashCommand("petty_cash_replenishment_approvals", z.object({ result_json: Receipt }), {
      request_key: input.requestId, actor_user_id: actor, replenishment_id: owner.data, source_version: input.version,
      input_hash: hash, remarks: input.remarks, accounting_date: review.accountingDate, cash_confirmed: true,
      evidence: { ...evidence, snapshot: request.snapshot },
    }, signal);
    return approvedReplenishmentResult(result.result_json, canViewJournal, signal);
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    const current = await savedReplenishment(id, signal);
    if (current?.state !== "PENDING" || current.version !== input.version ||
      (await prepareReplenishmentApproval(current, canViewJournal, signal)).review.reviewToken !== input.reviewToken) throw changed();
    throw failure;
  }
}
