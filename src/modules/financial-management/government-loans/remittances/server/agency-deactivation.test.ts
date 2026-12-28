import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDeactivation } from "./agencies";

const bank = { id: 98, shortCode: "TEST", agencyType: "BANK" } as const;

test("unmapped lenders require explicit confirmation and government agencies require a mapping", async () => {
  await assert.rejects(checkDeactivation(bank), { status: 409 });
  await assert.rejects(checkDeactivation({ ...bank, agencyType: "GOVERNMENT" }, true), { status: 409 });
});

test("confirmation cannot override loan activity or missing Payroll data", async t => {
  const env = process.env;
  process.env = { ...env, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
  t.after(() => { process.env = env; });
  let blocked = "";
  let lookup = "";
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url);
    const filter = JSON.parse(searchParams.get("filter")!);
    if (pathname.endsWith("/benefit_loans")) {
      lookup = filter.benefit_code._eq;
      if (blocked === "offline") throw Error("Offline");
      return Response.json({ data: blocked === "payroll" ? [{ loan_id: 1, status: "ACTIVE" }] : [] });
    }
    assert.equal((filter.request_id ?? filter).agency_id._eq, bank.id);
    return Response.json({ data: pathname === "/items/" + blocked ? [{ id: 1 }] : [] });
  });
  await checkDeactivation(bank, true);
  assert.equal(lookup, "TEST");
  for (blocked of ["government_loan_requests", "government_loan_payroll_handoffs",
    "government_loan_payroll_results", "government_loan_remittances", "payroll"]) {
    await assert.rejects(checkDeactivation(bank, true), { status: 409 });
  }
  for (const shortCode of ["SSS", "HDMF", "PAGIBIG"]) {
    await assert.rejects(checkDeactivation({ ...bank, shortCode }, true), { status: 409 });
    assert.equal(lookup, shortCode === "SSS" ? "SSS" : "PAGIBIG");
  }
  blocked = "offline";
  await assert.rejects(checkDeactivation(bank, true), { status: 503 });
});
