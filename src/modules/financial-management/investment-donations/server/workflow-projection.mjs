import { createHash } from "node:crypto";
import { ledgerRows } from "./directus-ledger.mjs";
import { workflowProjectionClient, projectionTables, projectionIssueTable } from "./workflow-projection-client.mjs";

const clone = value => structuredClone(value);
const json = value => typeof value === "string" ? JSON.parse(value) : value;
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ?
  Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, stable(child)])) : value;
const equal = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const positive = (value, field) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`Invalid workflow projection ${field}.`);
  return parsed;
};
function date(value, field) {
  const result = String(value ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || new Date(`${result}T00:00:00Z`).toISOString().slice(0, 10) !== result) throw new Error(`Invalid workflow projection ${field}.`);
  return result;
}
function timestamp(value) {
  if (value instanceof Date && Number.isFinite(+value)) return value.toISOString();
  const text = String(value ?? "");
  const parsed = new Date(/Z$|[+-]\d{2}:\d{2}$/i.test(text) ? text : `${text.replace(" ", "T")}Z`);
  if (!Number.isFinite(+parsed)) throw new Error("A workflow event has no valid source timestamp.");
  return parsed.toISOString();
}
// These legacy DATETIME columns are UTC without a timezone suffix. Their
// original millisecond timestamps remain in the immutable source snapshots.
const sqlTimestamp = value => timestamp(value).slice(0, 19).replace("T", " ");
const zoned = value => value instanceof Date || /Z$|[+-]\d{2}:\d{2}$/i.test(String(value ?? ""));
const emptyReviewEvidence = () => Array.from({ length: 5 }, () => ({ note: "", reference: "" }));
function reviewEvidence(value) {
  if (value == null) return emptyReviewEvidence();
  const parsed = json(value);
  if (!Array.isArray(parsed) || parsed.length !== 5 || parsed.some(item => !item || typeof item.note !== "string" ||
      typeof item.reference !== "string" || item.note.trim().length > 500 || item.reference.trim().length > 200)) {
    throw new Error("Invalid annual review evidence.");
  }
  return parsed.map(item => ({ note: item.note.trim(), reference: item.reference.trim() }));
}

