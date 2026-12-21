import assert from "node:assert/strict";
import { test, beforeEach, afterEach, type TestContext } from "node:test";
import { createReplacementDraft } from "./commands";
import { ConsigneeFailure } from "./directus";
import { creationInput } from "./draft";

const ACTOR = 7;
const OTHER = 5;
const REQUEST_ID = "01234567-89ab-4cde-8fab-0123456789ab";
const originalEnv = process.env;

beforeEach(() => {
  process.env = { ...originalEnv, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
});
afterEach(() => {
  process.env = originalEnv;
});

const sourceRow = {
  consignee_id: "7", status: "REJECTED", version: 2, created_by_user_id: OTHER,
  legal_name: "Example Corp", trade_name: null, display_name: "Example Corp", tin: "123456789",
  vat_treatment: "VAT", contact_person: "Ada", email: "ada@example.com", phone: "09171234567",
  address_line: "123 Main", city: "Manila", province: "Metro Manila", postal_code: "1000",
  default_commission_rate: 10, default_payment_terms_days: 30,
  default_settlement_frequency: "MONTHLY", default_sales_report_frequency: "MONTHLY",
  default_exposure_limit: 1000, default_shrinkage_responsibility: "CONSIGNEE",
  default_ewt_rate: 2, default_price_tolerance: 5, default_listing_fee_settlement: "OFFSET",
};

function sourceInput(requestId = REQUEST_ID, overrides: Record<string, unknown> = {}) {
  return {
    requestId, version: 2, legalName: "Example Corp", tradeName: "", tin: "123456789", vatTreatment: "VAT",
    contactPerson: "Ada", email: "ada@example.com", phone: "09171234567",
    addressLine: "123 Main", city: "Manila", province: "Metro Manila", postalCode: "1000",
    defaults: {
      commissionRate: 10, paymentTermsDays: 30, settlementFrequency: "MONTHLY",
      salesReportFrequency: "MONTHLY", exposureLimit: 1000, shrinkageResponsibility: "CONSIGNEE",
      ewtRate: 2, priceTolerance: 5, listingFeeSettlement: "OFFSET",
    },
    ...overrides,
  };
}

function detailFixture(overrides: Record<string, unknown> = {}) {
  return {
    ...sourceRow, consignee_code: "CS-CON-000007",
    created_by_user_id: { user_id: OTHER, user_fname: "Other", user_mname: null, user_lname: "User" },
    submitted_by_user_id: null, reviewed_by_user_id: null, created_at: "2026-12-17T09:00:00",
    submitted_at: null, updated_at: "2026-12-17T09:00:00", reviewed_at: null,
    rejection_reason: "Missing BIR 2303", replaces_consignee_id: null, ...overrides,
  };
}

function mockReplacementDirectus(t: TestContext, options: {
  row?: Record<string, unknown> | null;
  existing?: { consignee_id: string; creation_payload: string | null }[];
  newId?: string;
  sequencePatch?: () => Response;
  onSequencePatch?: (body: Record<string, unknown>) => void;
} = {}) {
  const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  let existing = options.existing ?? [];
  let createdRow: Record<string, unknown> | null = null;
  let failedOnce = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path: parsed.pathname + parsed.search, body });
    if (method === "GET" && parsed.pathname.endsWith("/relations/consignment_consignee/creation_namespace")) {
      return Response.json({ data: { collection: "consignment_consignee", field: "creation_namespace", related_collection: "consignment_number_sequence", meta: { one_field: "consignee_drafts" } } });
    }
    if (method === "GET" && parsed.pathname.endsWith("/relations/consignment_audit_event/created_consignee_id")) {
      return Response.json({ data: { collection: "consignment_audit_event", field: "created_consignee_id", related_collection: "consignment_consignee", meta: { one_field: "creation_events" } } });
    }
    if (parsed.pathname === "/items/consignment_number_sequence/CS-CON") {
      if (method === "GET") return Response.json({ data: { next_value: 7 } });
      if (method === "PATCH") {
        options.onSequencePatch?.(body);
        if (options.sequencePatch && !failedOnce) {
          failedOnce = true;
          return options.sequencePatch();
        }
        createdRow = (body.consignee_drafts as { create: Record<string, unknown>[] }).create[0];
        existing = [{ consignee_id: options.newId ?? "42", creation_payload: String(createdRow.creation_payload) }];
        return Response.json({ data: { namespace: "CS-CON", next_value: body.next_value } });
      }
    }
    if (method === "GET" && parsed.pathname === "/items/consignment_consignee") {
      const fieldsParam = parsed.searchParams.get("fields") ?? "";
      if (fieldsParam.includes("consignee_code")) {
        const overrides = createdRow
          ? {
              ...createdRow, consignee_id: options.newId ?? "42",
              created_by_user_id: { user_id: ACTOR, user_fname: "Acting", user_mname: null, user_lname: "Staff" },
              status: "DRAFT", version: 0, submitted_by_user_id: null, reviewed_by_user_id: null,
              submitted_at: null, reviewed_at: null, rejection_reason: null,
              replaces_consignee_id: createdRow.replaces_consignee_id ?? null,
            }
          : {
              consignee_id: options.newId ?? "42", consignee_code: "CS-CON-000007", status: "DRAFT", version: 0,
              created_by_user_id: { user_id: ACTOR, user_fname: "Acting", user_mname: null, user_lname: "Staff" },
              replaces_consignee_id: "7",
            };
        return Response.json({ data: [detailFixture(overrides)] });
      }
      if (fieldsParam.includes("creation_payload")) return Response.json({ data: existing });
      return Response.json({ data: options.row === null ? [] : [options.row ?? sourceRow] });
    }
    throw new Error("Unexpected request " + method + " " + url);
  });
  return calls;
}

