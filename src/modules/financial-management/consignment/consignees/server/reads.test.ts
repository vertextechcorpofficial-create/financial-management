import assert from "node:assert/strict";
import { test } from "node:test";
import { ConsigneeFailure } from "./directus";
import { detail, register } from "./reads";

function detailRow(overrides: Record<string, unknown> = {}) {
  return {
    consignee_id: "7", consignee_code: "CS-CON-000007", display_name: "Example Corp",
    vat_treatment: "VAT", contact_person: "Ada", email: "ada@example.com", phone: "09171234567",
    status: "PENDING", created_by_user_id: { user_id: 1, user_fname: "Ada", user_mname: null, user_lname: "Staff" },
    submitted_at: "2026-12-17T09:00:00", updated_at: "2026-12-17T09:00:00", rejection_reason: null,
    legal_name: "Example Corp", trade_name: null, tin: "123456789", address_line: "123 Main",
    city: "Manila", province: "Metro Manila", postal_code: "1000",
    reviewed_by_user_id: null, submitted_by_user_id: null, created_at: "2026-12-17T09:00:00", reviewed_at: null,
    replaces_consignee_id: null, version: 2, default_commission_rate: 10, default_ewt_rate: 2,
    default_exposure_limit: 1000, default_listing_fee_settlement: "OFFSET", default_payment_terms_days: 30,
    default_price_tolerance: 5, default_sales_report_frequency: "MONTHLY", default_settlement_frequency: "MONTHLY",
    default_shrinkage_responsibility: "CONSIGNEE", ...overrides,
  };
}

test("invalid register filters return 400 before any database call", async () => {
  for (const input of ["page=0", "pageSize=20", "status=active", "search=" + "a".repeat(201)]) {
    await assert.rejects(register(new URLSearchParams(input), 1), { status: 400 });
  }
  for (const input of ["status=DRAFT", "status=", "status=unknown", "page=0"]) {
    await assert.rejects(register(new URLSearchParams(input), 1, "approvals"), { status: 400 });
  }
  for (const input of ["status=UNKNOWN", "status=", "page=0"]) {
    await assert.rejects(register(new URLSearchParams(input), 1, "submissions"), { status: 400 });
  }
});

test("tab counts cover all matching statuses while the register filters and paginates", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  const calls = t.mock.method(globalThis, "fetch", async (url: string) => {
    const params = new URL(url).searchParams;
    const filter = JSON.parse(params.get("filter")!);
    assert.equal(filter._or[0].consignee_code._icontains, "A\\_B\\%");
    if (params.has("groupBy[]")) {
      assert.equal(filter.status, undefined);
      return Response.json({ data: [{ status: "ACTIVE", count: { consignee_id: 3 } }] });
    }
    assert.equal(filter.status._eq, "DRAFT");
    assert.equal(params.get("sort"), "-updated_at,-consignee_id");
    assert.equal(params.get("page"), "2");
    assert.equal(params.get("limit"), "10");
    return Response.json({ data: [], meta: { filter_count: 0 } });
  });
  const result = await register(new URLSearchParams("search=A_B%25&status=DRAFT&page=2&pageSize=10"), 1);
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(result.statusCounts, { ACTIVE: 3 });
  assert.equal(result.total, 0);
});

test("approvals register defaults to pending, excludes drafts and keeps tab counts", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  const calls = t.mock.method(globalThis, "fetch", async (url: string) => {
    const params = new URL(url).searchParams;
    const filter = JSON.parse(params.get("filter")!);
    if (params.has("groupBy[]")) {
      assert.deepEqual(filter.status, { _in: ["PENDING", "ACTIVE", "REJECTED"] });
      return Response.json({ data: [{ status: "PENDING", count: { consignee_id: 2 } }, { status: "ACTIVE", count: { consignee_id: 1 } }] });
    }
    assert.deepEqual(filter.status, { _eq: "PENDING" });
    assert.equal(params.get("sort"), "-updated_at,-consignee_id");
    return Response.json({ data: [], meta: { filter_count: 0 } });
  });
  const result = await register(new URLSearchParams(""), 1, "approvals");
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(result.statusCounts, { PENDING: 2, ACTIVE: 1 });
  assert.equal(result.page, 1);
  assert.equal(result.pageSize, 25);
});

test("approvals register keeps ALL limited to review statuses while filtering searches", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const params = new URL(url).searchParams;
    const filter = JSON.parse(params.get("filter")!);
    assert.equal(filter._or[0].consignee_code._icontains, "A\\_B\\%");
    assert.deepEqual(filter.status, { _in: ["PENDING", "ACTIVE", "REJECTED"] });
    if (params.has("groupBy[]")) return Response.json({ data: [] });
    return Response.json({ data: [], meta: { filter_count: 0 } });
  });
  const result = await register(new URLSearchParams("status=ALL&search=A_B%25&page=2&pageSize=10"), 1, "approvals");
  assert.equal(result.total, 0);
});