function sourceClockOffset(postings, origins) {
  const offsets = new Set();
  const consider = (created, recorded) => {
    if (!created || zoned(created) || !recorded || !zoned(recorded)) return;
    const difference = +new Date(timestamp(created)) - +new Date(timestamp(recorded));
    const offset = Math.round(difference / 900000) * 15;
    if (offset >= -720 && offset <= 840 && Math.abs(difference - offset * 60000) <= 120000) offsets.add(offset);
  };
  for (const posting of postings) {
    const state = snapshot(posting);
    consider(posting.created_at, state.projectionRecordedAtUtc);
    for (const field of ["annualReviewEvents", "periodEvents", "auditEvents", "masterEvents", "reconciliationEvents"]) {
      for (const event of arrays(state, field)) consider(origins.get(String(event.commandId).toLowerCase())?.created_at, event.occurred_at ?? event.occurredAt);
    }
  }
  if (offsets.size > 1) throw new Error("Source database clock offsets disagree; timestamps require review before projection.");
  return [...offsets][0];
}
const periodDate = value => date(String(value).length === 7 ? `${value}-01` : value, "period");
const eventId = key => Number.parseInt(createHash("sha256").update(`cgl-workflow-projection-v1:${key}`).digest("hex").slice(0, 13), 16) || 1;
function snapshot(row) {
  const value = json(row.snapshot);
  if (!value || !Array.isArray(value.journal) || !value.registers || typeof value.registers !== "object") throw new Error("An authoritative workflow snapshot is malformed.");
  return value;
}
function arrays(state, field) {
  return [...(Array.isArray(state[field]) ? state[field] : []), ...(Array.isArray(state.events?.[field]) ? state.events[field] : [])];
}
function payload(value) {
  const parsed = json(value);
  if (!parsed || ["cash", "units", "notes", "snap"].some(key => !parsed[key] || typeof parsed[key] !== "object" || Array.isArray(parsed[key]))) {
    throw new Error("A reconciliation projection has an invalid statement payload.");
  }
  const next = clone(parsed);
  if (parsed.evidenceFileId !== undefined || parsed.evidenceFile !== undefined) {
    const file = parsed.evidenceFile;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(parsed.evidenceFileId ?? "")) ||
        !file || typeof file !== "object" || Array.isArray(file) || file.id !== parsed.evidenceFileId ||
        typeof file.filename !== "string" || !file.filename.trim() || file.filename.length > 255 ||
        !["application/pdf", "image/jpeg", "image/png"].includes(file.type) ||
        !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 1024 * 1024) {
      throw new Error("A reconciliation projection has an invalid statement attachment.");
    }
    next.evidenceFile = { id: file.id, filename: file.filename, type: file.type, size: file.size };
  }
  return next;
}
function canonicalRow(table, value) {
  const row = clone(value);
  if (table === projectionIssueTable) return { id: String(row.id), source_revision: Number(row.source_revision),
    source_family: row.source_family, source_key: row.source_key, reason: row.reason, details: json(row.details) };
  if (row.payload != null) {
    row.payload = json(row.payload);
    if (row.payload._projection) {
      // A newer source watermark alone needs no write, but validation warnings
      // and preserved historical sign-off metadata must be verified exactly.
      delete row.payload._projection.state_revision;
    }
  }
  for (const field of ["before_state", "after_state", "checks", "evidence"]) if (row[field] != null) row[field] = json(row[field]);
  if (table === "cgl_annual_review_events") {
    row.evidence = reviewEvidence(row.evidence);
    row.evidence_fingerprint = row.evidence_fingerprint ?? row.evidenceFingerprint ?? null;
  }
  for (const field of ["month_start", "fiscal_start"]) if (row[field]) row[field] = date(row[field], field);
  for (const field of ["occurred_at", "signed_at"]) if (row[field]) row[field] = timestamp(row[field]);
  for (const field of ["id", "revision", "actor", "prepared_by", "approved_by"]) if (row[field] != null) row[field] = Number(row[field]);
  const fields = table === "cgl_reconciliations" ? ["month_start", "revision", "prepared_by", "approved_by", "signed_at", "payload"] :
    table === "cgl_reconciliation_events" ? ["id", "month_start", "actor", "revision", "action", "before_state", "after_state", "occurred_at"] :
      table === "cgl_period_events" ? ["id", "month_start", "actor", "action", "entry_id", "source_entry_id", "reason", "occurred_at"] :
       ["id", "fiscal_start", "revision", "actor", "prepared_by", "action", "checks", "evidence", "evidence_fingerprint", "reason", "occurred_at"];
  return Object.fromEntries(fields.map(field => [field, row[field] ?? null]));
}

/** Build a deterministic, read-only plan before sending any projection writes.
 * Legacy signed snapshots have names, not verified numeric approvers. They stay
 * in registers.recons: projecting them as modern approvals would invent history. */
