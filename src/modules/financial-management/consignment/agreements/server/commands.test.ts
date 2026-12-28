import assert from "node:assert/strict";
import { test, beforeEach, afterEach, type TestContext } from "node:test";
import { AgreementFailure } from "./directus";
import { agreementCreationInput } from "./draft";
import {
  approveAgreement, closeAgreement, createAgreement, rejectAgreement, submitAgreement, updateAgreement,
} from "./commands";
import { agreementClosureReadiness } from "./closure";

const ACTOR = 24;
const OTHER = 5;
const REQUEST_ID = "01234567-89ab-4cde-8fab-0123456789ab";
const originalEnv = process.env;

beforeEach(() => {
  process.env = { ...originalEnv, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
});
afterEach(() => {
  process.env = originalEnv;
});

const terms = {
  commissionRate: 10, paymentTermsDays: 30, settlementFrequency: "MONTHLY", salesReportFrequency: "MONTHLY",
  exposureLimit: 1000, shrinkageResponsibility: "CONSIGNEE", ewtRate: 2, priceTolerance: 5, listingFeeSettlement: "OFFSET",
};
const draftInput = (overrides: Record<string, unknown> = {}) => ({
  requestId: REQUEST_ID, version: null, consigneeId: "4", startDate: "2026-12-18", endDate: "2027-12-17", terms, ...overrides,
});
const baseRow = {
  agreement_id: "7", status: "DRAFT", version: 1, consignee_id: { consignee_id: "4" },
  start_date: "2026-12-18", end_date: "2027-12-17", commission_rate: 40, payment_terms_days: 30,
  settlement_frequency: "MONTHLY", sales_report_frequency: "MONTHLY", exposure_limit: 1000,
  shrinkage_responsibility: "CONSIGNEE", ewt_rate: 2, price_tolerance: 5, listing_fee_settlement: "OFFSET", vat_treatment: "NON_VAT",
};
const userRow = (id: number, first = "Ada") => ({ user_id: id, user_fname: first, user_mname: null, user_lname: "Staff" });
const consigneeChoice = {
  consignee_id: "4", consignee_code: "CS-CON-000004", display_name: "Test Trade", status: "ACTIVE", vat_treatment: "NON_VAT",
  default_commission_rate: 10, default_payment_terms_days: 30, default_settlement_frequency: "MONTHLY",
  default_sales_report_frequency: "MONTHLY", default_exposure_limit: 1000, default_shrinkage_responsibility: "CONSIGNEE",
  default_ewt_rate: 2, default_price_tolerance: 5, default_listing_fee_settlement: "OFFSET",
};
function detailRow(overrides: Record<string, unknown> = {}) {
  return {
    ...baseRow, agreement_reference: "CS-AGR-000007", consignee_id: consigneeChoice,
    created_by_user_id: userRow(OTHER, "Other"), updated_at: "2026-12-18T09:00:00", created_at: "2026-12-18T09:00:00",
    submitted_at: null, reviewed_at: null, closed_at: null, closure_reason: null, rejection_reason: null,
    version: 1, submitted_by_user_id: null, reviewed_by_user_id: null, closed_by_user_id: null, ...overrides,
  };
}

function mockAgreementDirectus(t: TestContext, options: {
  row?: Record<string, unknown> | null;
  detail?: Record<string, unknown>;
  activeConsignee?: { status: string; vat_treatment: string | null };
  openAgreement?: boolean;
  existing?: { agreement_id: string; creation_payload: string | null }[];
  sequenceNext?: number;
  sequenceMissing?: boolean;
  sequencePatch?: () => Response;
  patch?: () => Response;
  blockers?: { pending?: number; outstanding?: number; unpaid?: number };
  schemaMissing?: boolean;
  onPatch?: (body: Record<string, unknown>, path: string) => void;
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
    const path = parsed.pathname;
    if (method === "GET" && path.endsWith("/fields/consignment_audit_event/agreement_revision_key")) {
      return options.schemaMissing ? Response.json({}, { status: 404 }) : Response.json({ data: { field: "agreement_revision_key", type: "string", schema: { is_nullable: true, is_unique: true, max_length: 64 } } });
    }
    if (method === "GET" && path.endsWith("/fields/consignment_agreement/open_consignee_id")) {
      return options.schemaMissing ? Response.json({}, { status: 404 }) : Response.json({ data: { field: "open_consignee_id", type: "bigInteger", schema: { is_generated: true, is_unique: true } } });
    }
    if (method === "GET" && path.endsWith("/relations/consignment_audit_event/created_agreement_id")) {
      return options.schemaMissing ? Response.json({}, { status: 404 }) : Response.json({ data: { collection: "consignment_audit_event", field: "created_agreement_id", related_collection: "consignment_agreement", meta: { one_field: "agreement_events" } } });
    }
    if (method === "GET" && path.endsWith("/relations/consignment_agreement/creation_namespace")) {
      return Response.json({ data: { collection: "consignment_agreement", field: "creation_namespace", related_collection: "consignment_number_sequence", meta: { one_field: "agreement_drafts" } } });
    }
    if (path === "/items/consignment_number_sequence/CS-AGR") {
      if (method === "GET") {
        if (options.sequenceMissing) return Response.json({}, { status: 404 });
        return Response.json({ data: { next_value: options.sequenceNext ?? 7 } });
      }
      if (method === "PATCH") {
        options.onPatch?.(body, path);
        if (options.sequencePatch && !failedOnce) { failedOnce = true; return options.sequencePatch(); }
        createdRow = (body.agreement_drafts as { create: Record<string, unknown>[] }).create[0];
        existing = [{ agreement_id: "42", creation_payload: String(createdRow.creation_payload) }];
        return Response.json({ data: { namespace: "CS-AGR", next_value: body.next_value } });
      }
    }
    if (method === "GET" && path === "/items/consignment_consignee") {
      const consignee = options.activeConsignee ?? { status: "ACTIVE", vat_treatment: "NON_VAT" };
      return Response.json({ data: [consignee] });
    }
    if (method === "PATCH" && path.startsWith("/items/consignment_agreement/")) {
      options.onPatch?.(body, path);
      if (options.patch) return options.patch();
      return Response.json({ data: { agreement_id: path.split("/").pop(), version: Number(body.version) } });
    }
    if (method === "GET" && path === "/items/consignment_agreement") {
      const params = parsed.searchParams;
      const fields = params.get("fields") ?? "";
      if (fields.includes("creation_payload")) return Response.json({ data: existing });
      if (fields.includes("agreement_reference")) {
        const overrides = createdRow ? {
          ...detailRow(), ...createdRow, agreement_id: "42",
          consignee_id: { ...consigneeChoice, consignee_id: String(createdRow.consignee_id) },
          created_by_user_id: userRow(ACTOR), status: "DRAFT", version: 0,
          created_at: createdRow.created_at, updated_at: createdRow.updated_at,
        } : existing.length && options.row === undefined
          ? detailRow({ agreement_id: existing[0].agreement_id })
          : options.row === null ? [] : detailRow(options.detail);
        return Array.isArray(overrides) ? Response.json({ data: overrides }) : Response.json({ data: [overrides] });
      }
      if (fields === "agreement_id") return Response.json({ data: options.openAgreement ? [{ agreement_id: "9" }] : [] });
      return Response.json({ data: options.row === null ? [] : [options.row ?? baseRow] });
    }
    if (method === "GET" && path === "/items/consignment_document") {
      const filter = JSON.parse(parsed.searchParams.get("filter") ?? "{}");
      const count = filter.status?._in ? (options.blockers?.pending ?? 0) : (options.blockers?.outstanding ?? 0);
      return Response.json({ data: count > 0 ? [{ document_id: "1" }] : [], meta: { filter_count: count } });
    }
    if (method === "GET" && path === "/items/consignment_listing_fee_schedule") {
      const count = options.blockers?.unpaid ?? 0;
      return Response.json({ data: count > 0 ? [{ schedule_id: "1" }] : [], meta: { filter_count: count } });
    }
    throw new Error("Unexpected request " + method + " " + url);
  });
  return calls;
}