test("approvals detail allows same-account review only while pending and hides drafts", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  let responseData: unknown[] = [detailRow()];
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: responseData }));

  const pending = await detail("7", 1, "approvals");
  assert.equal(pending.summary.createdByMe, true);
  assert.equal(pending.canReview, true);
  assert.equal(pending.editable, false);
  assert.equal(pending.canSubmit, false);
  assert.equal(pending.canWithdraw, false);
  assert.equal(pending.canReplace, false);
  assert.equal(pending.reviewRestriction, null);

  const ownPending = await detail("7", 1, "consignees");
  assert.equal(ownPending.canWithdraw, true);
  assert.equal(ownPending.canReview, false);
  assert.equal(ownPending.reviewRestriction, null);

  const otherPending = await detail("7", 99, "consignees");
  assert.equal(otherPending.summary.createdByMe, false);
  assert.equal(otherPending.canWithdraw, true);
  assert.equal(otherPending.canReview, false);
  assert.equal(otherPending.reviewRestriction, null);

  responseData = [detailRow({ status: "ACTIVE", reviewed_by_user_id: { user_id: 1, user_fname: "Ada", user_mname: null, user_lname: "Staff" }, reviewed_at: "2026-12-17T10:00:00" })];
  const active = await detail("7", 1, "approvals");
  assert.equal(active.canReview, false);
  assert.equal(active.reviewedBy, "Ada Staff");
  assert.equal(active.canReplace, false);

  responseData = [detailRow({ status: "DRAFT" })];
  await assert.rejects(detail("7", 1, "approvals"), error => error instanceof ConsigneeFailure &&
    error.status === 404 && error.message === "Consignee review not found.");
  responseData = [];
  await assert.rejects(detail("7", 1, "approvals"), error => error instanceof ConsigneeFailure &&
    error.status === 404 && error.message === "Consignee not found.");
});

test("submissions register defaults to pending and scopes list and counts to the actor", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const params = new URL(url).searchParams;
    const filter = JSON.parse(params.get("filter")!);
    assert.equal(filter.created_by_user_id._eq, 5);
    if (params.has("groupBy[]")) {
      assert.equal(filter.status, undefined);
      return Response.json({ data: [{ status: "DRAFT", count: { consignee_id: 2 } }, { status: "ACTIVE", count: { consignee_id: 1 } }] });
    }
    assert.deepEqual(filter.status, { _eq: "PENDING" });
    assert.equal(params.get("sort"), "-updated_at,-consignee_id");
    assert.equal(params.get("page"), "1");
    assert.equal(params.get("limit"), "25");
    return Response.json({ data: [], meta: { filter_count: 0 } });
  });
  const result = await register(new URLSearchParams(""), 5, "submissions");
  assert.deepEqual(result.statusCounts, { DRAFT: 2, ACTIVE: 1 });
  assert.equal(result.total, 0);
});

test("submissions detail exposes status-based capabilities without creator restriction", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  const otherCreator = { user_id: 99, user_fname: "Other", user_mname: null, user_lname: "User" };
  let responseData: unknown[] = [detailRow({ status: "DRAFT", created_by_user_id: otherCreator })];
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: responseData }));

  const draftDetail = await detail("7", 1, "submissions");
  assert.equal(draftDetail.summary.createdByMe, false);
  assert.equal(draftDetail.editable, true);
  assert.equal(draftDetail.canSubmit, true);
  assert.equal(draftDetail.canWithdraw, false);
  assert.equal(draftDetail.canReplace, false);
  assert.equal(draftDetail.canReview, false);
  assert.equal(draftDetail.reviewRestriction, null);

  responseData = [detailRow({ status: "PENDING", created_by_user_id: otherCreator })];
  const pendingDetail = await detail("7", 1, "submissions");
  assert.equal(pendingDetail.editable, false);
  assert.equal(pendingDetail.canWithdraw, true);
  assert.equal(pendingDetail.canReplace, false);

  responseData = [detailRow({ status: "REJECTED", created_by_user_id: otherCreator, replaces_consignee_id: "3" })];
  const rejectedDetail = await detail("7", 1, "submissions");
  assert.equal(rejectedDetail.editable, false);
  assert.equal(rejectedDetail.canWithdraw, false);
  assert.equal(rejectedDetail.canReplace, true);
  assert.equal(rejectedDetail.replacesConsigneeId, "3");

  responseData = [];
  await assert.rejects(detail("7", 1, "submissions"), error => error instanceof ConsigneeFailure &&
    error.status === 404 && error.message === "Consignee not found.");
});
