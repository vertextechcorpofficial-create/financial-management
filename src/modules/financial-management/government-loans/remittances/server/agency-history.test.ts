import assert from "node:assert/strict";
import { test } from "node:test";
import { listAgencyHistory } from "./agencies";

test("agency history reads program policy snapshots alongside legacy names and status changes", async t => {
  const env = process.env;
  process.env = { ...env, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = env; });
  const policy = {
    program: "Training Loan", deadlineDay: 15, deadlineRule: "FIXED_DAY",
    penaltyBasis: "DAILY", penaltyRatePercent: "0.10", reminderDays: 5,
    payoutOptions: ["Bank"], referenceExample: null, paymentReferenceLabel: "Reference",
  };
  const entry = {
    agency_code: "TEST", actor_user_id: 1, actor_name: "Tester", actor_role: null,
    occurred_at: "2026-12-18T10:00:00",
  };
  const data = [
    { ...entry, id: 4, agency_revision: 4, action: "UPDATED",
      before_values: { programPolicies: [policy] },
      after_values: { programPolicies: [{ ...policy, deadlineDay: 20 }] } },
    { ...entry, id: 3, agency_revision: 3, action: "ACTIVATED",
      before_values: { isActive: false }, after_values: { isActive: true } },
    { ...entry, id: 2, agency_revision: 2, action: "DEACTIVATED",
      before_values: { isActive: true }, after_values: { isActive: false } },
    { ...entry, id: 1, agency_revision: 1, action: "CREATED",
      before_values: null, after_values: { programPolicies: ["Training Loan"] } },
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({ data }));
  const { entries } = await listAgencyHistory("25", new URLSearchParams("page=1"));
  assert.deepEqual(entries.map(e => [e.before, e.after]), data.map(e => [e.before_values, e.after_values]));
});