test("create agreement uses nested CS-AGR write, copied VAT and audit", async t => {
  const calls = mockAgreementDirectus(t, { sequenceNext: 7, detail: { version: 0 } });
  const result = await createAgreement(ACTOR, draftInput());
  assert.equal(result.summary.id, "42");
  assert.equal(result.summary.reference, "CS-AGR-000007");
  assert.equal(result.summary.status, "DRAFT");
  assert.equal(result.summary.createdByMe, true);
  assert.equal(result.vatTreatment, "NON_VAT");
  const patches = calls.filter(call => call.method === "PATCH");
  assert.equal(patches.length, 1);
  assert.ok(patches[0].path.includes("/items/consignment_number_sequence/CS-AGR"));
  const body = patches[0].body!;
  assert.equal(body.next_value, 8);
  const row = (body.agreement_drafts as { create: Record<string, unknown>[] }).create[0];
  assert.equal(row.agreement_reference, "CS-AGR-000007");
  assert.equal(row.status, "DRAFT");
  assert.equal(row.created_by_user_id, ACTOR);
  assert.equal(row.vat_treatment, "NON_VAT");
  assert.equal(row.consignee_id, 4);
  const event = (row.agreement_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "AGREEMENT_DRAFT_CREATED");
  assert.equal(event.actor_user_id, ACTOR);
  assert.equal(event.reference_type, "AGREEMENT");
  assert.equal(JSON.parse(String(event.details_json)).after.vat_treatment, "NON_VAT");
  assert.equal("vat_treatment" in JSON.parse(String(row.creation_payload)), false);
});