export function buildWorkflowProjection(postings, existing = {}, { origins = postings, legacyJournalIds = [] } = {}) {
  const ordered = [...postings].sort((a, b) => Number(a.state_revision) - Number(b.state_revision));
  const latest = ordered.at(-1);
  if (!latest) return { revision: null, tables: Object.fromEntries(projectionTables.map(table => [table, []])), legacySignedMonths: 0, sourceJournalReferences: [] };
  const latestState = snapshot(latest);
  const revision = positive(latest.state_revision, "source revision");
  const originByCommand = new Map(origins.map(row => [String(row.command_id).toLowerCase(), row]));
  const clockOffset = sourceClockOffset(ordered, originByCommand);
  const journalIds = new Set(legacyJournalIds);
  const tables = Object.fromEntries(projectionTables.map(table => [table, []]));
  const issue = (family, key, details, origin) => {
    const id = createHash("sha256").update(JSON.stringify(stable({ family, key, details }))).digest("hex");
    if (tables[projectionIssueTable].some(row => row.id === id)) return;
    const before = (existing[projectionIssueTable] ?? []).find(row => row.id === id);
    tables[projectionIssueTable].push({ id, source_revision: before?.source_revision ?? Number(origin.state_revision), source_family: family,
      source_key: key, reason: "Historical self-approval retained as evidence, not imported as a valid sign-off.", details: clone(details) });
  };
  const seen = new Map();
  const sourceJournalReferences = new Set();
  const collect = (table, field, convert) => {
    for (const posting of ordered) for (const event of arrays(snapshot(posting), field)) {
      const origin = originByCommand.get(String(event.commandId).toLowerCase()) ?? posting;
      let when = event.occurred_at ?? event.occurredAt;
      if (!when) {
        if (!zoned(origin.created_at) && clockOffset === undefined) throw new Error("Source event has no timezone-qualified timestamp or verifiable database clock offset.");
        when = zoned(origin.created_at) ? timestamp(origin.created_at) :
          new Date(+new Date(timestamp(origin.created_at)) - clockOffset * 60000).toISOString();
      }
      const scope = event.month_start ?? event.month ?? event.fiscal_start;
      const key = `${table}:${scope}:${event.action}:${event.commandId ?? JSON.stringify(stable({ ...event, id: undefined }))}`;
      const row = convert(event, when, origin);
      if (!row) continue;
      row.id = eventId(key);
      const normalized = canonicalRow(table, row);
      const previous = seen.get(`${table}:${row.id}`);
      if (previous && !equal(previous, normalized)) throw new Error(`Conflicting authoritative events in ${table}; no history was overwritten.`);
      if (!previous) { seen.set(`${table}:${row.id}`, normalized); tables[table].push(row); }
    }
  };
  collect("cgl_reconciliation_events", "reconciliationEvents", (event, when, origin) => {
    if (!["draft", "sign", "reopen"].includes(event.action) || !event.after_state) throw new Error("Invalid reconciliation history event.");
    if (event.action === "sign" && Number(event.actor) === Number(json(event.after_state).prepared_by)) {
      issue("reconciliation-history", `${event.month_start}:${event.revision}`, event, origin);
      return null;
    }
    return { month_start: periodDate(event.month_start), revision: positive(event.revision, "event revision"), actor: positive(event.actor, "actor"),
      action: event.action, before_state: json(event.before_state ?? null), after_state: json(event.after_state), occurred_at: sqlTimestamp(when) };
  });
  collect("cgl_period_events", "periodEvents", (event, when) => {
    if (!["accrue", "close", "reopen"].includes(event.action)) throw new Error("Invalid period history event.");
    const sourceId = event.entryId ?? event.entry_id ?? null;
    if (sourceId) sourceJournalReferences.add(sourceId);
    return { month_start: periodDate(event.month ?? event.month_start), actor: positive(event.actor, "actor"), action: event.action,
      entry_id: sourceId && journalIds.has(sourceId) ? sourceId : null, source_entry_id: sourceId,
      reason: event.reason ?? null, occurred_at: sqlTimestamp(when) };
  });
  collect("cgl_annual_review_events", "annualReviewEvents", (event, when, origin) => {
    const checks = json(event.checks);
    if (!["draft", "sign", "reopen"].includes(event.action) || !Array.isArray(checks) || checks.length !== 5 || checks.some(value => typeof value !== "boolean")) throw new Error("Invalid annual review event.");
    if (event.action === "sign" && Number(event.actor) === Number(event.prepared_by)) {
      issue("annual-review-history", `${event.fiscal_start}:${event.revision}`, event, origin);
      return null;
    }
    const evidence = reviewEvidence(event.evidence);
    const evidenceFingerprint = event.evidenceFingerprint ?? event.evidence_fingerprint ?? null;
    return { fiscal_start: periodDate(event.fiscal_start), revision: positive(event.revision, "event revision"), actor: positive(event.actor, "actor"),
      prepared_by: positive(event.prepared_by, "preparer"), action: event.action, checks, evidence, evidence_fingerprint: evidenceFingerprint,
      reason: event.reason ?? null, occurred_at: sqlTimestamp(when) };
  });
  let legacySignedMonths = 0;
  const reconRows = Array.isArray(latestState.recons) ? latestState.recons : [];
  for (const recon of reconRows) {
    if (recon.revision == null && recon.at) { legacySignedMonths++; continue; }
    const row = { month_start: periodDate(recon.month_start), revision: positive(recon.revision, "reconciliation revision"),
      prepared_by: positive(recon.prepared_by, "preparer"), approved_by: recon.approved_by == null ? null : positive(recon.approved_by, "approver"),
      signed_at: recon.signed_at ? sqlTimestamp(recon.signed_at) : null, payload: payload(recon.payload) };
    if (Boolean(row.signed_at) !== (row.approved_by !== null)) throw new Error("A projected reconciliation has inconsistent sign-off fields.");
    row.payload._projection = { source: "cgl_postings", state_revision: revision };
    if (row.signed_at && row.prepared_by === row.approved_by) {
      issue("reconciliation-current", `${row.month_start}:${row.revision}`, recon, latest);
      row.payload._projection.validation = "independent-review-required";
      row.payload._projection.source_signed_at = row.signed_at;
      row.payload._projection.source_approved_by = row.approved_by;
      row.approved_by = null;
      row.signed_at = null;
    }
    const duplicate = tables.cgl_reconciliations.find(value => value.month_start === row.month_start);
    if (duplicate) throw new Error("Duplicate reconciliation month in authoritative state.");
    tables.cgl_reconciliations.push(row);
  }
  if (!reconRows.length) legacySignedMonths = Object.values(latestState.registers.recons ?? {}).filter(value => value?.at).length;
  // Detect conflicts with existing immutable history before performing any writes.
  for (const table of projectionTables.filter(table => table !== "cgl_reconciliations")) {
    const current = new Map((existing[table] ?? []).map(row => [String(row.id), row]));
    for (const row of tables[table]) if (current.has(String(row.id)) && !equal(canonicalRow(table, current.get(String(row.id))), canonicalRow(table, row))) {
      throw new Error(`Projection ID conflict in ${table}; existing history was not modified.`);
    }
  }
  const legacyPeriodEvents = Object.values(latestState.periods ?? latestState.registers.periods ?? {})
    .reduce((count, period) => count + (Array.isArray(period?.history) ? period.history.length : 0), 0);
  return { revision, tables, legacySignedMonths, legacyPeriodEvents, sourceJournalReferences: [...sourceJournalReferences], sourceClockOffsetMinutes: clockOffset ?? null };
}

