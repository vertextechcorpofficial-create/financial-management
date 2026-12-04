import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { AuditVerification } from "../report-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "./directus";

const Event = z.object({ id: directusId, source_key: z.string(), actor_user_id: directusId, event_kind: z.string(), request_id: directusId });
const Audit = z.object({
  id: directusId, event_id: directusId, chain_key: z.string(), actor_user_id: directusId, action: z.string(),
  audit_timestamp_text: z.string(), audit_details_text: z.string(), reason: z.string().nullable(),
  previous_hash: z.string(), event_hash: z.string(),
});

function auditTime(value: string) {
  const match = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d):(\d\d)(?:\.(\d{1,6}))?$/.exec(value);
  if (!match) throw new Error("Invalid Petty Cash audit timestamp.");
  const [, date, hm, seconds, fraction = ""] = match;
  const micros = fraction.padEnd(6, "0");
  if (micros === "000000") return date + "T" + hm + (seconds === "00" ? "" : ":" + seconds);
  return date + "T" + hm + ":" + seconds + "." + (micros.endsWith("000") ? micros.slice(0, 3) : micros);
}

function decimal(value: string) {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if (!match) throw new Error("Invalid audit decimal.");
  const [, sign, integer, fraction = "", exponent = "0"] = match;
  const full = (integer + fraction).replace(/^0+/, "");
  if (!full) return "0";
  const significant = full.replace(/0+$/, "");
  const adjusted = Number(exponent) - fraction.length + full.length - 1;
  const scale = significant.length - adjusted - 1;
  if (scale < 0 || adjusted < -6) {
    return sign + significant[0] + (significant.length > 1 ? "." + significant.slice(1) : "") + "E" + (adjusted >= 0 ? "+" : "") + adjusted;
  }
  const point = adjusted + 1;
  if (point <= 0) return sign + "0." + "0".repeat(-point) + significant;
  return sign + significant.slice(0, point) + (point < significant.length ? "." + significant.slice(point) : "");
}

// MySQL's JSON text retains number tokens. JSON.parse alone would round large IDs and amounts.
function canonicalDetails(source: string, legacy: boolean) {
  let marker: string;
  do { marker = randomUUID() + ":"; } while (source.includes(marker));
  const parsed: unknown = JSON.parse(source.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    token => token[0] === '"' ? token : JSON.stringify(marker + token)));
  function encode(value: unknown): string {
    if (Array.isArray(value)) return "[" + value.map(encode).join(",") + "]";
    if (value !== null && typeof value === "object") {
      const object = value as Record<string, unknown>;
      return "{" + Object.keys(object).sort().map(key => JSON.stringify(key) + ":" + encode(object[key])).join(",") + "}";
    }
    if (typeof value === "string" && value.startsWith(marker)) {
      const number = value.slice(marker.length);
      return legacy ? decimal(number) : number;
    }
    return JSON.stringify(value);
  }
  return encode(parsed);
}

function auditDigest(row: z.output<typeof Audit>, legacy: boolean) {
  const id = (value: number) => legacy ? decimal(String(value)) : String(value);
  return createHash("sha256").update('{"action":' + JSON.stringify(row.action) + ',"actor":' + id(row.actor_user_id)
    + ',"at":' + JSON.stringify(auditTime(row.audit_timestamp_text)) + ',"chain":' + JSON.stringify(row.chain_key)
    + ',"details":' + canonicalDetails(row.audit_details_text, legacy) + ',"event":' + id(row.event_id)
    + ',"previous":' + JSON.stringify(row.previous_hash) + ',"reason":' + JSON.stringify(row.reason ?? "") + "}").digest("hex");
}

export function checkAuditChains(events: z.output<typeof Event>[], audit: z.output<typeof Audit>[]): AuditVerification {
  const byId = new Map(events.map(event => [event.id, event]));
  const chains = new Set([...events.map(row => row.source_key), ...audit.map(row => row.chain_key)]);
  const previous = new Map<string, string>();
  const failed = new Set<string>();
  for (const row of audit) {
    const event = byId.get(row.event_id);
    if (!event || event.source_key !== row.chain_key || event.actor_user_id !== row.actor_user_id || event.event_kind !== row.action
      || row.previous_hash !== (previous.get(row.chain_key) ?? "genesis")
      || ![true, false].some(legacy => auditDigest(row, legacy) === row.event_hash)) failed.add(row.chain_key);
    if (event && event.source_key !== row.chain_key) failed.add(event.source_key);
    previous.set(row.chain_key, row.event_hash);
    byId.delete(row.event_id);
  }
  for (const event of byId.values()) failed.add(event.source_key);
  return { verified: failed.size === 0, events: events.length, chains: chains.size, firstFailure: [...failed].sort()[0] ?? "",
    checkedAt: new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, -1) };
}

export async function verifyPettyCashAudit(signal: AbortSignal) {
  const [last] = await readPettyCashRows("petty_cash_events", z.object({ id: directusId }), { fields: "id", sort: "-id", limit: "1" }, signal);
  const boundary = { _lte: last?.id ?? 0 };
  const [events, rows] = await Promise.all([
    readAllPettyCashRows("petty_cash_events", Event, {
      fields: Object.keys(Event.shape).join(","), filter: JSON.stringify({ id: boundary }), sort: "id",
    }, signal),
    readAllPettyCashRows("petty_cash_audit_events", Audit, {
      fields: Object.keys(Audit.shape).join(","), filter: JSON.stringify({ event_id: boundary }), sort: "id",
    }, signal),
  ]);
  return checkAuditChains(events, rows);
}

export async function pettyCashAuditDetail(id: string, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_audit_events", Audit, {
    fields: Object.keys(Audit.shape).join(","), filter: JSON.stringify({ id: { _eq: id } }), limit: "1",
  }, signal);
  if (!row) return null;
  const [event] = await readPettyCashRows("petty_cash_events", z.object({ count_id: directusId.nullish() }), {
    fields: "count_id", filter: JSON.stringify({ id: { _eq: row.event_id } }), limit: "1",
  }, signal);
  const resolutions = event?.count_id ? await readPettyCashRows("petty_cash_count_resolutions", z.object({ event_id: directusId }), {
    fields: "event_id", filter: JSON.stringify({ count_id: { _eq: event.count_id } }), limit: "1",
  }, signal) : [];
  const eventIds = [...new Set([row.event_id, ...resolutions.map(item => item.event_id)])];
  const journals = await readAllPettyCashRows("petty_cash_journal_links", z.object({
    journal_id: z.object({ id: directusId, je_no: z.string() }), journal_role: z.string(), accounting_date: z.string(),
  }), { fields: "journal_id.id,journal_id.je_no,journal_role,accounting_date", sort: "journal_id,id",
    filter: JSON.stringify({ event_id: { _in: eventIds } }) }, signal);
  return {
    id: row.id, eventId: row.event_id, chain: row.chain_key, actorId: row.actor_user_id, action: row.action,
    occurredAt: row.audit_timestamp_text.replace("T", " ").slice(0, 19), reason: row.reason, details: JSON.parse(row.audit_details_text) as unknown,
    previousHash: row.previous_hash, eventHash: row.event_hash,
    journals: journals.map(({ journal_id: journal, journal_role: role, accounting_date: date }) => ({ id: journal.id, number: journal.je_no, role, date })),
  };
}
