import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const qaOrigin = "http://100.110.197.61:8056";

function cooperativeQaClient() {
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  assert(token, "Set DIRECTUS_STATIC_TOKEN for the dummy Directus.");
  const base = new URL(process.env.NEXT_PUBLIC_API_BASE_URL);
  assert.equal(base.href, `${qaOrigin}/`, "Expected the configured dummy Directus.");
  return async (method, path, body) => {
    const url = new URL(path, base);
    assert.equal(url.origin, qaOrigin);
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Directus ${method} ${url.pathname} returned HTTP ${response.status}.`);
    return response.status === 204 ? null : (await response.json()).data;
  };
}

// Loan document requirements are all mandatory. Older product rules still carry
// the retired WARN value; normalize them so the live policy matches the gate.
// Existing loan snapshots are coerced by the server at read time.

const collection = "cooperative_product_document_requirements";
const pending = JSON.stringify({ enforcement: { _eq: "WARN" } });

async function warnRules(request) {
  const query = new URLSearchParams({ fields: "id,loan_product_id,document_type_id,enforcement", limit: "-1", filter: pending });
  return request("GET", `/items/${collection}?${query}`);
}

export async function normalizeLoanDocumentEnforcement(request, apply = false) {
  const rules = await warnRules(request);
  if (!apply) return { pending: rules.length, ruleIds: rules.map(rule => rule.id) };
  for (const rule of rules) {
    await request("PATCH", `/items/${collection}/${rule.id}`, { enforcement: "BLOCK" });
  }
  const remaining = await warnRules(request);
  assert.equal(remaining.length, 0, "Some loan product document rules still use WARN enforcement.");
  return { updated: rules.length, ruleIds: rules.map(rule => rule.id), remaining: 0 };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    assert(args.length === 0 || args.length === 1 && args[0] === "--apply", "Preview with no arguments or use --apply.");
    const request = cooperativeQaClient();
    const apply = args.includes("--apply");
    console.log(await normalizeLoanDocumentEnforcement(request, apply));
    if (apply) console.log("Normalized loan document enforcement to BLOCK.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Loan document enforcement normalization failed.");
    process.exitCode = 1;
  }
}