test("create agreement handles retries, inactive consignee, open agreement and missing numbering", async t => {
  const payload = JSON.stringify(agreementCreationInput(draftInput()).fields);
  let calls = mockAgreementDirectus(t, { existing: [{ agreement_id: "42", creation_payload: payload }] });
  const retried = await createAgreement(ACTOR, draftInput());
  assert.equal(retried.summary.id, "42");
  assert.equal(calls.some(call => call.method === "PATCH"), false);
  assert.equal(calls.some(call => call.path.includes("consignment_number_sequence")), false);

  calls = mockAgreementDirectus(t, { existing: [{ agreement_id: "42", creation_payload: payload.replace(":10,", ":12,") }] });
  await assert.rejects(createAgreement(ACTOR, draftInput()), error =>
    error instanceof AgreementFailure && error.status === 409 &&
    error.message === "This creation request was saved with different values. Reopen the saved agreement.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { activeConsignee: { status: "DRAFT", vat_treatment: "VAT" } });
  await assert.rejects(createAgreement(ACTOR, draftInput()), error =>
    error instanceof AgreementFailure && error.status === 400 &&
    error.fieldErrors?.consigneeId === "Choose an existing Active consignee.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { openAgreement: true });
  await assert.rejects(createAgreement(ACTOR, draftInput()), error =>
    error instanceof AgreementFailure && error.status === 400 &&
    error.fieldErrors?.consigneeId === "This consignee already has an open agreement.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { sequenceMissing: true });
  await assert.rejects(createAgreement(ACTOR, draftInput()), error =>
    error instanceof AgreementFailure && error.status === 409 &&
    error.message === "Agreement numbering is not initialized. Apply the Agreement drafts migration.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);
});

test("update agreement allows any grantee, preserves creator and audits changes", async t => {
  const calls = mockAgreementDirectus(t, { detail: { version: 2 } });
  const result = await updateAgreement(ACTOR, "7", draftInput({ version: 1, terms: { ...terms, commissionRate: 12 } }));
  assert.equal(result.version, 2);
  const patch = calls.find(call => call.method === "PATCH" && call.path.includes("/items/consignment_agreement/7"))!.body!;
  assert.equal(patch.commission_rate, 12);
  assert.equal(patch.vat_treatment, "NON_VAT");
  assert.equal(patch.version, 2);
  assert.equal("created_by_user_id" in patch, false);
  const event = (patch.agreement_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "AGREEMENT_DRAFT_UPDATED");
  assert.equal(event.actor_user_id, ACTOR);
  assert.equal(event.agreement_revision_key, "AGREEMENT:7:2");
  const details = JSON.parse(String(event.details_json));
  assert.equal(details.before.commission_rate, 40);
  assert.equal(details.after.commission_rate, 12);
  assert.equal(details.after.vat_treatment, "NON_VAT");
});

test("update agreement validates status, version, open conflict and schema before writing", async t => {
  let calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "ACTIVE" } });
  await assert.rejects(updateAgreement(ACTOR, "7", draftInput({ version: 1 })), error =>
    error instanceof AgreementFailure && error.status === 409 && error.message === "Only Draft agreements can be edited.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { row: baseRow });
  await assert.rejects(updateAgreement(ACTOR, "7", draftInput({ version: 0 })), error =>
    error instanceof AgreementFailure && error.status === 409 &&
    error.message === "This agreement changed since you opened it. Reload the saved draft before editing again.");
  await assert.rejects(updateAgreement(ACTOR, "7", null), error =>
    error instanceof AgreementFailure && error.status === 409);
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { openAgreement: true });
  await assert.rejects(updateAgreement(ACTOR, "7", draftInput({ version: 1 })), error =>
    error instanceof AgreementFailure && error.status === 400 &&
    error.fieldErrors?.consigneeId === "This consignee already has an open agreement.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, {
    patch: () => Response.json({ errors: [{ extensions: { code: "RECORD_NOT_UNIQUE", field: "open_consignee_id" } }] }, { status: 400 }),
  });
  await assert.rejects(updateAgreement(ACTOR, "7", draftInput({ version: 1 })), error =>
    error instanceof AgreementFailure && error.status === 409 && error.message === "This consignee already has an open agreement.");
  assert.equal(calls.filter(call => call.method === "PATCH").length, 1);

  calls = mockAgreementDirectus(t, { schemaMissing: true });
  await assert.rejects(updateAgreement(ACTOR, "7", draftInput({ version: 1 })), error =>
    error instanceof AgreementFailure && error.status === 503 && /schema is unavailable/.test(error.message));
  assert.equal(calls.some(call => call.method === "PATCH"), false);
});

