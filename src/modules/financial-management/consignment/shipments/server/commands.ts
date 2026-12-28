import "server-only";
import { z } from "zod";
import { ShipmentFailure, directusRequest, query } from "./directus";
import { findShipmentCreation, requireShipmentCreationRelations, shipmentCreationPatch, shipmentLineRows } from "./creation";
import { shipmentDetail } from "./reads";
import { shipmentTimestamp, validateShipmentDraft, type ValidatedShipmentDraft } from "./validation";

const text = z.string().nullable();
const int = z.coerce.number().int();
const REQUEST_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function snapshotFromDraft(
  actor: number, id: number, number: string, draft: ValidatedShipmentDraft, version: number, timestamp: string,
) {
  return {
    summary: {
      id, number, status: "DRAFT", agreementId: draft.agreement?.id ?? null,
      agreementReference: draft.agreement?.reference ?? null, consigneeName: draft.agreement?.consigneeName ?? null,
      documentDate: draft.documentDate, deliveryReference: draft.deliveryReference, createdBy: actor,
      editable: true, version, updatedAt: timestamp, canSubmit: true, canPost: false, canReject: false,
      reviewRestriction: null, submittedAt: null, submittedBy: null, reviewedAt: null, reviewedBy: null,
      postedAt: null, postedBy: null, rejectionReason: null, journalEntryId: null,
    },
    lines: draft.lines.map(line => ({
      id: null, lineNo: line.lineNo, productId: line.productId, productCode: line.product?.code ?? null,
      productName: line.product?.name ?? null, uomId: line.product?.unitId ?? null, uomName: line.product?.unitName ?? null,
      multiplier: line.product?.multiplier === null || line.product?.multiplier === undefined ? null : Number(line.product.multiplier),
      quantity: line.quantity, unitCost: null, lineAmount: null, postedUnitCost: null, postedLineAmount: null, costSource: null,
    })),
    agreement: draft.agreement ? {
      id: draft.agreement.id, code: draft.agreement.reference, name: draft.agreement.consigneeName,
      uomId: null, uomName: null, multiplier: null, startDate: draft.agreement.startDate,
      endDate: draft.agreement.endDate, exposureLimit: draft.agreement.exposureLimit === null ? null : Number(draft.agreement.exposureLimit),
    } : null,
  };
}

async function requireShipmentWorkflowSchema() {
  const unavailable = new ShipmentFailure(503, "Shipment workflow schema is unavailable. Apply the shipment workflow schema installer.");
  let fieldResponse: Response;
  let auditRelation: Response;
  let documentRelation: Response;
  let lineRelation: Response;
  try {
    [fieldResponse, auditRelation, documentRelation, lineRelation] = await Promise.all([
      directusRequest("fields/consignment_audit_event/shipment_revision_key"),
      directusRequest("relations/consignment_audit_event/created_shipment_id"),
      directusRequest("relations/consignment_document/creation_namespace"),
      directusRequest("relations/consignment_document_line/document_id"),
    ]);
  } catch { throw unavailable; }
  if (!fieldResponse.ok || !auditRelation.ok || !documentRelation.ok || !lineRelation.ok) throw unavailable;
  try {
    z.object({ data: z.object({
      field: z.literal("shipment_revision_key"), type: z.literal("string"),
      schema: z.object({ is_nullable: z.literal(true), is_unique: z.literal(true), max_length: z.literal(64) }),
    }) }).parse(await fieldResponse.json());
    z.object({ data: z.object({
      collection: z.literal("consignment_audit_event"), field: z.literal("created_shipment_id"),
      related_collection: z.literal("consignment_document"), meta: z.object({ one_field: z.literal("shipment_events") }),
    }) }).parse(await auditRelation.json());
    z.object({ data: z.object({
      collection: z.literal("consignment_document"), field: z.literal("creation_namespace"),
      related_collection: z.literal("consignment_number_sequence"), meta: z.object({ one_field: z.literal("shipment_drafts") }),
    }) }).parse(await documentRelation.json());
    z.object({ data: z.object({
      collection: z.literal("consignment_document_line"), field: z.literal("document_id"),
      related_collection: z.literal("consignment_document"), meta: z.object({ one_field: z.literal("shipment_lines") }),
    }) }).parse(await lineRelation.json());
  } catch { throw unavailable; }
}

function auditEvent(actor: number, id: string, timestamp: string, action: string, details: object, nextVersion: number) {
  return {
    actor_user_id: actor, occurred_at: timestamp, action, reference_type: "SHIPMENT", reference_id: id,
    details_json: JSON.stringify(details), shipment_revision_key: `SHIPMENT:${id}:${nextVersion}`,
  };
}

