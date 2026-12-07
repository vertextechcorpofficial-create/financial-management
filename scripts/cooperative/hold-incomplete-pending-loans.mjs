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

// One-time repair for loans that entered the approval queue before document
// requirements became mandatory. Missing documents now hold a loan in DRAFT.

const loansCollection = "cooperative_loans";
const documentsCollection = "cooperative_documents";
const pending = JSON.stringify({ status: { _eq: "PENDING" } });

async function pendingLoans(request) {
  const query = new URLSearchParams({
    fields: "id,loan_no,status,revision,terms_snapshot", limit: "-1", filter: pending, sort: "id",
  });
  return request("GET", `/items/${loansCollection}?${query}`);
}

async function loanDocuments(request) {
  const query = new URLSearchParams({
    fields: "owner_id,document_type_id,removed_at", limit: "-1",
    filter: JSON.stringify({ owner_type: { _eq: "LOAN" }, removed_at: { _null: true } }),
  });
  return request("GET", `/items/${documentsCollection}?${query}`);
}

function requiredDocuments(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return [];
  const documents = Array.isArray(snapshot.documents) ? snapshot.documents : [];
  return documents.flatMap(document => {
    if (!document || typeof document !== "object") return [];
    const id = Number(document.documentTypeId);
    if (!Number.isInteger(id) || id < 1) return [];
    return [{ id, name: typeof document.name === "string" && document.name.trim() ? document.name.trim() : `Document ${id}` }];
  });
}

function missingFor(loan, filesByLoan) {
  const onFile = filesByLoan.get(loan.id) ?? new Set();
  return requiredDocuments(loan.terms_snapshot).filter(document => !onFile.has(document.id));
}

function groupFiles(rows) {
  const byLoan = new Map();
  for (const row of rows) {
    const set = byLoan.get(row.owner_id) ?? new Set();
    set.add(Number(row.document_type_id));
    byLoan.set(row.owner_id, set);
  }
  return byLoan;
}

export async function holdIncompletePendingLoans(request, apply = false) {
  const [loans, files] = await Promise.all([pendingLoans(request), loanDocuments(request)]);
  const byLoan = groupFiles(files);
  const affected = loans
    .map(loan => ({ loan, missing: missingFor(loan, byLoan) }))
    .filter(row => row.missing.length > 0);
  const result = {
    pending: loans.length,
    toHold: affected.length,
    loans: affected.map(row => ({
      id: row.loan.id,
      loanNo: row.loan.loan_no,
      missing: row.missing.map(document => document.name),
    })),
  };
  if (!apply) return result;

  const occurredAt = new Date().toISOString().slice(0, 19);
  for (const { loan, missing } of affected) {
    const event = {
      actor_user_id: 1,
      actor_role: "ADMIN",
      actor_name: "Loan document gate migration",
      action: "LOAN_HELD_FOR_DOCUMENTS",
      entity_type: "LOAN",
      entity_id: String(loan.id),
      before_state: { status: "PENDING" },
      after_state: { status: "DRAFT", missing: missing.map(document => document.name) },
      reason: "Required documents are incomplete.",
      occurred_at: occurredAt,
      user_agent: "Cooperative loan document gate migration",
    };
    await request("PATCH", `/items/${loansCollection}/${loan.id}`, {
      status: "DRAFT",
      revision: Number(loan.revision ?? 0) + 1,
      last_event_id: event,
    });
  }

  const [remainingLoans, remainingFiles] = await Promise.all([pendingLoans(request), loanDocuments(request)]);
  const remainingByLoan = groupFiles(remainingFiles);
  const remaining = remainingLoans.filter(loan => missingFor(loan, remainingByLoan).length > 0);
  assert.equal(remaining.length, 0, "Some pending loans still have missing required documents.");
  return { ...result, held: affected.length, remaining: 0 };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    assert(args.length === 0 || args.length === 1 && args[0] === "--apply", "Preview with no arguments or use --apply.");
    const request = cooperativeQaClient();
    const apply = args.includes("--apply");
    console.log(await holdIncompletePendingLoans(request, apply));
    if (apply) console.log("Held incomplete pending loans in DRAFT.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Pending loan document repair failed.");
    process.exitCode = 1;
  }
}
