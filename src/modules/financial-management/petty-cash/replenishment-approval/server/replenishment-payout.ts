import "server-only";

import { z } from "zod";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { replenishmentPreviewToken } from "./replenishment-preview";
import { decidedReplenishmentReview, savedReplenishment } from "./replenishment-reads";

const Input = z.strictObject({
  requestId: fundRequestKey,
  version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  date: z.iso.date(),
  amount: z.string().regex(/^-?(?:0|[1-9]\d{0,15})\.\d{2}$/),
  reference: z.string().trim().min(1).max(100),
});
const Result = z.object({ replenishmentId: directusId, version: z.number().int().nonnegative() });
const Receipt = z.object({
  actor_user_id: directusId, operation: z.string(), workspace: z.string(),
  payload_hash: z.string(), state: z.string(), result_json: z.unknown(),
});
const workspace = "replenishment-approval", operation = "REPLENISHMENT_PAID";

export async function confirmReplenishmentPayout(id: string, body: unknown, actor: number, canViewJournal: boolean, signal: AbortSignal) {
  const owner = directusId.safeParse(id), parsed = Input.safeParse(body);
  if (!owner.success || !parsed.success)
    throw new FundCommandError(400, "VALIDATION_FAILED", "Enter the payout date, full signed amount, and funding reference.");
  const input = parsed.data;
  const inputHash = replenishmentPreviewToken({ actor, operation, workspace, id: owner.data, input });
  const changed = () => new FundCommandError(409, "CONFLICT", "The payout is no longer awaiting confirmation or its amount changed. Reload the request.");
  async function completed(result: z.output<typeof Result>) {
    const request = await savedReplenishment(String(result.replenishmentId), signal);
    if (!request || request.version !== result.version || request.payout?.state !== "CONFIRMED") throw changed();
    return decidedReplenishmentReview(request, canViewJournal, signal);
  }
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), limit: "1",
      filter: JSON.stringify({ request_key: { _eq: input.requestId } }),
    }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.operation !== operation || receipt.workspace !== workspace || receipt.payload_hash !== inputHash)
      throw new FundCommandError(409, "CONFLICT", "This request ID was used for a different operation.");
    if (receipt.state !== "COMPLETED") throw new FundCommandError(409, "CONFLICT", "This payout is still being processed.");
    return completed(Result.parse(receipt.result_json));
  }
  const prior = await replay();
  if (prior) return prior;
  const request = await savedReplenishment(id, signal);
  if (!request) throw new FundCommandError(404, "NOT_FOUND", "Replenishment not found.");
  if (request.state !== "POSTED" || request.version !== input.version || request.payout?.state !== "AWAITING" ||
    request.payout.amount !== input.amount) throw changed();
  try {
    const result = await submitPettyCashCommand("petty_cash_replenishment_payouts", z.object({ result_json: Result }), {
      request_key: input.requestId, actor_user_id: actor, replenishment_id: owner.data, source_version: input.version,
      input_hash: inputHash, payout_date: input.date, payout_amount: input.amount, payout_reference: input.reference,
    }, signal);
    return completed(result.result_json);
  } catch (error) {
    const result = await replay();
    if (result) return result;
    if (error instanceof Error && error.message.startsWith("PCF:REPLENISHMENT_PAYOUT_")) {
      const message = error.message === "PCF:REPLENISHMENT_PAYOUT_PERIOD_CLOSED"
        ? "Choose a payout date in an open accounting period."
        : error.message === "PCF:REPLENISHMENT_PAYOUT_ACCOUNT_UNAVAILABLE"
          ? "The approved clearing or funding account is unavailable."
          : "The date or current cash balance does not allow this payout. Reload and review the request.";
      throw new FundCommandError(409, "CONFLICT", message);
    }
    throw error;
  }
}
