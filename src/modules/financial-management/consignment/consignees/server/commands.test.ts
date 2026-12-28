import assert from "node:assert/strict";
import { test, beforeEach, afterEach, type TestContext } from "node:test";
import { reviewConsignee, editDraft, submitConsignee, withdrawConsignee } from "./commands";
import { ConsigneeFailure } from "./directus";

const ACTOR = 7;
const originalEnv = process.env;

beforeEach(() => {
  process.env = { ...originalEnv, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
});
afterEach(() => {
  process.env = originalEnv;
});

const schemaField = {
  field: "consignee_revision_key", type: "string",
  schema: { is_nullable: true, is_unique: true, max_length: 64 },
};
const schemaRelation = {
  collection: "consignment_audit_event", field: "created_consignee_id",
  related_collection: "consignment_consignee", meta: { one_field: "creation_events" },
};

function commandRow(overrides: Record<string, unknown> = {}) {
  return {
    consignee_id: "7", status: "DRAFT", version: 1, created_by_user_id: ACTOR,
    legal_name: "Example Corp", trade_name: null, display_name: "Example Corp", tin: "123456789",
    vat_treatment: "VAT", contact_person: "Ada", email: "ada@example.com", phone: "09171234567",
    address_line: "123 Main", city: "Manila", province: "Metro Manila", postal_code: "1000",
    default_commission_rate: 10, default_payment_terms_days: 30,
    default_settlement_frequency: "MONTHLY", default_sales_report_frequency: "MONTHLY",
    default_exposure_limit: 1000, default_shrinkage_responsibility: "CONSIGNEE",
    default_ewt_rate: 2, default_price_tolerance: 5, default_listing_fee_settlement: "OFFSET",
    ...overrides,
  };
}

function detailRow(overrides: Record<string, unknown> = {}) {
  const row = commandRow(overrides);
  const createdAt = "2026-12-17T09:00:00";
  return {
    ...row, created_at: createdAt, updated_at: createdAt, submitted_at: null, reviewed_at: null,
    rejection_reason: null, replaces_consignee_id: null,
    consignee_code: "CS-CON-000007",
    created_by_user_id: { user_id: ACTOR, user_fname: "Ada", user_mname: null, user_lname: "Staff" },
    submitted_by_user_id: null, reviewed_by_user_id: null,
  };
}

function draft(overrides: Record<string, unknown> = {}) {
  return {
    requestId: "01234567-89ab-4cde-8fab-0123456789ab", version: 1,
    legalName: "Example Corp", tradeName: "", tin: "123-456-789", vatTreatment: "VAT",
    contactPerson: "Ada", email: "ada@example.com", phone: "0917 123 4567",
    addressLine: "123 Main", city: "Manila", province: "Metro Manila", postalCode: "1000",
    defaults: {
      commissionRate: 10, paymentTermsDays: 30, settlementFrequency: "MONTHLY",
      salesReportFrequency: "MONTHLY", exposureLimit: 1000, shrinkageResponsibility: "CONSIGNEE",
      ewtRate: 2, priceTolerance: 5, listingFeeSettlement: "OFFSET",
    },
    ...overrides,
  };
}

function mockDirectus(t: TestContext, options: {
  row?: Record<string, unknown>; detail?: Record<string, unknown>;
  patch?: () => Response; onPatch?: (body: Record<string, unknown>) => void;
} = {}) {
  const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path: parsed.pathname + parsed.search, body });
    if (method === "GET" && parsed.pathname.endsWith("/fields/consignment_audit_event/consignee_revision_key")) {
      return Response.json({ data: schemaField });
    }
    if (method === "GET" && parsed.pathname.endsWith("/relations/consignment_audit_event/created_consignee_id")) {
      return Response.json({ data: schemaRelation });
    }
    if (method === "PATCH" && parsed.pathname.includes("/items/consignment_consignee/")) {
      options.onPatch?.(body);
      if (options.patch) return options.patch();
      const version = Number(body?.version) || 2;
      return Response.json({ data: { consignee_id: "7", version } });
    }
    if (method === "GET" && parsed.pathname === "/items/consignment_consignee") {
      const fields = parsed.searchParams.get("fields") ?? "";
      if (fields.includes("consignee_code")) return Response.json({ data: [detailRow(options.detail)] });
      return Response.json({ data: [commandRow(options.row)] });
    }
    throw new Error("Unexpected request " + method + " " + url);
  });
  return calls;
}

