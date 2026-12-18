import { z } from "zod";
import { ShipmentFailure, directusRequest, query } from "./directus";
import { shipmentTimestamp, type ValidatedShipmentDraft } from "./validation";

export async function findShipmentCreation(actor: number, requestId: string, payload: string) {
  const { items } = await query("consignment_document", {
    document_id: z.coerce.string(), creation_payload: z.string().nullable(),
  }, { created_by_user_id: { _eq: actor }, creation_request_id: { _eq: requestId }, document_type: { _eq: "SHIP" } });
  if (items.length > 1) throw new ShipmentFailure(409, "Duplicate shipment creation requests require review.");
  if (!items.length) return null;
  let matches = false;
  try { matches = JSON.stringify(JSON.parse(items[0].creation_payload ?? "")) === JSON.stringify(JSON.parse(payload)); } catch { matches = false; }
  if (!matches) throw new ShipmentFailure(409, "This request was already saved with different values. Reopen the shipment.");
  return items[0].document_id;
}

export function shipmentLineRows(draft: ValidatedShipmentDraft, timestamp: string) {
  return draft.lines.map(line => ({
    line_number: line.lineNo, product_id: line.productId,
    product_code_snapshot: line.product?.code ?? null, product_name_snapshot: line.product?.name ?? null,
    uom_id: line.product?.unitId ?? null, uom_name_snapshot: line.product?.unitName ?? null,
    uom_multiplier_snapshot: line.product?.multiplier ?? null, quantity: line.quantity, created_at: timestamp,
  }));
}

export async function requireShipmentCreationRelations() {
  const missing = new ShipmentFailure(503, "Shipment creation relationships are unavailable.");
  async function check(path: string, collection: string, field: string, parent: string, alias: string) {
    const response = await directusRequest(path);
    if (!response.ok) throw missing;
    const relation = await response.json();
    if (relation?.data?.collection !== collection || relation.data.field !== field ||
        relation.data.related_collection !== parent || relation.data.meta?.one_field !== alias) throw missing;
  }
  await check("relations/consignment_document/creation_namespace", "consignment_document", "creation_namespace", "consignment_number_sequence", "shipment_drafts");
  await check("relations/consignment_audit_event/created_shipment_id", "consignment_audit_event", "created_shipment_id", "consignment_document", "shipment_events");
  await check("relations/consignment_document_line/document_id", "consignment_document_line", "document_id", "consignment_document", "shipment_lines");
}

export function shipmentCreationPatch(
  actor: number, requestId: string, draft: ValidatedShipmentDraft, next: number, payload: string, after: unknown, now = new Date(),
) {
  if (!Number.isSafeInteger(next) || next < 1 || !Number.isSafeInteger(next + 1)) {
    throw new ShipmentFailure(409, "Shipment numbering requires review.");
  }
  const timestamp = shipmentTimestamp(now);
  const documentNumber = "CS-DR-" + String(next).padStart(6, "0");
  const event = {
    actor_user_id: actor, occurred_at: timestamp, action: "SHIPMENT_DRAFT_CREATED",
    reference_type: "SHIPMENT", details_json: JSON.stringify({ before: null, after }),
  };
  const row = {
    document_type: "SHIP", document_number: documentNumber, status: "DRAFT",
    agreement_id: draft.agreement?.id ?? null, consignee_id: draft.agreement?.consigneeId ?? null,
    document_date: draft.documentDate, external_reference: draft.deliveryReference,
    version: 0, created_by_user_id: actor, created_at: timestamp, updated_at: timestamp,
    creation_request_id: requestId, creation_payload: payload,
    shipment_lines: { create: shipmentLineRows(draft, timestamp) },
    shipment_events: { create: [event] },
  };
  return { next_value: next + 1, shipment_drafts: { create: [row] } };
}
