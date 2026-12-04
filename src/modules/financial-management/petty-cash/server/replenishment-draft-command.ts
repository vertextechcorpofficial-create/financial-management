import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { ReplenishmentRequest } from "../replenishment-types";
import { legacyDecimal } from "./cash-count-command";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "./directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";

const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Input = z.object({ requestId: fundRequestKey, version, countedCash: z.string().nullish(), approverId: directusId.nullish() });
const ReceiptResult = z.object({ record: z.custom<ReplenishmentRequest>(value => !!value && typeof value === "object" && "id" in value && "version" in value) });
const Saved = z.object({ actor_user_id: directusId, operation: z.string(), workspace: z.string(), payload_hash: z.string(),
  state: z.enum(["PENDING", "COMPLETED"]), result_json: z.unknown(),
});

// Preserve idempotency keys already written by the Spring implementation.
export function replenishmentDraftHash(actor: number, fundId: number, input: z.output<typeof Input>) {
  const json = '{"actor":' + legacyDecimal(actor) + ',"operation":"REPLENISHMENT_DRAFT_SAVED","payload":{"fundId":'
    + legacyDecimal(fundId) + ',"input":{"approverId":' + legacyDecimal(input.approverId ?? null) + ',"countedCash":'
    + JSON.stringify(input.countedCash ?? null) + ',"requestId":' + JSON.stringify(input.requestId) + ',"version":'
    + legacyDecimal(input.version) + '}},"workspace":"replenishment"}';
  return createHash("sha256").update(json).digest("hex");
}

export async function saveReplenishmentDraft(fund: string, input: unknown, actor: number, signal: AbortSignal) {
  const fundId = directusId.safeParse(fund), parsed = Input.safeParse(input);
  if (!fundId.success || !parsed.success) throw new FundCommandError(400, "INVALID_REQUEST", "Send the fund, draft version, and a stable request UUID.");
  const command = parsed.data, hash = replenishmentDraftHash(actor, fundId.data, command);
  async function replay() {
    const [saved] = await readPettyCashRows("petty_cash_requests", Saved, {
      fields: "actor_user_id,operation,workspace,payload_hash,state,result_json",
      filter: JSON.stringify({ request_key: { _eq: command.requestId } }), limit: "1",
    }, signal);
    if (!saved) return null;
    if (saved.actor_user_id !== actor || saved.operation !== "REPLENISHMENT_DRAFT_SAVED" || saved.workspace !== "replenishment" || saved.payload_hash !== hash)
      throw new FundCommandError(409, "CONFLICT", "This request key was already used for different content or another actor.");
    if (saved.state !== "COMPLETED") throw new FundCommandError(409, "CONFLICT", "This request is still in progress. Check its status before retrying.");
    return ReceiptResult.parse(saved.result_json).record;
  }
  const saved = await replay();
  if (saved) return saved;
  try {
    const receipt = await submitPettyCashCommand("petty_cash_replenishment_draft_commands", z.object({ result_json: ReceiptResult }), {
      request_key: command.requestId, actor_user_id: actor, fund_id: fundId.data, source_version: command.version, input_hash: hash,
    }, signal);
    return receipt.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    const [[currentFund], [currentDraft]] = await Promise.all([
      readPettyCashRows("petty_cash_funds", z.object({ status: z.string() }), {
        fields: "status", filter: JSON.stringify({ id: { _eq: fundId.data } }), limit: "1",
      }, signal),
      readPettyCashRows("petty_cash_replenishments", z.object({ version: z.coerce.number().pipe(version) }), {
        fields: "version", filter: JSON.stringify({ fund_id: { _eq: fundId.data }, state: { _eq: "DRAFT" } }), limit: "1",
      }, signal),
    ]);
    if (!currentFund) throw new FundCommandError(404, "NOT_FOUND", "Fund not found.");
    if (currentFund.status !== "ACTIVE") throw new FundCommandError(409, "CONFLICT", "Select an Active fund.");
    if ((currentDraft?.version ?? 0) !== command.version) throw new FundCommandError(409, "CONFLICT", "The draft changed. Reload it.");
    throw failure;
  }
}
