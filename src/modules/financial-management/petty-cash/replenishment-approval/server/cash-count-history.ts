import "server-only";

import { z } from "zod";
import type { CashCount, CountPreview } from "../master-types";
import type { Choice, Page } from "../onboarding-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { replenishmentTimestamp } from "./replenishment-reads";

const Person = z.object({
  user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable(),
}).nullable();
const savedJson = z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()]);
const Count = z.object({
  id: directusId, doc_no: z.string(), fund_id: directusId, recorded_at: z.string(),
  snapshot_json: savedJson.pipe(z.looseObject({ fund: z.looseObject({ id: directusId }), lines: z.array(z.unknown()) })),
  state: z.enum(["LEGACY_RECORDED", "PENDING", "APPROVED", "REJECTED", "VOID", "POSTED"]),
  version: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), variance: z.coerce.number().finite(),
  approver_id: Person, decided_by: Person, decided_at: z.string().nullable(), decision_reason: z.string().nullable(),
  decision_snapshot: savedJson.pipe(z.looseObject({ role: z.string().nullish(), account: z.record(z.string(), z.unknown()).nullish() }).nullable()),
});
const fields = ["id,doc_no,fund_id,recorded_at,snapshot_json,state,version,variance,decided_at,decision_reason,decision_snapshot",
  ...["approver_id", "decided_by"].flatMap(relation => Object.keys(Person.unwrap().shape).map(field => relation + "." + field)),
].join(",");
const personName = (row: z.output<typeof Person>) => [row?.user_fname, row?.user_mname, row?.user_lname].filter(Boolean).join(" ").trim();
const Resolution = z.object({ count_id: directusId, event_id: directusId });
const Journal = z.object({ event_id: directusId, journal_role: z.string(), journal_id: z.object({ je_no: z.string() }).nullable() });

async function materialize(rows: z.output<typeof Count>[], signal: AbortSignal): Promise<CashCount[]> {
  if (!rows.length) return [];
  const resolutions = await readAllPettyCashRows("petty_cash_count_resolutions", Resolution, {
    fields: "count_id,event_id", filter: JSON.stringify({ count_id: { _in: rows.map(row => row.id) } }), sort: "count_id",
  }, signal);
  const eventsByCount = new Map(resolutions.map(row => [row.count_id, row.event_id]));
  const journals = resolutions.length ? await readAllPettyCashRows("petty_cash_journal_links", Journal, {
    fields: "event_id,journal_role,journal_id.je_no",
    filter: JSON.stringify({ event_id: { _in: [...new Set(eventsByCount.values())] } }), sort: "id",
  }, signal) : [];
  const numbers = new Map<number, string>();
  for (const journal of journals) {
    if (!numbers.has(journal.event_id) || journal.journal_role === "COUNT_VARIANCE")
      numbers.set(journal.event_id, journal.journal_id?.je_no ?? "");
  }
  return rows.map(row => {
    const eventId = eventsByCount.get(row.id);
    const postingStatus = eventId !== undefined ? "POSTED" : row.state === "APPROVED"
      ? (row.variance === 0 ? "BALANCED" : "AWAITING_POSTING") : "NOT_POSTED";
    return {
      id: row.id, docNo: row.doc_no, fundId: row.fund_id, recordedAt: row.recorded_at,
      snapshot: row.snapshot_json as CountPreview, resolution: eventId === undefined ? "" : numbers.get(eventId) ?? "",
      review: { version: row.version, state: row.state, approverId: row.approver_id?.user_id ?? null, approver: personName(row.approver_id),
        decidedBy: personName(row.decided_by), decidedAt: row.decided_at ?? "", reason: row.decision_reason ?? "",
        role: row.decision_snapshot?.role ?? "", account: row.decision_snapshot?.account as Choice | null | undefined ?? null, postingStatus },
    };
  });
}

export async function cashCountHistory(fundId: number | null, page: number, pageSize: number, signal: AbortSignal): Promise<Page<CashCount>> {
  return readCountPage(fundId === null ? {} : { fund_id: { _eq: fundId } }, "-recorded_at,-id", page, pageSize, signal);
}

export async function cashCountApprovalQueue(queue: "pending" | "history", search: string, fundId: number | null,
  page: number, pageSize: number, signal: AbortSignal) {
  const pending = queue === "pending";
  const matches = { _icontains: search };
  return readCountPage({
    state: pending ? { _eq: "PENDING" } : { _in: ["APPROVED", "REJECTED", "POSTED", "VOID"] },
    ...(fundId === null ? {} : { fund_id: { _eq: fundId } }),
    ...(search ? { _or: [{ doc_no: matches }, { fund_id: { doc_no: matches } }, { fund_id: { name: matches } }] } : {}),
  }, pending ? "recorded_at,id" : "-decided_at,-id", page, pageSize, signal);
}

async function readCountPage(conditions: object, sort: string, page: number, pageSize: number, signal: AbortSignal): Promise<Page<CashCount>> {
  const filter = JSON.stringify(conditions);
  const [rows, [total]] = await Promise.all([
    readPettyCashRows("petty_cash_counts", Count, { fields, filter, sort, offset: String((page - 1) * pageSize), limit: String(pageSize) }, signal),
    readPettyCashRows("petty_cash_counts", z.object({ count: z.coerce.number().int().nonnegative() }), { "aggregate[count]": "*", filter }, signal),
  ]);
  return { items: await materialize(rows, signal), page, pageSize, total: total.count };
}

export async function cashCountDetail(id: number, signal: AbortSignal) {
  const rows = await readPettyCashRows("petty_cash_counts", Count, { fields, filter: JSON.stringify({ id: { _eq: id } }), limit: "1" }, signal);
  return (await materialize(rows, signal))[0] ?? null;
}

export async function cashCountDetails(ids: number[], signal: AbortSignal) {
  const counts: CashCount[] = [];
  const PreciseCount = Count.extend({ recorded_timestamp_text: z.string(), decided_timestamp_text: z.string().nullable() });
  for (let offset = 0; offset < ids.length; offset += 50) {
    const rows = await readPettyCashRows("petty_cash_counts", PreciseCount, {
      fields: fields + ",recorded_timestamp_text,decided_timestamp_text",
      filter: JSON.stringify({ id: { _in: ids.slice(offset, offset + 50) } }), limit: "50",
    }, signal);
    counts.push(...await materialize(rows.map(row => ({
      ...row, recorded_at: replenishmentTimestamp(row.recorded_timestamp_text),
      decided_at: row.decided_timestamp_text ? replenishmentTimestamp(row.decided_timestamp_text) : null,
      snapshot_json: { company: null, ...row.snapshot_json },
    })), signal));
  }
  return counts;
}
