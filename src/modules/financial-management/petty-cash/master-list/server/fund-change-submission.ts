import "server-only";

import { z } from "zod";
import { CHANGE_REASONS, type FundChange } from "../master-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { fundChangeBlockers } from "./fund-change-review";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { pettyCashMasterFundPosition } from "./fund-position-report";
import { onboardingLookup } from "./onboarding-lookups";
import { draftAccountingSources, pettyCashCanonicalJson, replenishmentPreviewToken } from "./replenishment-preview";
import { reportNow } from "./report-filters";

const Input = z.object({
  requestId: fundRequestKey, version: z.number().int().nullish(), type: z.string().nullish(), reason: z.string().nullish(),
  newImprest: z.union([z.string(), z.number()]).nullish(), newCustodianId: z.number().int().nullish(),
});
const Receipt = z.object({
  actor_user_id: directusId, operation: z.string(), workspace: z.string(), payload_hash: z.string(), state: z.string(), result_json: z.unknown(),
});
const Result = z.object({ record: z.custom<FundChange>(value => value !== null && typeof value === "object"
  && "docNo" in value && "requestedFund" in value && "state" in value) });
const operation = "FUND_CHANGE_REQUESTED", workspace = "master-list";
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);

export class FundChangeSubmissionValidation extends FundCommandError {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(400, "VALIDATION_FAILED", "Check the highlighted fields.");
  }
}

export async function submitPettyCashFundChange(id: number, body: unknown, actor: number, signal: AbortSignal): Promise<FundChange> {
  const parsed = Input.safeParse(body);
  if (!parsed.success) throw new FundCommandError(400, "INVALID_REQUEST", "A valid request UUID and change values are required.");
  const input = parsed.data, type = input.type ?? "", reason = (input.reason ?? "").trim(), version = input.version ?? null;
  const custodian = type === "CUSTODIAN" ? input.newCustodianId ?? null : null;
  const amount = type === "INCREASE" || type === "DECREASE";
  const rawAmount = String(input.newImprest ?? "");
  if (amount && !/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(rawAmount))
    throw new FundChangeSubmissionValidation({ newImprest: "Enter a positive amount with at most two decimal places." });
  const target = amount ? countCents(rawAmount) : null;
  const normalized = { requestId: (body as { requestId: string }).requestId, version, type, reason, newCustodianId: custodian,
    newImprest: target === null ? null : countMoney(target) };
  const hash = replenishmentPreviewToken({ actor, workspace, operation, payload: { fundId: id, input: normalized } });
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), limit: "1", filter: JSON.stringify({ request_key: { _eq: input.requestId } }),
    }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.operation !== operation || receipt.workspace !== workspace || receipt.payload_hash !== hash)
      throw conflict("This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
    return Result.parse(receipt.result_json).record;
  }
  async function validate() {
    const position = await pettyCashMasterFundPosition(id, reportNow(), signal);
    if (!position) throw new FundCommandError(404, "NOT_FOUND", "Petty Cash fund not found.");
    const { fund } = position;
    if (fund.status !== "ACTIVE") throw conflict("An Active fund is required.");
    if (fund.version !== version) throw conflict("The fund changed. Reload its record.");
    const [accounting, replacement] = await Promise.all([
      draftAccountingSources(id, signal),
      custodian !== null && custodian > 0 ? onboardingLookup("personnel", new URLSearchParams({ id: String(custodian) }), signal) : null,
    ]);
    const blockers = fundChangeBlockers(fund, type, target, custodian, Boolean(replacement?.items[0]?.eligible), accounting);
    if (!CHANGE_REASONS.includes(reason)) blockers.push("Select a listed reason.");
    if (accounting.pendingChanges.length) blockers.push("This fund already has a Pending change.");
    if (blockers.length) throw new FundChangeSubmissionValidation({ change: blockers.join(" ") });
    return fund;
  }
  const prior = await replay();
  if (prior) return prior;
  let fund;
  try { fund = await validate(); }
  catch (failure) { const completed = await replay(); if (completed) return completed; throw failure; }
  try {
    const row = await submitPettyCashCommand("petty_cash_fund_change_requests", z.object({ result_json: Result }), {
      request_key: input.requestId, actor_user_id: actor, fund_id: id, source_version: fund.version, input_hash: hash,
      requested_type: type, new_imprest: normalized.newImprest, new_custodian_id: custodian, reason,
      fund_snapshot: pettyCashCanonicalJson(fund),
    }, signal);
    return row.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    await validate();
    throw failure;
  }
}
