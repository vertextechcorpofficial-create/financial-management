import assert from "node:assert/strict";
import { test } from "node:test";
import { readLatestReceipts } from "./payroll-month-store";

test("future deductions skip receipt lookup without hiding current or historical Payroll errors", async t => {
  const env = process.env;
  process.env = { ...env, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = env; });
  const lookup = t.mock.method(globalThis, "fetch", async () => Response.json({ errors: [] }, { status: 503 }));

  assert.deepEqual(await readLatestReceipts("2027-01", "2026-12"), new Map());
  assert.equal(lookup.mock.callCount(), 0);
  await assert.rejects(readLatestReceipts("2026-12", "2026-12"));
  await assert.rejects(readLatestReceipts("2025-01", "2026-12"));
  assert.equal(lookup.mock.callCount(), 2);
});
