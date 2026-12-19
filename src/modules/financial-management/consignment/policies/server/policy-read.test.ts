import assert from "node:assert/strict";
import { test } from "node:test";
import { pagination, PolicyFailure } from "./directus";
import { historyDetails } from "./policy-history";
import { policyReadiness } from "./policy-readiness";
import { readPolicy } from "./policy-read";

test("history compares recorded snapshots, including missing legacy fields and explicit clears", () => {
  const history = historyDetails(JSON.stringify({
    before: { version: 7, warehouseBranchId: 42, vatRate: "12.00" },
    after: { version: 8, warehouse: null, vatRate: 12, ewtRate: 0, defaultListingFeeTreatment: "CONTRA_REVENUE" },
  }));
  assert.equal(history.version, 8);
  assert.deepEqual(history.changes.map(c => [c.field, c.before, c.after]), [
    ["warehouse", "Unavailable choice #42", "Not set"],
    ["ewtRate", "Not recorded", "0%"],
    ["defaultListingFeeTreatment", "Not recorded", "Contra-revenue"],
  ]);
  assert.deepEqual(historyDetails("broken"), { version: null, changes: [] });
});

test("invalid history pagination fails before querying Directus", () => {
  for (const query of ["page=-1", "pageSize=101", "pageSize=0", "page=1.1"]) {
    assert.throws(() => pagination(new URLSearchParams(query), "invalid"), PolicyFailure);
  }
  assert.deepEqual(pagination(new URLSearchParams(), "invalid"), { page: 1, pageSize: 25 });
});

test("readiness preserves missing, duplicate, ineligible and provisional valuation blockers", () => {
  const choice = { id: 1, code: "A", name: "A", classification: "", eligible: true, status: "approved", reason: null };
  const policy = {
    warehouse: choice, warehouseAccount: choice, consignmentAccount: { ...choice, id: 2 }, version: 1,
    warehouseBranchId: 1, warehouseAccountId: 1, consignmentAccountId: 2, updatedAt: null, updatedBy: null,
    valuationStatus: "PRODUCT_MASTER_PROVISIONAL", vatRate: 0, ewtRate: 0, defaultListingFeeTreatment: "CONTRA_REVENUE" as const,
  };
  const valid = policyReadiness(policy);
  assert.equal(valid.ready, false);
  assert.deepEqual(valid.blockers.map(b => b.code), ["VALUATION_UNVERIFIED"]);
  const incomplete = policyReadiness({ ...policy, warehouse: null, warehouseAccount: null,
    consignmentAccount: { ...choice, eligible: false, reason: "Inactive" }, consignmentAccountId: 1,
    vatRate: null, ewtRate: null, defaultListingFeeTreatment: null });
  assert.deepEqual(incomplete.blockers.map(b => b.code), [
    "WAREHOUSE_INVALID", "ACCOUNT_MISSING", "ACCOUNT_NOT_READY", "DUPLICATE_ACCOUNT",
    "VAT_RATE_MISSING", "EWT_RATE_MISSING", "LISTING_FEE_TREATMENT_MISSING", "VALUATION_UNVERIFIED",
  ]);
});

test("Directus outage does not fall back to a Spring policy read", async t => {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://directus.invalid";
  process.env.DIRECTUS_STATIC_TOKEN = "fixture";
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url);
    return new Response(null, { status: 503 });
  });
  await assert.rejects(readPolicy(), /Policy data unavailable/);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(url => url.startsWith("http://directus.invalid/items/consignment_")));
});
