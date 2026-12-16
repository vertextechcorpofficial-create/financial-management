import { ledgerConnectionBase } from "./connection-url.mjs";

export const workflowTables = ["cgl_reconciliations", "cgl_reconciliation_events", "cgl_period_events", "cgl_annual_review_events"];
export const projectionIssueTable = "cgl_workflow_projection_issues";
export const projectionTables = [...workflowTables, projectionIssueTable];

export class ProjectionRequestError extends Error {
  constructor(collection, status, code) {
    super(`Workflow projection ${collection}: HTTP ${status} (${code}).`);
    this.status = status;
    this.code = code;
  }
}

/** Separate, narrowly scoped transport: financial/journal writes are forbidden. */
export function workflowProjectionClient() {
  const base = ledgerConnectionBase(process.env.NEXT_PUBLIC_API_BASE_URL);
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  if (!token) throw new Error("The Directus projection service is not configured.");
  return async (collection, { method = "GET", query = {}, body } = {}) => {
    if (![...projectionTables, "cgl_postings", "cgl_journal_entries"].includes(collection) ||
      (method !== "GET" && !(method === "POST" && projectionTables.includes(collection)) &&
        !(method === "PATCH" && collection === "cgl_reconciliations"))) {
      throw new Error("Only normalized workflow projections may be written by this transport.");
    }
    const response = await fetch(`${base}/items/${collection}?${new URLSearchParams(query)}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(30000),
    });
    const result = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) {
      const code = String(result?.errors?.[0]?.extensions?.code ?? "UNKNOWN").replace(/[^A-Z_]/g, "").slice(0, 60);
      throw new ProjectionRequestError(collection, response.status, code);
    }
    if (response.status !== 204 && (!result || !Object.hasOwn(result, "data"))) throw new Error(`Invalid projection response from ${collection}.`);
    return result?.data ?? null;
  };
}
