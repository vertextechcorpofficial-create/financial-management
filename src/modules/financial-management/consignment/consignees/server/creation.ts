import "server-only";
import { detail } from "./reads";
import { z } from "zod";
import { ConsigneeFailure, directusRequest, query } from "./directus";
import { creationInput, verifyCreationRetry } from "./draft";

type Draft = ReturnType<typeof creationInput>;

export async function findCreation(actor: number, draft: Draft) {
  const { items } = await query("consignment_consignee", {
    consignee_id: z.coerce.string(), creation_payload: z.string().nullable(),
  }, { created_by_user_id: { _eq: actor }, creation_request_id: { _eq: draft.requestId } });
  if (items.length > 1) throw new ConsigneeFailure(409, "Duplicate creation requests require review.");
  if (!items.length) return null;
  verifyCreationRetry(items[0].creation_payload, draft.fields);
  return items[0].consignee_id;
}

// Build one nested write. The database assigns the consignee ID independently of CS-CON.
export function creationPatch(actor: number, draft: Draft, next: number, now = new Date()) {
  if (!Number.isSafeInteger(next) || next < 1 || !Number.isSafeInteger(next + 1))
    throw new ConsigneeFailure(409, "Consignee numbering requires review.");
  const timestamp = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 19);
  const event = {
    actor_user_id: actor, occurred_at: timestamp, action: "CONSIGNEE_DRAFT_CREATED",
    reference_type: "CONSIGNEE", details_json: JSON.stringify({ after: draft.fields }),
  };
  const row = {
    ...draft.fields, consignee_code: "CS-CON-" + String(next).padStart(6, "0"), status: "DRAFT",
    created_by_user_id: actor, created_at: timestamp, updated_at: timestamp,
    creation_request_id: draft.requestId, creation_payload: JSON.stringify(draft.fields),
    creation_events: { create: [event] },
  };
  return { next_value: next + 1, consignee_drafts: { create: [row] } };
}

// Directus can silently omit unknown nested fields even on a successful GET.
// Check both relation targets before allowing a counter update.
export async function requireCreationRelations() {
  const missing = new ConsigneeFailure(503, "Consignee creation relationships are unavailable.");
  async function check(child: string, field: string, parent: string, alias: string) {
    const response = await directusRequest("relations/" + child + "/" + field);
    if (!response.ok) throw missing;
    const relation = (await response.json()).data;
    if (relation?.collection !== child || relation.field !== field ||
        relation.related_collection !== parent || relation.meta?.one_field !== alias) throw missing;
  }
  await check("consignment_consignee", "creation_namespace", "consignment_number_sequence", "consignee_drafts");
  await check("consignment_audit_event", "created_consignee_id", "consignment_consignee", "creation_events");
}

export async function createFromDraft(actor: number, draft: Draft, workspace: "consignees" | "submissions" = "consignees") {
  const prior = await findCreation(actor, draft);
  if (prior) return detail(prior, actor, workspace);
  await requireCreationRelations();
  const path = "items/consignment_number_sequence/CS-CON?fields=next_value";
  for (let attempt = 0; attempt < 5; attempt++) {
    const counter = await directusRequest(path);
    if (!counter.ok) throw new ConsigneeFailure(503, "Consignee numbering unavailable.");
    const next = z.coerce.number().parse((await counter.json()).data?.next_value);
    const patch = creationPatch(actor, draft, next);
    // A competing writer consumes the code first. The unique code constraint
    // rolls back this entire nested write, including any stale counter update.
    const response = await directusRequest(path, patch).catch(() => null);
    const saved = await findCreation(actor, draft);
    if (saved) return detail(saved, actor, workspace);
    const error = response && !response.ok ? await response.json().catch(() => null) : null;
    if (error?.errors?.[0]?.extensions?.code !== "RECORD_NOT_UNIQUE") {
      throw new ConsigneeFailure(503, "Unable to confirm creation. Retry with the same request ID.");
    }
  }
  throw new ConsigneeFailure(409, "Consignee numbering changed. Please retry.");
}

export async function createDraft(actor: number, input: unknown) {
  return createFromDraft(actor, creationInput(input), "consignees");
}
