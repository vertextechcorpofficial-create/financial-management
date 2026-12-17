import assert from "node:assert/strict";
import { test } from "node:test";
import { creationInput, verifyCreationRetry } from "./draft";
import { creationPatch, requireCreationRelations } from "./creation";
import { ConsigneeFailure } from "./directus";

const draft = { requestId: "01234567-89ab-4cde-8fab-0123456789ab", legalName: " Example " };

test("partial drafts preserve the display name, normalize TIN and ignore actor and numbering overrides", () => {
  const { fields } = creationInput({ ...draft, tin: "123-456-789", created_by_user_id: 1, consignee_code: "x", status: "ACTIVE" });
  assert.equal(fields.display_name, "Example");
  assert.equal(fields.tin, "123456789");
  assert.equal(fields.default_commission_rate, null);
  assert.equal("created_by_user_id" in fields, false);
  assert.equal("consignee_code" in fields, false);
  assert.equal("status" in fields, false);
  assert.equal(creationInput({ ...draft, tradeName: " Store " }).fields.display_name, "Store");
});

test("invalid drafts return the form's field keys", () => {
  for (const [key, value] of Object.entries({
    requestId: "bad", legalName: " ", tradeName: "a".repeat(161), tin: "123",
    vatTreatment: "UNKNOWN", email: "abc", phone: "123", "defaults.paymentTermsDays": 1.2,
    "defaults.exposureLimit": 1e14, "defaults.commissionRate": 0, "defaults.ewtRate": 25.000001,
    "defaults.priceTolerance": 0.0000001, "defaults.settlementFrequency": "BIWEEKLY",
  })) {
    const change = key.startsWith("defaults.") ? { defaults: { [key.slice(9)]: value } } : { [key]: value };
    assert.throws(() => creationInput({ ...draft, ...change }), error =>
      error instanceof ConsigneeFailure && error.status === 400 && !!error.fieldErrors?.[key], key);
  }
});

test("accept valid zero rates, six decimal places and inclusive upper limits", () => {
  const defaults = { commissionRate: 60, paymentTermsDays: 120, ewtRate: 0, priceTolerance: 50, exposureLimit: 0.000001 };
  const { fields } = creationInput({ ...draft, defaults });
  assert.equal(fields.default_ewt_rate, 0);
  assert.equal(fields.default_exposure_limit, 0.000001);
});

test("replays accept equivalent Spring decimal formatting and reject changed content", () => {
  const { fields } = creationInput({ ...draft, defaults: { commissionRate: 10 } });
  const payload = JSON.stringify(fields).replace(':10,', ':1E+1,');
  verifyCreationRetry(payload, fields);
  assert.throws(() => verifyCreationRetry(payload, { ...fields, legal_name: "Changed" }), { status: 409 });
  assert.throws(() => verifyCreationRetry(null, fields), { status: 409 });
});

test("CS-CON uses the durable counter and a single Manila timestamp for draft and audit", () => {
  const parsed = creationInput(draft);
  const patch = creationPatch(24, parsed, 7, new Date("2026-12-17T17:00:00Z"));
  assert.equal(patch.next_value, 8);
  const [row] = patch.consignee_drafts.create;
  assert.equal(row.consignee_code, "CS-CON-000007");
  assert.equal(row.status, "DRAFT");
  assert.equal(row.created_at, "2026-12-18T01:00:00");
  assert.equal(row.created_by_user_id, 24);
  const [audit] = row.creation_events.create;
  assert.equal(audit.actor_user_id, 24);
  assert.equal(audit.occurred_at, row.created_at);
  assert.deepEqual(JSON.parse(audit.details_json).after, JSON.parse(row.creation_payload));
  assert.equal("reference_id" in audit, false);
  assert.equal(creationPatch(24, parsed, 1000000).consignee_drafts.create[0].consignee_code, "CS-CON-1000000");
  for (const bad of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER])
    assert.throws(() => creationPatch(24, parsed, bad), { status: 409 });
});

test("creation refuses missing or misdirected relationships even on HTTP 200", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  const sequence = { collection: "consignment_consignee", field: "creation_namespace",
    related_collection: "consignment_number_sequence", meta: { one_field: "consignee_drafts" } };
  const event = { collection: "consignment_audit_event", field: "created_consignee_id",
    related_collection: "consignment_consignee", meta: { one_field: "creation_events" } };
  const results = [{}, sequence, { ...event, related_collection: "consignment_agreement" }, sequence, event];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method ?? "GET", "GET");
    assert.ok(url.includes("/relations/"));
    return Response.json({ data: results.shift() });
  });
  await assert.rejects(requireCreationRelations(), { status: 503 });
  await assert.rejects(requireCreationRelations(), { status: 503 });
  await requireCreationRelations();
  assert.equal(results.length, 0);
});
