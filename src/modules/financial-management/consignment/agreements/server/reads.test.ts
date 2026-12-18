import assert from "node:assert/strict";
import { test } from "node:test";
import { AgreementFailure } from "./directus";
import { agreementDetail, listAgreementConsignees, listAgreements } from "./reads";

const user = { user_id: 99, user_fname: "Other", user_mname: null, user_lname: "User" };

function listRow(overrides: Record<string, unknown> = {}) {
  return {
    agreement_id: 7, agreement_reference: "CS-AGR-000007", consignee_id: { consignee_id: 4, consignee_code: "CS-CON-000003", display_name: "Test Trade" },
    start_date: "2026-12-18", end_date: "2027-12-17", commission_rate: "40.000000", status: "DRAFT",
    created_by_user_id: user, updated_at: "2026-12-18T09:00:00", ...overrides,
  };
}

function detailRow(overrides: Record<string, unknown> = {}) {
  return {
    ...listRow(),
    payment_terms_days: 30, settlement_frequency: "MONTHLY", sales_report_frequency: "MONTHLY", exposure_limit: "1000.000000",
    shrinkage_responsibility: "CONSIGNEE", ewt_rate: "2.000000", price_tolerance: "5.000000",
    listing_fee_settlement: "OFFSET", vat_treatment: "NON_VAT", created_at: "2026-12-18T09:00:00",
    submitted_at: null, reviewed_at: null, closed_at: null, version: 1, closure_reason: null, rejection_reason: null,
    submitted_by_user_id: null, reviewed_by_user_id: null, closed_by_user_id: null,
    consignee_id: {
      consignee_id: 4, consignee_code: "CS-CON-000003", display_name: "Test Trade", status: "ACTIVE", vat_treatment: "NON_VAT",
      default_commission_rate: "10.000000", default_payment_terms_days: 30, default_settlement_frequency: "MONTHLY",
      default_sales_report_frequency: "MONTHLY", default_exposure_limit: "1000.000000", default_shrinkage_responsibility: "CONSIGNEE",
      default_ewt_rate: "2.000000", default_price_tolerance: "5.000000", default_listing_fee_settlement: "OFFSET",
    },
    ...overrides,
  };
}

test("agreement list rejects invalid filters before any database call", async () => {
  for (const input of ["status=UNKNOWN", "page=0", "pageSize=20", "search=" + "a".repeat(201)]) {
    await assert.rejects(listAgreements(new URLSearchParams(input), 1), { status: 400 });
  }
  for (const input of ["page=0", "pageSize=20", "search=" + "a".repeat(201)]) {
    await assert.rejects(listAgreementConsignees(new URLSearchParams(input)), { status: 400 });
  }
});

test("agreement list filters by search and status with zero-filled status counts", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  const calls = t.mock.method(globalThis, "fetch", async (url: string) => {
    const params = new URL(url).searchParams;
    const filter = JSON.parse(params.get("filter")!);
    if (params.has("groupBy[]")) {
      assert.equal(filter.status, undefined);
      assert.equal(filter._or[0].agreement_reference._icontains, "A\\_B\\%");
      return Response.json({ data: [{ status: "ACTIVE", count: { agreement_id: 2 } }, { status: "CLOSED", count: { agreement_id: 1 } }] });
    }
    assert.equal(filter.status._eq, "DRAFT");
    assert.equal(filter._or[1].consignee_id.display_name._icontains, "A\\_B\\%");
    assert.equal(filter._or[2].consignee_id.consignee_code._icontains, "A\\_B\\%");
    assert.equal(params.get("sort"), "-updated_at,-agreement_id");
    assert.equal(params.get("page"), "2");
    assert.equal(params.get("limit"), "10");
    assert.match(params.get("fields")!, /consignee_id\.display_name/);
    return Response.json({ data: [listRow()], meta: { filter_count: 1 } });
  });
  const result = await listAgreements(new URLSearchParams("search=A_B%25&status=DRAFT&page=2&pageSize=10"), 1);
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(result.statusCounts, { DRAFT: 0, PENDING: 0, ACTIVE: 2, CLOSED: 1, REJECTED: 0 });
  assert.equal(result.total, 1);
  assert.equal(result.items[0].consigneeName, "Test Trade");
  assert.equal(result.items[0].createdByMe, false);
  assert.equal(result.items[0].editable, true);
});

test("agreement consignee choices return Active consignees with defaults", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const params = new URL(url).searchParams;
    const filter = JSON.parse(params.get("filter")!);
    assert.equal(filter.status._eq, "ACTIVE");
    assert.equal(filter._or[0].consignee_code._icontains, "CW");
    assert.equal(params.get("sort"), "display_name,consignee_id");
    const row = detailRow().consignee_id;
    return Response.json({ data: [row], meta: { filter_count: 1 } });
  });
  const result = await listAgreementConsignees(new URLSearchParams("search=CW&page=1&pageSize=25"));
  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, "4");
  assert.equal(result.items[0].name, "Test Trade");
  assert.equal(result.items[0].status, "ACTIVE");
  assert.equal(result.items[0].defaults.commissionRate, 10);
  assert.equal(result.items[0].defaults.listingFeeSettlement, "OFFSET");
});

test("agreement detail derives status capabilities, warnings and access rules", async t => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = original; });
  let data: unknown[] = [detailRow()];
  t.mock.method(globalThis, "fetch", async () => Response.json({ data }));

  const draft = await agreementDetail("7", 1);
  assert.equal(draft.summary.createdByMe, false);
  assert.equal(draft.editable, true);
  assert.equal(draft.canSubmit, true);
  assert.equal(draft.canReview, false);
  assert.equal(draft.canClose, false);
  assert.equal(draft.reviewRestriction, null);
  assert.equal(draft.consignee.name, "Test Trade");
  assert.equal(draft.consignee.defaults.commissionRate, 10);
  assert.equal(draft.terms.commissionRate, 40);
  assert.equal(draft.vatTreatment, "NON_VAT");
  assert.deepEqual(draft.warnings, ["Commission exceeds 35%. Confirm this commercial term before approval."]);

  data = [detailRow({ status: "PENDING", commission_rate: "20.000000" })];
  const pending = await agreementDetail("7", 1);
  assert.equal(pending.editable, false);
  assert.equal(pending.canSubmit, false);
  assert.equal(pending.canReview, true);
  assert.equal(pending.canClose, false);
  assert.deepEqual(pending.warnings, []);

  data = [detailRow({ status: "ACTIVE", commission_rate: "20.000000" })];
  const active = await agreementDetail("7", 1);
  assert.equal(active.canReview, false);
  assert.equal(active.canClose, true);

  data = [detailRow({ status: "CLOSED", commission_rate: "20.000000", closure_reason: "Done", closed_by_user_id: user, closed_at: "2026-12-18T10:00:00" })];
  const closed = await agreementDetail("7", 1);
  assert.equal(closed.canClose, false);
  assert.equal(closed.closureReason, "Done");
  assert.equal(closed.closedBy, "Other User");

  data = [];
  await assert.rejects(agreementDetail("7", 1), error => error instanceof AgreementFailure &&
    error.status === 404 && error.message === "Agreement not found.");
});