test("submit, approve and reject write status metadata and audit with same-account review", async t => {
  let calls = mockAgreementDirectus(t, { row: baseRow, detail: { status: "PENDING", version: 2 } });
  const submitted = await submitAgreement(ACTOR, "7", { version: 1 });
  assert.equal(submitted.summary.status, "PENDING");
  let patch = calls.find(call => call.method === "PATCH")!.body!;
  assert.equal(patch.status, "PENDING");
  assert.equal(patch.submitted_by_user_id, ACTOR);
  assert.equal(patch.reviewed_by_user_id, null);
  assert.equal(patch.rejection_reason, null);
  assert.equal(patch.version, 2);
  let event = (patch.agreement_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "AGREEMENT_SUBMITTED");
  assert.equal(event.agreement_revision_key, "AGREEMENT:7:2");
  assert.deepEqual(JSON.parse(String(event.details_json)), { from: "DRAFT", to: "PENDING" });

  calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "PENDING", version: 2 }, detail: { status: "ACTIVE", version: 3 } });
  const approved = await approveAgreement(ACTOR, "7", { version: 2 });
  assert.equal(approved.summary.status, "ACTIVE");
  patch = calls.find(call => call.method === "PATCH")!.body!;
  assert.equal(patch.status, "ACTIVE");
  assert.equal(patch.reviewed_by_user_id, ACTOR);
  assert.equal(patch.rejection_reason, null);
  event = (patch.agreement_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "AGREEMENT_APPROVED");
  assert.deepEqual(JSON.parse(String(event.details_json)), { from: "PENDING", to: "ACTIVE" });

  calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "PENDING", version: 2 } });
  for (const reason of [undefined, "   ", "x".repeat(1001)]) {
    await assert.rejects(rejectAgreement(ACTOR, "7", { version: 2, reason }), error =>
      error instanceof AgreementFailure && error.status === 400 &&
      error.fieldErrors?.reason === "Enter a rejection reason of 1 to 1,000 characters.");
  }
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "PENDING", version: 2 }, detail: { status: "REJECTED", version: 3 } });
  const rejected = await rejectAgreement(ACTOR, "7", { version: 2, reason: "  Missing terms  " });
  assert.equal(rejected.summary.status, "REJECTED");
  patch = calls.find(call => call.method === "PATCH")!.body!;
  assert.equal(patch.status, "REJECTED");
  assert.equal(patch.rejection_reason, "Missing terms");
  assert.equal(patch.reviewed_by_user_id, ACTOR);
  event = (patch.agreement_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "AGREEMENT_REJECTED");
  assert.deepEqual(JSON.parse(String(event.details_json)), { from: "PENDING", to: "REJECTED", reason: "Missing terms" });
});

test("workflow rejects ineligible status, stale version, invalid stored fields and revision conflict", async t => {
  let calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "ACTIVE" } });
  await assert.rejects(submitAgreement(ACTOR, "7", { version: 1 }), error =>
    error instanceof AgreementFailure && error.status === 409 && error.message === "This action is unavailable while the agreement is ACTIVE.");
  await assert.rejects(approveAgreement(ACTOR, "7", { version: 1 }), error =>
    error instanceof AgreementFailure && error.status === 409 && error.message === "This action is unavailable while the agreement is ACTIVE.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { row: baseRow });
  await assert.rejects(submitAgreement(ACTOR, "7", { version: 0 }), error =>
    error instanceof AgreementFailure && error.status === 409 &&
    error.message === "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { row: { ...baseRow, commission_rate: null } });
  await assert.rejects(submitAgreement(ACTOR, "7", { version: 1 }), error =>
    error instanceof AgreementFailure && error.status === 400 && !!error.fieldErrors?.["terms.commissionRate"]);
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, {
    row: { ...baseRow, status: "PENDING", version: 2 },
    patch: () => Response.json({ errors: [{ extensions: { code: "RECORD_NOT_UNIQUE", field: "agreement_revision_key" } }] }, { status: 400 }),
  });
  await assert.rejects(approveAgreement(ACTOR, "7", { version: 2 }), error =>
    error instanceof AgreementFailure && error.status === 409 &&
    error.message === "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  assert.equal(calls.filter(call => call.method === "PATCH").length, 1);
});