async function writeCommand(id: string, fields: object, nextVersion: number, staleMessage: string) {
  await requireShipmentWorkflowSchema();
  const path = `items/consignment_document/${id}?fields=document_id,version`;
  const response = await directusRequest(path, { ...fields, version: nextVersion }).catch(() => null);
  if (!response) throw new ShipmentFailure(503, "Unable to confirm the shipment change. Reload before retrying.");
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const detail = error?.errors?.[0]?.extensions;
    if (detail?.code === "RECORD_NOT_UNIQUE" || detail?.code === "VALUE_NOT_UNIQUE" || detail?.field === "shipment_revision_key") {
      throw new ShipmentFailure(409, staleMessage);
    }
    throw new ShipmentFailure(503, "Unable to confirm the shipment change. Reload before retrying.");
  }
  const saved = z.object({ data: z.object({ version: z.coerce.number() }) }).safeParse(await response.json().catch(() => null));
  if (!saved.success || saved.data.data.version !== nextVersion) {
    throw new ShipmentFailure(503, "Unable to confirm the shipment change. Reload before retrying.");
  }
}

export async function createShipment(actor: number, input: unknown) {
  const draft = await validateShipmentDraft(input, false);
  const requestId = (JSON.parse(draft.payload) as { requestId: unknown }).requestId;
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) {
    throw new ShipmentFailure(400, "Check the shipment fields.", { requestId: "A valid creation request ID is required." });
  }
  const prior = await findShipmentCreation(actor, requestId, draft.payload);
  if (prior) return shipmentDetail(prior, actor);
  await requireShipmentWorkflowSchema();
  await requireShipmentCreationRelations();
  const path = "items/consignment_number_sequence/CS-DR?fields=next_value";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const counter = await directusRequest(path).catch(() => null);
    if (!counter || !counter.ok) throw new ShipmentFailure(409, "Shipment numbering is not initialized. Apply the Increment 7 migration.");
    const next = z.coerce.number().safeParse((await counter.json()).data?.next_value);
    if (!next.success || !Number.isSafeInteger(next.data) || next.data < 1) throw new ShipmentFailure(409, "Shipment numbering requires review.");
    const timestamp = shipmentTimestamp();
    const number = "CS-DR-" + String(next.data).padStart(6, "0");
    const after = snapshotFromDraft(actor, 0, number, draft, 0, timestamp);
    const response = await directusRequest(path, shipmentCreationPatch(actor, requestId, draft, next.data, draft.payload, after)).catch(() => null);
    const saved = await findShipmentCreation(actor, requestId, draft.payload);
    if (saved) return shipmentDetail(saved, actor);
    const error = response && !response.ok ? await response.json().catch(() => null) : null;
    if (error?.errors?.[0]?.extensions?.code === "RECORD_NOT_UNIQUE") continue;
    throw new ShipmentFailure(503, "Unable to confirm shipment creation. Retry with the same request ID.");
  }
  throw new ShipmentFailure(409, "Shipment numbering changed. Please retry.");
}

export async function updateShipment(actor: number, id: string, input: unknown) {
  const { items: [row] } = await query("consignment_document", {
    document_id: int, document_number: text, status: z.string(), created_by_user_id: int, version: int,
  }, { document_id: { _eq: id }, document_type: { _eq: "SHIP" } }, { fields: "document_id,document_number,status,created_by_user_id,version" });
  if (!row) throw new ShipmentFailure(404, "Shipment not found.");
  if (row.created_by_user_id !== actor) throw new ShipmentFailure(403, "Only the creator can edit or submit this draft.");
  if (row.status !== "DRAFT") throw new ShipmentFailure(409, "Only Draft shipments can be edited or submitted.");
  const raw = z.record(z.string(), z.unknown()).safeParse(input);
  const version = raw.success && typeof raw.data.version === "number" && Number.isSafeInteger(raw.data.version) ? raw.data.version : null;
  if (version === null || version !== row.version) throw new ShipmentFailure(409, "Shipment changed. Reload the saved draft before continuing.");
  const draft = await validateShipmentDraft(input, false);
  const before = await shipmentDetail(id, actor);
  const nextVersion = row.version + 1;
  const timestamp = shipmentTimestamp();
  const after = snapshotFromDraft(actor, row.document_id, row.document_number ?? "", draft, nextVersion, timestamp);
  const event = auditEvent(actor, id, timestamp, "SHIPMENT_DRAFT_UPDATED", { before, after }, nextVersion);
  const nextLineRows = shipmentLineRows(draft, timestamp);
  const update: Record<string, unknown>[] = [];
  const create: Record<string, unknown>[] = [];
  const remove: number[] = [];
  const count = Math.max(before.lines.length, nextLineRows.length);
  for (let index = 0; index < count; index += 1) {
    const existing = before.lines[index];
    const next = nextLineRows[index];
    if (existing && next) {
      const fields: Record<string, unknown> = { ...next };
      delete fields.created_at;
      update.push({ document_line_id: existing.id, ...fields });
    } else if (next) create.push(next);
    else if (existing) remove.push(existing.id);
  }
  await writeCommand(id, {
    agreement_id: draft.agreement?.id ?? null, consignee_id: draft.agreement?.consigneeId ?? null,
    document_date: draft.documentDate, external_reference: draft.deliveryReference, updated_at: timestamp,
    shipment_lines: {
      ...(update.length ? { update } : {}),
      ...(create.length ? { create } : {}),
      ...(remove.length ? { delete: remove } : {}),
    },
    shipment_events: { create: [event] },
  }, nextVersion, "Shipment changed. Reload the saved draft before continuing.");
  return shipmentDetail(id, actor);
}
