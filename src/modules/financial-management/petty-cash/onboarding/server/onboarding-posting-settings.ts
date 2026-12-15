import "server-only";

import { z } from "zod";
import { ACCOUNT_ROLES, type AccountRole, type Settings } from "../onboarding-types";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { previewOnboardingSettings } from "./onboarding-reference-reads";
import { pettyCashCanonicalJson, replenishmentPreviewToken } from "./replenishment-preview";

const Input = z.strictObject({ requestId: fundRequestKey,
  accountUpdates: z.partialRecord(z.enum(Object.keys(ACCOUNT_ROLES) as AccountRole[]),
    z.array(z.number().int().positive().max(2147483647))) });
const Outcome = z.object({ record: z.custom<Settings>(value => value !== null && typeof value === "object"
  && "accounts" in value && "resolvedAccounts" in value && "readiness" in value && "usageWarning" in value) });
const Receipt = z.object({ actor_user_id: directusId, payload_hash: z.string(), state: z.string(), result_json: z.unknown() });
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);

export class PostingSettingsValidation extends FundCommandError {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(400, "VALIDATION_FAILED", "Check the highlighted fields.");
  }
}

export async function saveOnboardingPostingSettings(body: unknown, actor: number, signal: AbortSignal) {
  const parsed = Input.safeParse(body);
  if (!parsed.success) {
    if (body === null || typeof body !== "object" || !("accountUpdates" in body))
      throw new PostingSettingsValidation({ accounts: "Use Posting accounts or Alerts in Onboarding, or Form 2307 signatory setup in Reports." });
    if (Object.keys(body).length !== 2 || !("requestId" in body))
      throw new PostingSettingsValidation({ accounts: "Send account updates and a request ID together." });
    throw new PostingSettingsValidation({ accounts: "Unknown account role, invalid request ID, or empty account identifier." });
  }
  const { requestId } = parsed.data;
  const updates: Partial<Settings["accounts"]> = {};
  const errors: Record<string, string> = {};
  for (const [role, accounts] of Object.entries(parsed.data.accountUpdates) as [AccountRole, number[]][]) {
    const ids = [...new Set(accounts)].sort((a, b) => a - b);
    if (role !== "EXPENSE" && ids.length > 1) errors["accounts." + role] = "Select one account for this role.";
    updates[role] = ids;
  }
  if (Object.keys(errors).length) throw new PostingSettingsValidation(errors);
  const payload = { requestId: (body as { requestId: string }).requestId, accountUpdates: updates };
  const hash = replenishmentPreviewToken({ actor, operation: "SETTINGS_SAVED", workspace: "onboarding", payload });
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), filter: JSON.stringify({ request_key: { _eq: requestId } }), limit: "1",
    }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.payload_hash !== hash)
      throw conflict("This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
    return Outcome.parse(receipt.result_json).record;
  }
  const prior = await replay();
  if (prior) return prior;
  try {
    const { before, after } = await previewOnboardingSettings(updates, signal);
    for (const [role, ids] of Object.entries(updates) as [AccountRole, number[]][]) {
      const resolved = after.resolvedAccounts[role];
      if (resolved.length !== ids.length || resolved.some(choice => !choice.eligible))
        errors["accounts." + role] = "Select a suitable account for this role.";
    }
    if (Object.keys(errors).length) throw new PostingSettingsValidation(errors);
    const sourceChoices = new Map([...Object.values(before.resolvedAccounts).flat(), ...Object.values(after.resolvedAccounts).flat()]
      .map(({ id, code, name, status, classification }) => [id, { id, code, name, status, classification }]));
    const saved = await submitPettyCashCommand("petty_cash_posting_settings_commands", z.object({ result_json: Outcome }), {
      request_key: requestId, actor_user_id: actor, input_hash: hash, before_json: pettyCashCanonicalJson(before),
      after_json: pettyCashCanonicalJson(after), account_evidence: [...sourceChoices.values()],
    }, signal);
    return saved.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    if (failure instanceof Error && failure.message === "PCF:POSTING_SETTINGS_STALE")
      throw conflict("Posting settings or account details changed. Reload the settings before trying again.");
    throw failure;
  }
}
