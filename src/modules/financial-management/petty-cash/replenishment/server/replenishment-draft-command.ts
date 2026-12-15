import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { ReplenishmentRequest } from "../replenishment-types";
import { legacyDecimal } from "./cash-count-command";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { previewPettyCashReplenishment, replenishmentPreviewToken } from "./replenishment-preview";
import { savedReplenishment } from "./replenishment-reads";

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
    if (failure instanceof Error && failure.message === "PCF:REPLENISHMENT_CLEARED_COUNT_REQUIRED")
      throw new FundCommandError(409, "CONFLICT", "Record and clear a fresh cash count before saving a replenishment draft.");
    if (failure instanceof Error && failure.message === "PCF:REPLENISHMENT_PAYOUT_REQUIRED")
      throw new FundCommandError(409, "CONFLICT", "Confirm the previous replenishment payout before creating another request.");
    if (!currentFund) throw new FundCommandError(404, "NOT_FOUND", "Fund not found.");
    if (currentFund.status !== "ACTIVE") throw new FundCommandError(409, "CONFLICT", "Select an Active fund.");
    if ((currentDraft?.version ?? 0) !== command.version) throw new FundCommandError(409, "CONFLICT", "The draft changed. Reload it.");
    // Directus can omit the trigger's SQLSTATE message from its error response.
    // Recheck the current count through the same preview used by the editor.
    const preview = await previewPettyCashReplenishment(fund, null, signal).catch(() => null);
    if (preview && (!preview.reconciliation?.countId || !preview.reconciliation.current))
      throw new FundCommandError(409, "CONFLICT", "Record and clear a fresh cash count before saving a replenishment draft.");
    throw failure;
  }
}

export async function submitReplenishment(id: string, input: unknown, actor: number, signal: AbortSignal) {
  const owner = directusId.safeParse(id);
  const parsed = z.object({ requestId: fundRequestKey, version, previewToken: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(input);
  if (!owner.success || !parsed.success) throw new FundCommandError(400, "INVALID_REQUEST", "Review the replenishment before submitting.");
  const command = parsed.data, operation = "REPLENISHMENT_SUBMITTED";
  const hash = replenishmentPreviewToken({ actor, operation, workspace: "replenishment", payload: { id: owner.data, input: command } });
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", Saved, {
      fields: "actor_user_id,operation,workspace,payload_hash,state,result_json", limit: "1",
      filter: JSON.stringify({ request_key: { _eq: command.requestId } }),
    }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.workspace !== "replenishment" || receipt.operation !== operation || receipt.payload_hash !== hash)
      throw new FundCommandError(409, "CONFLICT", "This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw new FundCommandError(409, "CONFLICT", "This request is still in progress. Check its status before retrying.");
    return ReceiptResult.parse(receipt.result_json).record;
  }
  const saved = await replay();
  if (saved) return saved;
  const draft = await savedReplenishment(id, signal);
  if (!draft) throw new FundCommandError(404, "NOT_FOUND", "Replenishment not found.");
  if (draft.state !== "DRAFT" || draft.version !== command.version) throw new FundCommandError(409, "CONFLICT", "The draft changed. Reload it.");
  if (draft.attachments.some(file => file.state !== "READY" || !file.stored))
    throw new FundCommandError(409, "CONFLICT", "Finish or remove incomplete uploads before submission.");
  const preview = await previewPettyCashReplenishment(String(draft.fundId), null, signal);
  if (!preview.ready) throw new FundCommandError(409, "CONFLICT", preview.blockers.join(" "));
  if (preview.token !== command.previewToken) throw new FundCommandError(409, "CONFLICT", "The fund, vouchers or mappings changed. Refresh and review the preview.");
  try {
    const receipt = await submitPettyCashCommand("petty_cash_replenishment_submissions", z.object({ result_json: ReceiptResult }), {
      request_key: command.requestId, actor_user_id: actor, replenishment_id: owner.data, source_version: command.version,
      input_hash: hash, preview_json: preview,
    }, signal);
    return receipt.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    const current = await savedReplenishment(id, signal);
    if (current?.state !== "DRAFT" || current.version !== command.version)
      throw new FundCommandError(409, "CONFLICT", "The draft changed. Reload it.");
    const updated = await previewPettyCashReplenishment(String(draft.fundId), null, signal);
    if (!updated.ready || updated.token !== preview.token) throw new FundCommandError(409, "CONFLICT", "The fund, vouchers or mappings changed. Refresh and review the preview.");
    throw failure;
  }
}
