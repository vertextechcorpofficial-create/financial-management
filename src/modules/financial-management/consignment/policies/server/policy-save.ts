import "server-only";
import { z } from "zod";
import type { PolicyDraft, PolicyDetail } from "../types";
import { PolicyFailure, directusRequest } from "./directus";
import { selectedChoices } from "./policy-choices";
import { readPolicy } from "./policy-read";
import { policyReadiness } from "./policy-readiness";

const id = z.number().int().positive().nullable();
const rate = (label: string, max: number) => z.number().refine(value =>
  value >= 0 && value <= max && Number(value.toFixed(6)) === value,
  "Enter " + label + " between 0 and " + max + " with up to 6 decimal places.").nullable();
const schema = z.strictObject({
  version: z.number().int().nonnegative(),
  warehouseBranchId: id, warehouseAccountId: id, consignmentAccountId: id,
  vatRate: rate("VAT rate", 100), ewtRate: rate("EWT rate", 25),
  defaultListingFeeTreatment: z.enum(["CONTRA_REVENUE", "DISTINCT_SERVICE_EXPENSE"]).nullable(),
});
const invalid = (fields: Record<string, string>) => new PolicyFailure(400, "Check the highlighted fields.", fields);
const stale = () => new PolicyFailure(409, "Settings changed. Reload the policy before saving.");

export function parseDraft(body: unknown): PolicyDraft {
  const result = schema.safeParse(body);
  if (!result.success) throw invalid(Object.fromEntries(result.error.issues.map(issue =>
    [issue.path[0] ?? "policy", issue.message])));
  return result.data;
}

export function checkSelections(input: PolicyDraft, choices: Awaited<ReturnType<typeof selectedChoices>>) {
  const errors: Record<string, string> = {};
  if (input.warehouseBranchId !== null && !choices.warehouse?.eligible) {
    errors.warehouseBranchId = "Select an active branch that is not a return or bad-stock branch.";
  }
  for (const key of ["warehouseAccountId", "consignmentAccountId"] as const) {
    const account = choices.account(input[key]);
    if (input[key] !== null && !account?.eligible) {
      errors[key] = account?.reason ?? "Select a Pending or Approved balance-sheet Current Assets account.";
    }
  }
  if (input.warehouseAccountId !== null && input.warehouseAccountId === input.consignmentAccountId) {
    errors.consignmentAccountId = "Warehouse and consignment inventory accounts must be different.";
  }
  if (Object.keys(errors).length) throw invalid(errors);
}

type Mappings = Pick<PolicyDraft, "warehouseAccountId" | "consignmentAccountId">;
export function mappingChanges(before: Mappings, draft: PolicyDraft, actor: number, now: string) {
  type Row = { mapping_key: string; updated_by_user_id: number; updated_at: string; coa_id: number };
  const create: Row[] = [];
  const update: Row[] = [];
  const remove: string[] = [];
  for (const [field, mapping_key] of [
    ["warehouseAccountId", "WAREHOUSE_INVENTORY"], ["consignmentAccountId", "CONSIGNMENT_INVENTORY"],
  ] as const) {
    // Directus only deletes linked children. Attach a legacy row in the update
    // step of this same nested write before clearing it.
    const coa_id = draft[field] ?? before[field];
    if (coa_id === null) continue;
    const row = { mapping_key, coa_id, updated_by_user_id: actor, updated_at: now };
    if (before[field] === null) create.push(row);
    else update.push(row);
    if (draft[field] === null) remove.push(mapping_key);
  }
  return { create, update, delete: remove };
}

export async function savePolicy(body: unknown, actor: number): Promise<PolicyDetail> {
  const input = parseDraft(body);
  const before = await readPolicy();
  if (before.version !== input.version) throw stale();
  const choices = await selectedChoices(input.warehouseBranchId,
    [input.warehouseAccountId, input.consignmentAccountId].filter(value => value !== null));
  checkSelections(input, choices);
  const now = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19); // Manila local DATETIME
  const next = {
    ...input, version: before.version + 1, warehouse: choices.warehouse,
    warehouseAccount: choices.account(input.warehouseAccountId),
    consignmentAccount: choices.account(input.consignmentAccountId),
    updatedAt: now, updatedBy: actor, valuationStatus: before.valuationStatus,
  };
  const after = { ...next, readiness: policyReadiness(next) };
  // Verify nested fields are exposed before sending any changes. Directus may
  // silently ignore unknown fields during a rolling schema deployment.
  const path = "items/consignment_policy_settings/1";
  const probe = await directusRequest(path + "?fields=version,policy_event_id.policy_revision_key,policy_mappings.mapping_key");
  if (!probe.ok) throw new PolicyFailure(503, "Policy saving is unavailable. Check the Directus policy relations.");
  const { data } = z.object({ data: z.object({
    version: z.coerce.number(), policy_event_id: z.object({ policy_revision_key: z.string() }).nullable(),
    policy_mappings: z.array(z.object({ mapping_key: z.string() })),
  }) }).parse(await probe.json());
  if (data.version !== input.version) throw stale();

  // The unique audit key is the concurrency guard. Even if two callers read
  // the same version, only one can commit this revision and its child writes.
  const response = await directusRequest(path + "?fields=version,updated_at,policy_event_id.policy_revision_key", {
    method: "PATCH",
    body: JSON.stringify({
      version: after.version, updated_by_user_id: actor, updated_at: now,
      warehouse_branch_id: input.warehouseBranchId, vat_rate: input.vatRate, ewt_rate: input.ewtRate,
      default_listing_fee_treatment: input.defaultListingFeeTreatment,
      policy_event_id: {
        policy_revision_key: "POLICY:1:" + after.version,
        actor_user_id: actor, occurred_at: now, action: "POLICY_UPDATED", reference_type: "POLICY", reference_id: "1",
        details_json: JSON.stringify({ before, after }),
      },
      policy_mappings: mappingChanges(before, input, actor, now),
    }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    if (error?.errors?.[0]?.extensions?.field === "policy_revision_key") throw stale();
    throw new PolicyFailure(503, "Unable to confirm the policy save. Reload before trying again.");
  }
  // The database may stamp updated_at at commit, after the audit snapshot.
  const saved = z.object({
    version: z.coerce.number(), updated_at: z.string(),
    policy_event_id: z.object({ policy_revision_key: z.string() }),
  }).parse((await response.json()).data);
  if (saved.version !== after.version || saved.policy_event_id.policy_revision_key !== "POLICY:1:" + after.version) {
    throw stale();
  }
  return { ...after, updatedAt: saved.updated_at };
}