export async function applyWorkflowProjection(request, plan, existing = {}) {
  const result = { revision: plan.revision, legacySignedMonths: plan.legacySignedMonths, legacyPeriodEvents: plan.legacyPeriodEvents, sourceClockOffsetMinutes: plan.sourceClockOffsetMinutes, tables: {} };
  for (const table of projectionTables) {
    const stats = { expected: plan.tables[table].length, created: 0, updated: 0, unchanged: 0 };
    const current = new Map((existing[table] ?? []).map(row => [String(table === "cgl_reconciliations" ? row.month_start.slice(0, 10) : row.id), row]));
    for (const row of plan.tables[table]) {
      const key = String(table === "cgl_reconciliations" ? row.month_start : row.id);
      const before = current.get(key);
      if (before && equal(canonicalRow(table, before), canonicalRow(table, row))) { stats.unchanged++; continue; }
      if (before && table !== "cgl_reconciliations") throw new Error(`Immutable ${table} projection differs from its source.`);
      if (before && Number(before.revision) > row.revision) throw new Error("A newer reconciliation projection exists. Reload the authoritative snapshot before retrying.");
      if (before) {
        await request(table, { method: "PATCH", body: { query: { filter: { month_start: { _eq: row.month_start }, revision: { _eq: Number(before.revision) } } }, data: row } });
        stats.updated++;
      } else {
        try { await request(table, { method: "POST", body: row }); stats.created++; }
        catch (error) {
          // A concurrent worker or an interrupted response may have already
          // inserted the deterministic key. Verify, never create a fresh ID.
          const check = await request(table, { query: { filter: JSON.stringify({ [table === "cgl_reconciliations" ? "month_start" : "id"]: { _eq: key } }), limit: "1" } });
          if (!Array.isArray(check) || !check[0] || !equal(canonicalRow(table, check[0]), canonicalRow(table, row))) throw error;
          stats.unchanged++;
        }
      }
    }
    result.tables[table] = stats;
  }
  return result;
}

