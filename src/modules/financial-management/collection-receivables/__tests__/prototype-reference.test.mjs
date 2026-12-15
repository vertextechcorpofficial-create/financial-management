import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// This is a reference-only comparison. The production module never imports or executes HTML.
const html = readFileSync(
  new URL(
    "../../../../../vertex-erp-ar-collections-aca50761c319.html",
    import.meta.url,
  ),
  "utf8",
);
const script = html.slice(
  html.indexOf("<script>") + 8,
  html.indexOf("/* ===================== UI LAYER"),
);
const context = { module: { exports: {} } };
runInNewContext(script, context, { timeout: 10000 });
const results = runInNewContext("runQA()", context, { timeout: 10000 });
test("prototype reference returns all 52 regression scenarios", () =>
  assert.equal(results.length, 52));
for (const result of results) {
  test(`prototype reference: ${result.name}`, () =>
    assert.equal(result.ok, true, result.detail));
}
