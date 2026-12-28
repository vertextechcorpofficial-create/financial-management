import { z } from "zod";
import { AgreementFailure, directusRequest, query } from "./directus";
import { agreementCreationInput, verifyAgreementCreationRetry } from "./draft";

export type AgreementCreationDraft = ReturnType<typeof agreementCreationInput>;

export async function findAgreementCreation(actor: number, draft: AgreementCreationDraft) {
  const { items } = await query("consignment_agreement", {
    agreement_id: z.coerce.string(), creation_payload: z.string().nullable(),
  }, { created_by_user_id: { _eq: actor }, creation_request_id: { _eq: draft.requestId } });
  if (items.length > 1) throw new AgreementFailure(409, "Duplicate agreement creation requests require review.");
  if (!items.length) return null;
  verifyAgreementCreationRetry(items[0].creation_payload, draft.fields);
  return items[0].agreement_id;
}

export function agreementCreationPatch(actor: number, draft: AgreementCreationDraft, next: number, vatTreatment: string | null, now = new Date()) {
  if (!Number.isSafeInteger(next) || next < 1 || !Number.isSafeInteger(next + 1)) {
    throw new AgreementFailure(409, "Agreement numbering requires review.");
  }
  const timestamp = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 19);
  const payload = JSON.stringify(draft.fields);
  const after = { ...draft.fields, vat_treatment: vatTreatment };
  const event = {
    actor_user_id: actor, occurred_at: timestamp, action: "AGREEMENT_DRAFT_CREATED",
    reference_type: "AGREEMENT", details_json: JSON.stringify({ after }),
  };
  const row = {
    ...after, agreement_reference: "CS-AGR-" + String(next).padStart(6, "0"), status: "DRAFT",
    created_by_user_id: actor, created_at: timestamp, updated_at: timestamp,
    creation_request_id: draft.requestId, creation_payload: payload,
    agreement_events: { create: [event] },
  };
  return { next_value: next + 1, agreement_drafts: { create: [row] } };
}

export async function requireAgreementCreationRelations() {
  const missing = new AgreementFailure(503, "Agreement creation relationships are unavailable.");
  async function check(child: string, field: string, parent: string, alias: string) {
    const response = await directusRequest("relations/" + child + "/" + field);
    if (!response.ok) throw missing;
    const relation = await response.json();
    if (relation?.data?.collection !== child || relation.data.field !== field ||
        relation.data.related_collection !== parent || relation.data.meta?.one_field !== alias) throw missing;
  }
  await check("consignment_agreement", "creation_namespace", "consignment_number_sequence", "agreement_drafts");
  await check("consignment_audit_event", "created_agreement_id", "consignment_agreement", "agreement_events");
}

export async function createAgreementFromDraft(
  actor: number, draft: AgreementCreationDraft, vatTreatment: string | null, hasOpenConflict: (consigneeId: number) => Promise<boolean>,
) {
  const prior = await findAgreementCreation(actor, draft);
  if (prior) return prior;
  await requireAgreementCreationRelations();
  const path = "items/consignment_number_sequence/CS-AGR?fields=next_value";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const counter = await directusRequest(path);
    if (!counter.ok) throw new AgreementFailure(409, "Agreement numbering is not initialized. Apply the Agreement drafts migration.");
    const next = z.coerce.number().safeParse((await counter.json()).data?.next_value);
    if (!next.success) throw new AgreementFailure(409, "Agreement numbering is not initialized. Apply the Agreement drafts migration.");
    const patch = agreementCreationPatch(actor, draft, next.data, vatTreatment);
    const response = await directusRequest(path, patch).catch(() => null);
    const saved = await findAgreementCreation(actor, draft);
    if (saved) return saved;
    const error = response && !response.ok ? await response.json().catch(() => null) : null;
    if (error?.errors?.[0]?.extensions?.code === "RECORD_NOT_UNIQUE") {
      if (await hasOpenConflict(Number(draft.fields.consignee_id))) {
        throw new AgreementFailure(409, "This consignee already has an open agreement.");
      }
      continue;
    }
    throw new AgreementFailure(503, "Unable to confirm agreement creation. Retry with the same request ID.");
  }
  throw new AgreementFailure(409, "Agreement numbering changed. Please retry.");
}