test("close agreement validates blockers, reason and writes closure audit", async t => {
  let calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "DRAFT" } });
  await assert.rejects(closeAgreement(ACTOR, "7", { version: 1, reason: "Done" }), error =>
    error instanceof AgreementFailure && error.status === 409 && error.message === "Only Active agreements can be closed.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "ACTIVE", version: 2 } });
  await assert.rejects(closeAgreement(ACTOR, "7", { version: 2, reason: "  " }), error =>
    error instanceof AgreementFailure && error.status === 400 &&
    error.fieldErrors?.reason === "Enter a closure reason of 1 to 1,000 characters.");
  await assert.rejects(closeAgreement(ACTOR, "7", { version: 1, reason: "Done" }), error =>
    error instanceof AgreementFailure && error.status === 409 &&
    error.message === "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "ACTIVE", version: 2 }, blockers: { pending: 1, outstanding: 1, unpaid: 1 } });
  await assert.rejects(closeAgreement(ACTOR, "7", { version: 2, reason: "Done" }), error =>
    error instanceof AgreementFailure && error.status === 409 &&
    error.message.includes("Closure blocked: Pending agreement documents must be resolved first.") &&
    error.message.includes("Posted shipment, sale, return, or fee records exist.") &&
    error.message.includes("Unamortized listing-fee balances must be cleared first."));
  assert.equal(calls.some(call => call.method === "PATCH"), false);

  calls = mockAgreementDirectus(t, { row: { ...baseRow, status: "ACTIVE", version: 2 }, detail: { status: "CLOSED", version: 3 } });
  const closed = await closeAgreement(ACTOR, "7", { version: 2, reason: "  End of term  " });
  assert.equal(closed.summary.status, "CLOSED");
  const patch = calls.find(call => call.method === "PATCH")!.body!;
  assert.equal(patch.status, "CLOSED");
  assert.equal(patch.closed_by_user_id, ACTOR);
  assert.equal(patch.closure_reason, "End of term");
  assert.equal(patch.version, 3);
  const event = (patch.agreement_events as { create: Record<string, unknown>[] }).create[0];
  assert.equal(event.action, "AGREEMENT_CLOSED");
  assert.equal(event.agreement_revision_key, "AGREEMENT:7:3");
  assert.deepEqual(JSON.parse(String(event.details_json)), { from: "ACTIVE", to: "CLOSED", reason: "End of term", blockers: [] });
});

test("closure readiness returns status/blockers and unavailable check blocker", async t => {
  let calls = mockAgreementDirectus(t, { row: { status: "DRAFT" } });
  const notActive = await agreementClosureReadiness("7");
  assert.deepEqual(notActive, { canClose: false, blockers: [{ code: "AGREEMENT_NOT_ACTIVE", message: "Only Active agreements can be closed." }] });
  assert.equal(calls.some(call => call.path.includes("consignment_document")), false);

  calls = mockAgreementDirectus(t, { row: { status: "ACTIVE" }, blockers: { pending: 1, outstanding: 0, unpaid: 0 } });
  const pending = await agreementClosureReadiness("7");
  assert.equal(pending.canClose, false);
  assert.deepEqual(pending.blockers.map(blocker => blocker.code), ["PENDING_DOCUMENTS"]);

  calls = mockAgreementDirectus(t, { row: { status: "ACTIVE" }, blockers: {} });
  const clear = await agreementClosureReadiness("7");
  assert.deepEqual(clear, { canClose: true, blockers: [] });

  t.mock.method(globalThis, "fetch", async () => Response.json({ errors: [] }, { status: 500 }));
  await assert.rejects(agreementClosureReadiness("7"), /Agreement data unavailable/);

  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("/items/consignment_agreement")) return Response.json({ data: [{ status: "ACTIVE" }] });
    return Response.json({ errors: [] }, { status: 500 });
  });
  const unavailable = await agreementClosureReadiness("7");
  assert.deepEqual(unavailable, {
    canClose: false,
    blockers: [{ code: "CLOSURE_CHECKS_UNAVAILABLE", message: "Closure dependency checks are unavailable. Retry after the database is available." }],
  });
});