/** Financial source commits are never rolled back/retried because of a cache
 * projection failure. Partial cache work is repaired on the next synchronization.
 * Concurrent source changes cause a reload so an old worker converges forward. */
export async function synchronizeWorkflowTables({ request = workflowProjectionClient(), includeHistory = false, apply = true } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const rows = includeHistory ? await ledgerRows(request, "cgl_postings", "state_revision") :
      await request("cgl_postings", { query: { sort: "-state_revision", limit: "1" } });
    if (!rows.length) return { revision: null, tables: {}, legacySignedMonths: 0 };
    const origins = includeHistory ? rows : await ledgerRows((table, options) => request(table, {
      ...options, query: { ...options.query, fields: "command_id,state_revision,created_at" },
    }), "cgl_postings", "state_revision");
    const existing = Object.fromEntries(await Promise.all(projectionTables.map(async table => [table, await ledgerRows(request, table, table === "cgl_reconciliations" ? "month_start" : "id")])));
    let plan = buildWorkflowProjection(rows, existing, { origins });
    if (plan.sourceJournalReferences.length) {
      const journal = await request("cgl_journal_entries", { query: { fields: "id", limit: "-1", filter: JSON.stringify({ id: { _in: plan.sourceJournalReferences } }) } });
      plan = buildWorkflowProjection(rows, existing, { origins, legacyJournalIds: journal.map(row => row.id) });
    }
    if (!apply) return { revision: plan.revision, legacySignedMonths: plan.legacySignedMonths, legacyPeriodEvents: plan.legacyPeriodEvents,
      tables: Object.fromEntries(projectionTables.map(table => [table, { expected: plan.tables[table].length }])) };
    const result = await applyWorkflowProjection(request, plan, existing);
    const head = await request("cgl_postings", { query: { sort: "-state_revision", limit: "1", fields: "state_revision" } });
    if (Number(head[0]?.state_revision) !== plan.revision) continue;
    for (const table of projectionTables) {
      const actual = await ledgerRows(request, table, table === "cgl_reconciliations" ? "month_start" : "id");
      const byKey = new Map(actual.map(row => [String(table === "cgl_reconciliations" ? date(row.month_start, "month") : row.id), row]));
      for (const row of plan.tables[table]) if (!equal(canonicalRow(table, byKey.get(String(table === "cgl_reconciliations" ? row.month_start : row.id)) ?? {}), canonicalRow(table, row))) {
        throw new Error(`Workflow projection verification failed for ${table}; source posting remains unchanged.`);
      }
    }
    return result;
  }
  throw new Error("The ledger changed during projection. Retry synchronization; no financial source was modified.");
}

export async function projectCommittedWorkflows(options = {}) {
  try { return { status: "complete", result: await synchronizeWorkflowTables(options) }; }
  catch (error) {
    console.error("[CapitalGiving] Workflow projection pending", { message: error instanceof Error ? error.message : "Projection failed" });
    return { status: "pending", message: "The posting is saved. Workflow reporting tables need synchronization; do not resubmit the financial transaction." };
  }
}
