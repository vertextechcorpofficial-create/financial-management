import "server-only";

import { z } from "zod";
import type { ReplenishmentReview } from "../replenishment-types";
import { directusId, readAllPettyCashRows, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { replenishmentPreviewToken } from "./replenishment-preview";
import { decidedReplenishmentReview, savedReplenishment } from "./replenishment-reads";

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Result = z.object({ rejectedId: directusId, version: revision });
const operation = "REPLENISHMENT_REJECTED", workspace = "replenishment-approval";

export async function rejectedReplenishmentResult(receipt: z.output<typeof Result>, canViewJournal: boolean, signal: AbortSignal) {
  const request = await savedReplenishment(String(receipt.rejectedId), signal);
  if (!request || request.version !== receipt.version || request.state !== "REJECTED") throw new Error("Completed rejection could not be loaded.");
  return decidedReplenishmentReview(request, canViewJournal, signal);
}

export async function rejectReplenishment(id: string, body: unknown, actor: number, canViewJournal: boolean, signal: AbortSignal) {
  const owner = directusId.safeParse(id);
  const validated = z.object({ requestId: fundRequestKey, version: revision, reason: z.string().trim().min(1).max(1000) }).safeParse(body);
  if (!owner.success || !validated.success) throw new FundCommandError(400, "INVALID_REQUEST", "Enter rejection remarks (up to 1,000 characters) and the current review version.");
  const input = validated.data;
  const hash = replenishmentPreviewToken({ actor, operation, workspace, payload: { id: owner.data, input } });
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", z.object({ actor_user_id: directusId, operation: z.string(),
      workspace: z.string(), state: z.string(), payload_hash: z.string(), result_json: z.unknown(),
    }), { fields: "actor_user_id,operation,workspace,state,payload_hash,result_json", limit: "1",
      filter: JSON.stringify({ request_key: { _eq: input.requestId } }),
    }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.operation !== operation || receipt.workspace !== workspace || receipt.payload_hash !== hash)
      throw new FundCommandError(409, "CONFLICT", "This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw new FundCommandError(409, "CONFLICT", "This request is still in progress. Check its status before retrying.");
    const result = Result.safeParse(receipt.result_json);
    if (result.success) return rejectedReplenishmentResult(result.data, canViewJournal, signal);
    const { record } = z.object({ record: z.custom<ReplenishmentReview>() }).parse(receipt.result_json);
    return { ...record, row: { ...record.row, canViewJournal } };
  }
  const prior = await replay();
  if (prior) return prior;
  const request = await savedReplenishment(id, signal);
  if (!request || request.state === "DRAFT") throw new FundCommandError(404, "NOT_FOUND", "Submitted replenishment not found.");
  if (request.state !== "PENDING" || request.version !== input.version)
    throw new FundCommandError(409, "CONFLICT", "This request changed. Reload the review.");
  try {
    const receipt = await submitPettyCashCommand("petty_cash_replenishment_rejections", z.object({ result_json: Result }), {
      request_key: input.requestId, actor_user_id: actor, replenishment_id: owner.data, source_version: input.version,
      reason: input.reason, input_hash: hash,
    }, signal);
    return rejectedReplenishmentResult(receipt.result_json, canViewJournal, signal);
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    const current = await savedReplenishment(id, signal);
    if (current?.state !== "PENDING" || current.version !== input.version)
      throw new FundCommandError(409, "CONFLICT", "This request changed. Reload the review.");
    const members = await readAllPettyCashRows("petty_cash_replenishment_items", z.object({
      state: z.string(), revision_id: directusId,
      voucher_id: z.object({ state: z.string(), current_revision_id: directusId.nullable(), fund_id: directusId }).nullable(),
    }), { fields: "state,revision_id,voucher_id.state,voucher_id.current_revision_id,voucher_id.fund_id",
      sort: "id", filter: JSON.stringify({ replenishment_id: { _eq: owner.data } }),
    }, signal);
    if (members.some(item => item.state !== "RESERVED" || item.voucher_id?.state !== "SUBMITTED"
      || item.voucher_id.current_revision_id !== item.revision_id || item.voucher_id.fund_id !== current.fundId))
      throw new FundCommandError(409, "CONFLICT", "The request's reserved vouchers changed. Reload the review.");
    throw failure;
  }
}
