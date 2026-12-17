import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "./reads";

test("invalid register filters return 400 before any database call", async () => {
  for (const input of ["page=0", "pageSize=20", "status=active", "search=" + "a".repeat(201)]) {
    await assert.rejects(register(new URLSearchParams(input), 1), { status: 400 });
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