test("edit draft validates version and sends one nested Directus update with audit", async t => {
  const calls = mockDirectus(t, { detail: { version: 2 } });
  const result = await editDraft(ACTOR, "7", draft({
    legalName: "Updated Corp", defaults: {
      commissionRate: 12, paymentTermsDays: 30, settlementFrequency: "MONTHLY",
      salesReportFrequency: "MONTHLY", exposureLimit: 1000, shrinkageResponsibility: "CONSIGNEE",
      ewtRate: 2, priceTolerance: 5, listingFeeSettlement: "OFFSET",
    },
  }));
  assert.equal(result.version, 2);
  const patches = calls.filter(call => call.method === "PATCH");
  assert.equal(patches.length, 1);
  const p = patches[0].body!;
  assert.equal(p.legal_name, "Updated Corp");
  assert.equal(p.display_name, "Updated Corp");
  assert.equal(p.tin, "123456789");
  assert.equal(p.version, 2);
  assert.match(String(p.updated_at), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
  const events = (p.creation_events as { create: Record<string, unknown>[] }).create;
  assert.equal(events.length, 1);
  const event = events[0];
  assert.equal(event.action, "CONSIGNEE_DRAFT_UPDATED");
  assert.equal(event.actor_user_id, ACTOR);
  assert.equal(event.reference_type, "CONSIGNEE");
  assert.equal(event.reference_id, "7");
  assert.equal(event.consignee_revision_key, "CONSIGNEE:7:2");
  assert.equal(event.occurred_at, p.updated_at);
  const details = JSON.parse(String(event.details_json));
  assert.equal(details.before.legal_name, "Example Corp");
  assert.equal(details.after.legal_name, "Updated Corp");
  assert.equal(details.after.default_commission_rate, 12);
});

test("edit draft rejects wrong status and stale version before writing", async t => {
  let calls = mockDirectus(t, { row: commandRow({ status: "PENDING" }) });
  await assert.rejects(editDraft(ACTOR, "7", draft()), error => error instanceof ConsigneeFailure &&
    error.status === 409 && error.message === "Only Draft consignees can be edited.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockDirectus(t, { row: commandRow({ version: 2 }) });
  await assert.rejects(editDraft(ACTOR, "7", draft()), error => error instanceof ConsigneeFailure &&
    error.status === 409 && error.message === "This draft changed since you opened it. Reload the saved draft before editing again.");
  await assert.rejects(editDraft(ACTOR, "7", draft({ version: null })), error => error instanceof ConsigneeFailure && error.status === 409);
  assert.equal(calls.some(call => call.method === "PATCH"), false);
});

test("non-creator edit keeps the original creator and audits the acting user", async t => {
  const calls = mockDirectus(t, { row: commandRow({ created_by_user_id: 7, version: 1 }), detail: { version: 2 } });
  const result = await editDraft(8, "7", draft({ legalName: "Staff Corrected" }));
  assert.equal(result.summary.createdByMe, false);
  const patch = calls.find(call => call.method === "PATCH")!.body!;
  assert.equal("created_by_user_id" in patch, false);
  assert.equal(patch.version, 2);
  const event = (patch.creation_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.actor_user_id, 8);
  assert.equal(event.consignee_revision_key, "CONSIGNEE:7:2");
});

test("submit requires complete persisted fields and transitions Draft to Pending with audit", async t => {
  const incomplete = mockDirectus(t, { row: commandRow({ tin: null, email: null, address_line: null }) });
  await assert.rejects(submitConsignee(ACTOR, "7", { version: 1 }),
    error => error instanceof ConsigneeFailure && error.status === 400 &&
      error.fieldErrors?.tin === "TIN is required before submission or approval." &&
      error.fieldErrors?.email === "Email is required before submission or approval." &&
      error.fieldErrors?.addressLine === "Business address is required before submission or approval.");
  assert.equal(incomplete.some(call => call.method === "PATCH"), false);

  const calls = mockDirectus(t, { detail: { status: "PENDING", version: 2 } });
  const result = await submitConsignee(ACTOR, "7", { version: 1, reason: "", requestId: "ignored" });
  assert.equal(result.summary.status, "PENDING");
  assert.equal(result.version, 2);
  const patches = calls.filter(call => call.method === "PATCH");
  assert.equal(patches.length, 1);
  const event = (patches[0].body!.creation_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(patches[0].body!.status, "PENDING");
  assert.equal(patches[0].body!.submitted_by_user_id, ACTOR);
  assert.equal(patches[0].body!.submitted_at, patches[0].body!.updated_at);
  assert.equal(patches[0].body!.version, 2);
  assert.equal(event.action, "CONSIGNEE_SUBMITTED");
  assert.equal(event.consignee_revision_key, "CONSIGNEE:7:2");
  assert.deepEqual(JSON.parse(String(event.details_json)), { from: "DRAFT", to: "PENDING", reason: null });
});

test("submit rejects missing version and ineligible status", async t => {
  mockDirectus(t);
  await assert.rejects(submitConsignee(ACTOR, "7", {}), error => error instanceof ConsigneeFailure &&
    error.status === 400 && error.fieldErrors?.version === "Reload the record before continuing.");
  const calls = mockDirectus(t, { row: commandRow({ status: "PENDING" }) });
  await assert.rejects(submitConsignee(ACTOR, "7", { version: 1 }), error => error instanceof ConsigneeFailure && error.status === 409);
  assert.equal(calls.some(call => call.method === "PATCH"), false);
});

test("non-creator submit and withdraw keep the original creator and audit the acting user", async t => {
  const submitCalls = mockDirectus(t, { row: commandRow({ created_by_user_id: 5, version: 1 }), detail: { status: "PENDING", version: 2 } });
  const submitted = await submitConsignee(ACTOR, "7", { version: 1 });
  assert.equal(submitted.summary.status, "PENDING");
  const submitPatch = submitCalls.find(call => call.method === "PATCH")!.body!;
  assert.equal(submitPatch.submitted_by_user_id, ACTOR);
  assert.equal("created_by_user_id" in submitPatch, false);
  const submitEvent = (submitPatch.creation_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(submitEvent.actor_user_id, ACTOR);
  assert.equal(submitEvent.action, "CONSIGNEE_SUBMITTED");

  const withdrawCalls = mockDirectus(t, { row: commandRow({ status: "PENDING", created_by_user_id: 5, version: 2 }), detail: { status: "DRAFT", version: 3 } });
  const withdrawn = await withdrawConsignee(ACTOR, "7", { version: 2, reason: "Staff correction" });
  assert.equal(withdrawn.summary.status, "DRAFT");
  const withdrawPatch = withdrawCalls.find(call => call.method === "PATCH")!.body!;
  assert.equal("created_by_user_id" in withdrawPatch, false);
  assert.equal(withdrawPatch.version, 3);
  const withdrawEvent = (withdrawPatch.creation_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(withdrawEvent.actor_user_id, ACTOR);
  assert.equal(withdrawEvent.action, "CONSIGNEE_WITHDRAWN");
});

test("withdraw transitions Pending to Draft, clears review metadata and preserves trimmed note", async t => {
  const calls = mockDirectus(t, { row: commandRow({ status: "PENDING", version: 2 }), detail: { status: "DRAFT", version: 3 } });
  const result = await withdrawConsignee(ACTOR, "7", { version: 2, reason: "  Need corrections  " });
  assert.equal(result.summary.status, "DRAFT");
  assert.equal(result.version, 3);
  const patches = calls.filter(call => call.method === "PATCH");
  assert.equal(patches.length, 1);
  const p = patches[0].body!;
  assert.equal(p.status, "DRAFT");
  assert.equal(p.submitted_by_user_id, null);
  assert.equal(p.submitted_at, null);
  assert.equal(p.reviewed_by_user_id, null);
  assert.equal(p.reviewed_at, null);
  assert.equal(p.rejection_reason, null);
  assert.equal(p.version, 3);
  const event = (p.creation_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "CONSIGNEE_WITHDRAWN");
  assert.equal(event.consignee_revision_key, "CONSIGNEE:7:3");
  assert.deepEqual(JSON.parse(String(event.details_json)), { from: "PENDING", to: "DRAFT", reason: "Need corrections" });
});

test("withdraw validates status, version and note length before writing", async t => {
  let calls = mockDirectus(t, { row: commandRow({ status: "DRAFT" }) });
  await assert.rejects(withdrawConsignee(ACTOR, "7", { version: 1 }), error => error instanceof ConsigneeFailure && error.status === 409);
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockDirectus(t, { row: commandRow({ status: "PENDING", version: 2 }) });
  await assert.rejects(withdrawConsignee(ACTOR, "7", { version: 2, reason: "x".repeat(1001) }), error =>
    error instanceof ConsigneeFailure && error.status === 400 && !!error.fieldErrors?.reason);
  assert.equal(calls.some(call => call.method === "PATCH"), false);
});

test("unique revision conflict returns 409 without a second write or success readback", async t => {
  const calls = mockDirectus(t, {
    patch: () => Response.json({ errors: [{ extensions: { code: "RECORD_NOT_UNIQUE", field: "consignee_revision_key" } }] }, { status: 400 }),
  });
  await assert.rejects(editDraft(ACTOR, "7", draft()), error => error instanceof ConsigneeFailure &&
    error.status === 409 && error.message === "This draft changed since you opened it. Reload the saved draft before editing again.");
  assert.equal(calls.filter(call => call.method === "PATCH").length, 1);
  assert.equal(calls.filter(call => call.method === "GET" && call.path.includes("consignee_code")).length, 0);
});

test("approve allows same-account review, validates stored fields and records audit", async t => {
  const incomplete = mockDirectus(t, { row: commandRow({ status: "PENDING", version: 2, tin: null, email: null }) });
  await assert.rejects(reviewConsignee(ACTOR, "7", { version: 2 }, true), error => error instanceof ConsigneeFailure &&
    error.status === 400 &&
    error.fieldErrors?.tin === "TIN is required before submission or approval." &&
    error.fieldErrors?.email === "Email is required before submission or approval.");
  assert.equal(incomplete.some(call => call.method === "PATCH"), false);

  const calls = mockDirectus(t, {
    row: commandRow({ status: "PENDING", version: 2, created_by_user_id: ACTOR }),
    detail: { status: "ACTIVE", version: 3 },
  });
  const result = await reviewConsignee(ACTOR, "7", { version: 2, reason: "ignored" }, true);
  assert.equal(result.summary.status, "ACTIVE");
  assert.equal(result.version, 3);
  assert.equal(result.canReview, false);
  assert.equal(result.editable, false);
  const patches = calls.filter(call => call.method === "PATCH");
  assert.equal(patches.length, 1);
  const p = patches[0].body!;
  assert.equal(p.status, "ACTIVE");
  assert.equal(p.reviewed_by_user_id, ACTOR);
  assert.equal(p.reviewed_at, p.updated_at);
  assert.equal(p.rejection_reason, null);
  assert.equal(p.version, 3);
  const event = (p.creation_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "CONSIGNEE_APPROVED");
  assert.equal(event.actor_user_id, ACTOR);
  assert.equal(event.reference_type, "CONSIGNEE");
  assert.equal(event.reference_id, "7");
  assert.equal(event.consignee_revision_key, "CONSIGNEE:7:3");
  assert.equal(event.occurred_at, p.updated_at);
  assert.deepEqual(JSON.parse(String(event.details_json)), { from: "PENDING", to: "ACTIVE", reason: null });
});

test("reject requires a trimmed reason, stores rejection metadata and records audit", async t => {
  for (const reason of [undefined, "   ", "x".repeat(1001)]) {
    const calls = mockDirectus(t, { row: commandRow({ status: "PENDING", version: 2, created_by_user_id: ACTOR }) });
    await assert.rejects(reviewConsignee(ACTOR, "7", { version: 2, reason }, false), error =>
      error instanceof ConsigneeFailure && error.status === 400 &&
      error.fieldErrors?.reason === "Enter a rejection reason of 1 to 1,000 characters.");
    assert.equal(calls.some(call => call.method === "PATCH"), false);
  }

  const calls = mockDirectus(t, {
    row: commandRow({ status: "PENDING", version: 2, created_by_user_id: ACTOR }),
    detail: { status: "REJECTED", version: 3 },
  });
  const result = await reviewConsignee(ACTOR, "7", { version: 2, reason: "  Missing BIR 2303  " }, false);
  assert.equal(result.summary.status, "REJECTED");
  assert.equal(result.version, 3);
  const patches = calls.filter(call => call.method === "PATCH");
  assert.equal(patches.length, 1);
  const p = patches[0].body!;
  assert.equal(p.status, "REJECTED");
  assert.equal(p.reviewed_by_user_id, ACTOR);
  assert.equal(p.reviewed_at, p.updated_at);
  assert.equal(p.rejection_reason, "Missing BIR 2303");
  assert.equal(p.version, 3);
  const event = (p.creation_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "CONSIGNEE_REJECTED");
  assert.equal(event.consignee_revision_key, "CONSIGNEE:7:3");
  assert.deepEqual(JSON.parse(String(event.details_json)), { from: "PENDING", to: "REJECTED", reason: "Missing BIR 2303" });
});

test("review rejects invalid input, missing version, stale version and ineligible status before writing", async t => {
  let calls = mockDirectus(t);
  await assert.rejects(reviewConsignee(ACTOR, "7", null, true), error => error instanceof ConsigneeFailure &&
    error.status === 400 && error.message === "Invalid request.");
  await assert.rejects(reviewConsignee(ACTOR, "7", {}, true), error => error instanceof ConsigneeFailure &&
    error.status === 400 && error.fieldErrors?.version === "Reload the record before continuing.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockDirectus(t, { row: commandRow({ status: "PENDING", version: 2 }) });
  await assert.rejects(reviewConsignee(ACTOR, "7", { version: 1 }, true), error =>
    error instanceof ConsigneeFailure && error.status === 409 &&
    error.message === "This record changed or is no longer eligible. Reload its preview before continuing.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockDirectus(t, { row: commandRow({ status: "ACTIVE", version: 2 }) });
  await assert.rejects(reviewConsignee(ACTOR, "7", { version: 2, reason: "No longer pending" }, false), error =>
    error instanceof ConsigneeFailure && error.status === 409);
  assert.equal(calls.some(call => call.method === "PATCH"), false);
});

test("review unique revision conflict returns 409 without success readback", async t => {
  const calls = mockDirectus(t, {
    row: commandRow({ status: "PENDING", version: 2 }),
    patch: () => Response.json({ errors: [{ extensions: { code: "RECORD_NOT_UNIQUE", field: "consignee_revision_key" } }] }, { status: 400 }),
  });
  await assert.rejects(reviewConsignee(ACTOR, "7", { version: 2 }, true), error =>
    error instanceof ConsigneeFailure && error.status === 409 &&
    error.message === "This record changed or is no longer eligible. Reload its preview before continuing.");
  assert.equal(calls.filter(call => call.method === "PATCH").length, 1);
  assert.equal(calls.filter(call => call.method === "GET" && call.path.includes("consignee_code")).length, 0);
});

test("unavailable workflow schema blocks writes with 503", async t => {
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    const parsed = new URL(url);
    if (init.method === "PATCH") throw new Error("must not write");
    if (parsed.pathname === "/items/consignment_consignee") return Response.json({ data: [commandRow()] });
    if (parsed.pathname.endsWith("/fields/consignment_audit_event/consignee_revision_key")) return Response.json({}, { status: 404 });
    return Response.json({ data: schemaRelation });
  });
  await assert.rejects(submitConsignee(ACTOR, "7", { version: 1 }), error =>
    error instanceof ConsigneeFailure && error.status === 503 && /schema is unavailable/.test(error.message));
});
