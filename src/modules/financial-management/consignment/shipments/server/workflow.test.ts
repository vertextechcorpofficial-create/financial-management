import assert from "node:assert/strict";
import { test, beforeEach, afterEach, type TestContext } from "node:test";
import { ShipmentFailure } from "./directus";
import { previewShipment } from "./preview";
import { shipmentCreationPatch } from "./creation";
import { validateShipmentDraft } from "./validation";

const originalEnv = process.env;
beforeEach(() => {
  process.env = { ...originalEnv, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
});
afterEach(() => { process.env = originalEnv; });

function stubDirectus(t: TestContext, options: { policy?: boolean; stockStatus?: number; product?: boolean; inactiveAgreement?: boolean } = {}) {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const parsed = new URL(url);
    const wrap = (data: unknown[]) => Response.json({ data, meta: { filter_count: data.length } });
    if (parsed.pathname === "/items/consignment_agreement") {
      return wrap([{
        agreement_id: 4, agreement_reference: "CS-AGR-000004", status: options.inactiveAgreement ? "CLOSED" : "ACTIVE", start_date: "2026-10-29", end_date: "2027-10-29",
        exposure_limit: "100000.000000", consignee_id: { consignee_id: 4, consignee_code: "CS-CON-000003", display_name: "Test Trade", status: "ACTIVE" },
      }]);
    }
    if (parsed.pathname === "/items/products") {
      if (options.product === false) return wrap([]);
      if (parsed.searchParams.get("fields")?.includes("cost_per_unit")) return wrap([{ product_id: 22007, cost_per_unit: 23.25 }]);
      return wrap([{
        product_id: 22007, product_code: "04431", product_name: "Bigtime Mayo", unit_of_measurement_count: "1.000000",
        unit_of_measurement: { unit_id: 1, unit_name: "Pieces" },
      }]);
    }
    if (parsed.pathname === "/items/consignment_policy_settings") {
      if (options.policy === false) return wrap([]);
      if (parsed.searchParams.get("fields") === "version,warehouse_branch_id") return wrap([{ version: 7, warehouse_branch_id: 278 }]);
      return wrap([{ closed_through_date: null }]);
    }
    if (parsed.pathname === "/items/branches") return wrap([{ isActive: 1, isReturn: 0, isBadStock: 0 }]);
    if (parsed.pathname === "/items/v_running_inventory") return Response.json({}, { status: options.stockStatus ?? 403 });
    if (parsed.pathname === "/items/consignment_document") return wrap([]);
    if (parsed.pathname === "/items/consignment_document_line") return wrap([]);
    throw new Error("Unexpected " + parsed.pathname);
  });
}

const draft = {
  requestId: "01234567-89ab-4cde-8fab-0123456789ab", version: null as number | null, agreementId: 4,
  documentDate: "2026-10-29", deliveryReference: " REF-1 ", lines: [{ productId: 22007, quantity: "1.5" }],
};

test("shipment validation captures snapshots and returns contract field errors", async t => {
  stubDirectus(t);
  const valid = await validateShipmentDraft(draft, false);
  assert.equal(valid.agreement?.id, 4);
  assert.equal(valid.deliveryReference, "REF-1");
  assert.equal(valid.lines[0].product?.code, "04431");
  assert.equal(valid.lines[0].quantity, "1.5");
  assert.equal(valid.lines[0].quantityNumber, 1.5);
  assert.equal(JSON.parse(valid.payload).deliveryReference, " REF-1 ");

  await assert.rejects(validateShipmentDraft({ ...draft, documentDate: "2026-12-19" }, false), error =>
    error instanceof ShipmentFailure && error.status === 400 && error.fieldErrors?.documentDate === "Document date cannot be in the future.");
  await assert.rejects(validateShipmentDraft({ ...draft, lines: [] }, true), error =>
    error instanceof ShipmentFailure && error.status === 400 && error.fieldErrors?.lines === "Add at least one product and quantity.");
  await assert.rejects(validateShipmentDraft({ ...draft, deliveryReference: " " }, true), error =>
    error instanceof ShipmentFailure && error.status === 400 && error.fieldErrors?.deliveryReference === "Delivery reference is required.");
  await assert.rejects(validateShipmentDraft({ ...draft, lines: [{ productId: 22007, quantity: "1.2345678" }] }, false), error =>
    error instanceof ShipmentFailure && error.status === 400 && error.fieldErrors?.["lines.0.quantity"]?.includes("at most six decimals") === true);
  stubDirectus(t, { product: false });
  await assert.rejects(validateShipmentDraft({ ...draft, lines: [{ productId: 999, quantity: 1 }] }, false), error =>
    error instanceof ShipmentFailure && error.status === 400 && error.fieldErrors?.lines === "Product 999 is missing or inactive.");
});

test("shipment preview stays blocked when the warehouse stock source is unavailable", async t => {
  stubDirectus(t, { stockStatus: 403 });
  const preview = await previewShipment(draft);
  assert.equal(preview.policyVersion, 7);
  assert.equal(preview.available, false);
  assert.ok(preview.blockers.some(blocker => blocker.code === "STOCK_UNAVAILABLE" && blocker.field === "stockSource"));
  assert.equal(preview.shipmentCost, 34.88);
  assert.equal(preview.unitCost, 23.253333);
  assert.equal(preview.lines[0].baseQuantity, 1.5);
});

test("shipment preview rejects an inactive agreement like the migrated validation contract", async t => {
  stubDirectus(t, { inactiveAgreement: true });
  await assert.rejects(previewShipment(draft), error =>
    error instanceof ShipmentFailure && error.status === 400 &&
    error.fieldErrors?.agreementId === "Choose an Active agreement with an Active consignee.");
});

test("shipment preview returns policy unavailable without throwing", async t => {
  stubDirectus(t, { policy: false });
  const preview = await previewShipment(draft);
  assert.deepEqual(preview.blockers, [{ code: "POLICY_UNAVAILABLE", field: "policy", message: "Policies are unavailable." }]);
  assert.equal(preview.available, false);
  assert.equal(preview.policyVersion, 0);
});

test("shipment creation patch writes CS-DR number, nested lines and creation audit", async t => {
  stubDirectus(t);
  const validated = await validateShipmentDraft(draft, false);
  const patch = shipmentCreationPatch(24, draft.requestId, validated, 18, validated.payload, { summary: { status: "DRAFT" } }, new Date("2026-12-17T17:00:00Z"));
  assert.equal(patch.next_value, 19);
  const row = patch.shipment_drafts.create[0];
  assert.equal(row.document_number, "CS-DR-000018");
  assert.equal(row.document_type, "SHIP");
  assert.equal(row.status, "DRAFT");
  assert.equal(row.agreement_id, 4);
  assert.equal(row.consignee_id, 4);
  assert.equal(row.created_by_user_id, 24);
  assert.equal(row.created_at, "2026-12-18T01:00:00");
  const line = row.shipment_lines.create[0];
  assert.equal(line.line_number, 1);
  assert.equal(line.product_id, 22007);
  assert.equal(line.product_code_snapshot, "04431");
  assert.equal(line.uom_id, 1);
  assert.equal(line.quantity, "1.5");
  const event = row.shipment_events.create[0];
  assert.equal(event.action, "SHIPMENT_DRAFT_CREATED");
  assert.equal(event.reference_type, "SHIPMENT");
  assert.equal(event.actor_user_id, 24);
});