test("replacement draft copies a rejected source into a linked draft and audits the acting user", async t => {
  const calls = mockReplacementDirectus(t, { newId: "42" });
  const result = await createReplacementDraft(ACTOR, "7", { version: 2, requestId: REQUEST_ID });
  assert.equal(result.summary.id, "42");
  assert.equal(result.summary.status, "DRAFT");
  assert.equal(result.version, 0);
  assert.equal(result.replacesConsigneeId, "7");
  assert.equal(result.editable, true);
  assert.equal(result.canReplace, false);

  const patches = calls.filter(call => call.method === "PATCH");
  assert.equal(patches.length, 1);
  const body = patches[0].body!;
  assert.equal(body.next_value, 8);
  const row = (body.consignee_drafts as { create: Record<string, unknown>[] }).create[0];
  assert.equal(row.consignee_code, "CS-CON-000007");
  assert.equal(row.status, "DRAFT");
  assert.equal(row.created_by_user_id, ACTOR);
  assert.equal(row.replaces_consignee_id, "7");
  assert.equal(row.legal_name, "Example Corp");
  assert.equal(row.tin, "123456789");
  assert.equal("version" in row, false);
  const event = (row.creation_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "CONSIGNEE_DRAFT_CREATED");
  assert.equal(event.actor_user_id, ACTOR);
  assert.equal(JSON.parse(String(event.details_json)).after.replaces_consignee_id, "7");
  assert.equal(JSON.parse(String(row.creation_payload)).replaces_consignee_id, "7");
  assert.equal(calls.some(call => call.method === "PATCH" && call.path.includes("/items/consignment_consignee")), false);
});

test("replacement draft replay with the same request ID returns the existing draft", async t => {
  const expectedPayload = JSON.stringify(creationInput(sourceInput(), "7").fields);
  const calls = mockReplacementDirectus(t, {
    existing: [{ consignee_id: "42", creation_payload: expectedPayload }],
    newId: "42",
  });
  const result = await createReplacementDraft(ACTOR, "7", { version: 2, requestId: REQUEST_ID });
  assert.equal(result.summary.id, "42");
  assert.equal(result.summary.status, "DRAFT");
  assert.equal(result.replacesConsigneeId, "7");
  assert.equal(calls.filter(call => call.method === "PATCH").length, 0);
  assert.equal(calls.filter(call => call.path.includes("consignment_number_sequence")).length, 0);
});

test("replacement draft rejects a changed request retry with 409 before writing", async t => {
  const changedPayload = JSON.stringify(creationInput(sourceInput(), "7").fields).replace("Example Corp", "Changed Corp");
  const calls = mockReplacementDirectus(t, {
    existing: [{ consignee_id: "42", creation_payload: changedPayload }],
    newId: "42",
  });
  await assert.rejects(createReplacementDraft(ACTOR, "7", { version: 2, requestId: REQUEST_ID }), error =>
    error instanceof ConsigneeFailure && error.status === 409 &&
    error.message === "This creation request was already saved with different values. Reopen the saved draft.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);
});

test("replacement draft validates source state, version, request ID and missing record before writing", async t => {
  let calls = mockReplacementDirectus(t, { row: { ...sourceRow, status: "ACTIVE" } });
  await assert.rejects(createReplacementDraft(ACTOR, "7", { version: 2, requestId: REQUEST_ID }), error =>
    error instanceof ConsigneeFailure && error.status === 409 &&
    error.message === "This record changed or is no longer eligible. Reload its preview before continuing.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockReplacementDirectus(t, { row: sourceRow });
  await assert.rejects(createReplacementDraft(ACTOR, "7", { version: 1, requestId: REQUEST_ID }), error =>
    error instanceof ConsigneeFailure && error.status === 409);
  await assert.rejects(createReplacementDraft(ACTOR, "7", {}), error =>
    error instanceof ConsigneeFailure && error.status === 400 &&
    error.fieldErrors?.version === "Reload the record before continuing.");
  await assert.rejects(createReplacementDraft(ACTOR, "7", { version: 2, requestId: "bad" }), error =>
    error instanceof ConsigneeFailure && error.status === 400 &&
    error.fieldErrors?.requestId === "A valid creation request ID is required.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockReplacementDirectus(t, { row: null });
  await assert.rejects(createReplacementDraft(ACTOR, "7", { version: 2, requestId: REQUEST_ID }), error =>
    error instanceof ConsigneeFailure && error.status === 404 && error.message === "Consignee not found.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);
});

test("replacement draft retries once after a competing sequence code conflict", async t => {
  const calls = mockReplacementDirectus(t, {
    newId: "42",
    sequencePatch: () => Response.json({ errors: [{ extensions: { code: "RECORD_NOT_UNIQUE" } }] }, { status: 400 }),
  });
  const result = await createReplacementDraft(ACTOR, "7", { version: 2, requestId: REQUEST_ID });
  assert.equal(result.summary.id, "42");
  assert.equal(calls.filter(call => call.method === "PATCH" && call.path.includes("consignment_number_sequence")).length, 2);
});
