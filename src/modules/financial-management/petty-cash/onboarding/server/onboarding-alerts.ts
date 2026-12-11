import "server-only";

import { z } from "zod";
import type { Settings } from "../onboarding-types";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { onboardingSettings } from "./onboarding-reference-reads";
import { pettyCashCanonicalJson, replenishmentPreviewToken } from "./replenishment-preview";

const operation = "ALERTS_UPDATED";
const identity = z.object({ requestId: fundRequestKey, version: z.coerce.number().int().safe().nullish() });
const Outcome = z.object({ record: z.custom<Settings>(value => typeof value === "object" && value !== null
  && "usageWarning" in value && "usageCritical" in value && "staleDays" in value && "accounts" in value) });
const Receipt = z.object({ actor_user_id: directusId, operation: z.string(), workspace: z.string(),
  payload_hash: z.string(), state: z.string(), result_json: z.unknown() });
const decimal = z.union([z.string(), z.number()]).transform(value => String(value).trim());
const percentage = decimal.pipe(z.string().regex(/^\+?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/))
  .transform(Number).pipe(z.number().positive().max(100));
const days = decimal.pipe(z.string().regex(/^\+?\d+(?:\.0*)?$/))
  .transform(Number).pipe(z.number().int().positive().max(2147483647));

export class AlertValidationError extends FundCommandError {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(400, "INVALID_REQUEST", "Check the highlighted fields.");
  }
}

export async function saveOnboardingAlerts(body: unknown, actor: number, signal: AbortSignal): Promise<Settings> {
  const input = identity.safeParse(body);
  if (!input.success) throw new FundCommandError(400, "INVALID_REQUEST", "A valid request UUID and settings values are required.");
  const fields = body as Record<string, unknown>;
  const warning = percentage.safeParse(fields.usageWarning), critical = percentage.safeParse(fields.usageCritical);
  const stale = days.safeParse(fields.staleDays);
  const fieldErrors: Record<string, string> = {};
  const percentageError = "Enter a percentage above zero and at most 100, with up to two decimal places.";
  if (!warning.success) fieldErrors.usageWarning = percentageError;
  if (!critical.success) fieldErrors.usageCritical = percentageError;
  if (warning.success && critical.success && warning.data >= critical.data)
    fieldErrors.usageWarning = "Usage warning must be lower than critical usage.";
  if (!stale.success) fieldErrors.staleDays = "Enter a positive whole number of days, up to 2147483647.";
  if (Object.keys(fieldErrors).length || !warning.success || !critical.success || !stale.success)
    throw new AlertValidationError(fieldErrors);

  const values = { usageWarning: warning.data, usageCritical: critical.data, staleDays: stale.data };
  // Spring fingerprints the original UUID spelling, but normalizes the receipt key.
  const payload = { requestId: fields.requestId, version: input.data.version ?? null, ...values };
  const hash = replenishmentPreviewToken({ actor, operation, workspace: "onboarding", payload });
  const replay = async () => {
    const [saved] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), filter: JSON.stringify({ request_key: { _eq: input.data.requestId } }), limit: "1",
    }, signal);
    if (!saved) return null;
    if (saved.actor_user_id !== actor || saved.operation !== operation || saved.workspace !== "onboarding" || saved.payload_hash !== hash)
      throw new FundCommandError(409, "CONFLICT", "This request key was already used for different content or another actor.");
    if (saved.state !== "COMPLETED")
      throw new FundCommandError(409, "CONFLICT", "This request is still in progress. Check its status before retrying.");
    return Outcome.parse(saved.result_json).record;
  };

  const prior = await replay();
  if (prior) return prior;
  const snapshot = { ...await onboardingSettings(signal), ...values };
  try {
    const saved = await submitPettyCashCommand("petty_cash_alert_commands", z.object({ result_json: Outcome }), {
      request_key: input.data.requestId, actor_user_id: actor, input_hash: hash,
      usage_warning: values.usageWarning, usage_critical: values.usageCritical, stale_days: values.staleDays,
      settings_snapshot: pettyCashCanonicalJson(snapshot),
    }, signal);
    return saved.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    if (pettyCashCanonicalJson((await onboardingSettings(signal)).accounts) !== pettyCashCanonicalJson(snapshot.accounts))
      throw new FundCommandError(409, "CONFLICT", "Posting accounts changed. Reload settings before trying again.");
    throw failure;
  }
}
