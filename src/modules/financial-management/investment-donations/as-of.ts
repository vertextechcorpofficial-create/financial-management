import type { Entry } from "./ledger";
import type { DonationDocument } from "./server/donation-documents";
import type { AuditEvent, LedgerRegisters, MasterEvent } from "./server/registers";

type RecordValue = Record<string, unknown>;

const clone = <T>(value: T): T => structuredClone(value);
const record = (value: unknown): RecordValue | null => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
const parsed = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
};
const state = (value: unknown): unknown => parsed(value);
const idOf = (value: unknown) => {
  const row = record(value);
  return row && typeof row.id === "string" ? row.id : undefined;
};
const rowDate = (value: unknown) => {
  const row = record(value);
  return typeof row?.date === "string" ? row.date : undefined;
};
const eventId = (event: { id?: unknown; entity_id?: unknown; entityId?: unknown }) =>
  String(event.id ?? event.entity_id ?? event.entityId ?? "");

function datePart(value: unknown) {
  if (typeof value !== "string") return undefined;
  const date = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
}

function eventDate(event: { occurred_at?: unknown; occurredAt?: unknown }) {
  return datePart(event.occurred_at) ?? datePart(event.occurredAt);
}

function masterEffectiveDate(event: MasterEvent) {
  const entity = String(event.entity ?? "");
  const after = record(state(event.after_state));
  return ["calls", "capitalIncreases"].includes(entity) ? rowDate(after) ?? eventDate(event) : eventDate(event);
}

function datedAfter(value: unknown, asOf: string) {
  const date = datePart(value);
  return Boolean(date && date > asOf);
}

function effectiveDate(event: AuditEvent) {
  const outer = record(state(event.after_state));
  const after = record(outer?.after) ?? outer;
  return rowDate(after) ?? datePart(after?.callDate) ?? eventDate(event);
}

function eventIsAfter(event: MasterEvent | AuditEvent, asOf: string, useEffectiveDate = false) {
  const date = useEffectiveDate ? effectiveDate(event as AuditEvent) : masterEffectiveDate(event as MasterEvent);
  return Boolean(date && date > asOf);
}

function replaceArrayRecord(rows: unknown, key: string, nextValue: unknown, identifier: string) {
  if (!Array.isArray(rows)) return rows;
  const filtered = rows.filter(row => String(record(row)?.[key] ?? record(row)?.id ?? "") !== identifier);
  if (nextValue != null) filtered.push(clone(nextValue));
  return filtered;
}

function restoreMasterEvent(registers: RecordValue, event: MasterEvent) {
  const entity = String(event.entity ?? "");
  const identifier = String(event.entity_id ?? event.entityId ?? "");
  const before = state(event.before_state);
  if (!entity || before === undefined) return;

  if (entity === "prices") {
    if (record(before) || before === null) registers.priceHist = clone(before ?? {});
    return;
  }
  if (entity === "policy" || entity === "corp") {
    if (record(before)) registers[entity] = clone(before);
    return;
  }
  if (entity === "classes" && Array.isArray(before)) {
    registers.classes = clone(before);
    return;
  }
  if (entity === "calls") {
    const afterRow = record(state(event.after_state));
    const beforeRow = record(before);
    const subId = String(afterRow?.subId ?? beforeRow?.subId ?? "");
    const sub = Array.isArray(registers.subs) ? registers.subs.find(row => String(record(row)?.id) === subId) : undefined;
    if (sub) {
      const next = sub as RecordValue;
      for (const [key, source] of [["callDate", beforeRow?.date], ["callDue", beforeRow?.dueDate], ["callRef", beforeRow?.boardRef]] as const) {
        if (source === undefined) delete next[key]; else next[key] = source;
      }
    }
  }
  if (entity === "securities") {
    const securities = record(registers.securities) ?? {};
    if (before === null) delete securities[identifier];
    else if (record(before)) securities[identifier] = clone(before);
    registers.securities = securities;
    return;
  }
  const current = registers[entity];
  if (!Array.isArray(current)) return;
  const key = entity === "securities" ? "sym" : entity === "accountMappings" ? "account" : "id";
  registers[entity] = replaceArrayRecord(current, key, before === null ? null : before, identifier);
  if (entity === "capitalIncreases" && record(before) === null) {
    const after = record(state(event.after_state));
    const corp = record(registers.corp);
    const from = Number(after?.from);
    if (corp && Number.isFinite(from)) corp.authorized = from;
    if (corp && Array.isArray(corp.increases)) corp.increases = replaceArrayRecord(corp.increases, "id", null, identifier);
  }
}

function auditPayload(event: AuditEvent) {
  const outer = record(state(event.after_state));
  const beforeState = state(event.before_state);
  if (outer && ("before" in outer || "after" in outer)) {
    return { before: state(outer.before ?? beforeState), after: state(outer.after) };
  }
  return { before: beforeState, after: state(event.after_state) };
}

function restoreAuditEvent(registers: RecordValue, event: AuditEvent) {
  const action = String(event.action ?? "");
  const { before, after } = auditPayload(event);
  const afterRow = record(after);
  const beforeRow = record(before);
  const identifier = String(event.entity_id ?? event.entityId ?? idOf(afterRow) ?? idOf(beforeRow) ?? "");

  if (["share_transfer_created", "share_transfer", "transfer_created"].includes(action)) {
    registers.transfers = replaceArrayRecord(registers.transfers, "id", null, identifier);
    return;
  }
  if (["share_transfer_voided", "share_transfer_void", "transfer_voided"].includes(action)) {
    registers.transfers = replaceArrayRecord(registers.transfers, "id", beforeRow, identifier);
    return;
  }
  if (["subscription_call", "subscription_call_changed"].includes(action)) {
    const subId = String(afterRow?.subId ?? beforeRow?.subId ?? identifier);
    if (Array.isArray(registers.subs)) {
      registers.subs = registers.subs.map(row => {
        if (String(record(row)?.id) !== subId) return row;
        const next = { ...record(row) };
        if (beforeRow) {
          for (const key of ["callDate", "callDue", "callRef"]) {
            if (beforeRow[key] === undefined) delete next[key];
            else next[key] = beforeRow[key];
          }
        } else {
          delete next.callDate; delete next.callDue; delete next.callRef;
        }
        return next;
      });
    }
    registers.calls = replaceArrayRecord(registers.calls, "id", beforeRow, identifier);
    return;
  }
  if (["capital_increase_created", "capital_increase"].includes(action)) {
    registers.capitalIncreases = replaceArrayRecord(registers.capitalIncreases, "id", null, identifier);
    const corp = record(registers.corp);
    const previousCorp = record(before);
    const from = Number(afterRow?.from);
    if (corp) corp.authorized = Number.isFinite(Number(previousCorp?.authorized)) ? previousCorp!.authorized : from;
    if (Array.isArray(corp?.increases)) corp.increases = replaceArrayRecord(corp.increases, "id", null, identifier);
  }
}

function latestPrice(registers: RecordValue, symbol: string, asOf: string) {
  const history = record(registers.priceHist)?.[symbol];
  const rows = Array.isArray(history) ? history.filter(row => !datedAfter(rowDate(row), asOf)).sort((a, b) => String(record(b)?.date ?? "").localeCompare(String(record(a)?.date ?? ""))) : [];
  return record(rows[0]);
}

function reconstructPriceMasters(registers: RecordValue, asOf: string) {
  const securities = record(registers.securities);
  const priceHist = record(registers.priceHist);
  if (!securities || !priceHist) return;
  for (const [symbol, raw] of Object.entries(securities)) {
    const security = record(raw);
    if (!security) continue;
    const price = latestPrice(registers, symbol, asOf);
    if (price) {
      security.price = price.price;
      security.priceDate = price.date;
      security.priceSource = price.src ?? price.source;
    } else if (datedAfter(security.priceDate, asOf)) {
      security.price = 0;
      security.priceDate = "";
      delete security.priceSource;
    }
    priceHist[symbol] = Array.isArray(priceHist[symbol]) ? priceHist[symbol].filter(row => !datedAfter(rowDate(row), asOf)) : [];
  }
}

function datedRows(registers: RecordValue, asOf: string) {
  for (const key of ["subs", "certs", "transfers", "dividends", "grants", "calls", "capitalIncreases"]) {
    if (!Array.isArray(registers[key])) continue;
    registers[key] = registers[key].filter(row => !datedAfter(rowDate(row), asOf));
  }
  if (Array.isArray(registers.subs)) registers.subs = registers.subs.map(row => {
    const next = { ...record(row) };
    if (datedAfter(next.issuedAt, asOf)) { delete next.issuedAt; delete next.certNo; }
    if (datedAfter(next.callDate, asOf)) { delete next.callDate; delete next.callDue; delete next.callRef; }
    return next;
  });
  if (Array.isArray(registers.dividends)) registers.dividends = registers.dividends.map(row => {
    const next = { ...record(row) };
    if (datedAfter(next.paidAt, asOf)) { delete next.paidAt; delete next.paymentId; }
    return next;
  });
  if (Array.isArray(registers.transfers)) registers.transfers = registers.transfers.map(row => {
    const next = { ...record(row) };
    if (datedAfter(next.voidedAt, asOf)) { delete next.voidedAt; delete next.voidReason; }
    return next;
  });
  if (Array.isArray(registers.certs)) registers.certs = registers.certs.map(row => {
    const next = { ...record(row) };
    for (const key of ["cancelledAt", "voidedAt"]) if (datedAfter(next[key], asOf)) delete next[key];
    if (Array.isArray(next.history)) next.history = next.history.filter(event => !datedAfter(record(event)?.date, asOf));
    return next;
  });
  if (record(registers.corp) && Array.isArray(record(registers.corp)!.increases)) {
    const corp = record(registers.corp)!;
    const increases = corp.increases as unknown[];
    corp.increases = increases.filter((row: unknown) => !datedAfter(rowDate(row), asOf));
    const latest = increases.slice().filter((row: unknown) => !datedAfter(rowDate(row), asOf)).sort((a: unknown, b: unknown) => String(record(b)?.date ?? "").localeCompare(String(record(a)?.date ?? "")))[0];
    if (latest && Number.isFinite(Number(record(latest)?.to))) corp.authorized = Number(record(latest)!.to);
  }
  if (record(registers.periods)) {
    for (const [month, period] of Object.entries(record(registers.periods)!)) {
      if (`${month}-01` > asOf) delete record(registers.periods)![month];
      else if (record(period)?.closedAt && datedAfter(record(period)?.closedAt, asOf)) record(period)!.closedAt = null;
    }
  }
  if (Array.isArray(registers.periodEvents)) registers.periodEvents = registers.periodEvents.filter(event => !datedAfter(record(event)?.occurredAt, asOf));
}

function rebuildDividends(registers: RecordValue, entries: readonly Entry[], asOf: string) {
  if (!Array.isArray(registers.dividends)) return;
  const declarations = entries.filter(entry => entry.date <= asOf && entry.type === "divdeclare");
  if (!declarations.length) return;
  const payments = entries.filter(entry => entry.date <= asOf && entry.type === "divpay");
  const declaredIds = new Set(declarations.map(entry => String(entry.data.dividendId ?? entry.id)));
  const dividends = registers.dividends as unknown[];
  registers.dividends = dividends.filter((row: unknown) => declaredIds.has(String(record(row)?.id))).map((row: unknown) => {
    const current = record(row)!;
    const payment = payments.find(entry => String(entry.data.dividendId ?? "") === String(current.id));
    if (payment) return { ...current, paidAt: payment.date, paymentId: payment.id };
    delete current.paidAt; delete current.paymentId;
    return current;
  });
}

export function registersAtDate(registers: LedgerRegisters, asOf: string, entries: readonly Entry[] = [], masterEvents: readonly MasterEvent[] = [], auditEvents: readonly AuditEvent[] = []) {
  const next = clone(registers) as unknown as RecordValue;
  const allEvents = [...masterEvents].sort((a, b) => masterEffectiveDate(b)?.localeCompare(masterEffectiveDate(a) ?? "") || Number(eventId(b)) - Number(eventId(a)));
  for (const event of allEvents) if (eventIsAfter(event, asOf)) restoreMasterEvent(next, event);
  const audits = [...auditEvents].sort((a, b) => effectiveDate(b)?.localeCompare(effectiveDate(a) ?? "") || Number(eventId(b)) - Number(eventId(a)));
  for (const event of audits) if (eventIsAfter(event, asOf, true)) restoreAuditEvent(next, event);
  datedRows(next, asOf);
  rebuildDividends(next, entries, asOf);
  reconstructPriceMasters(next, asOf);
  return next as unknown as LedgerRegisters;
}

function sourceEntryDate(key: string, entries: readonly Entry[]) {
  const entry = key.startsWith("journal:") ? entries.find(row => String(row.no) === key.slice(8)) : entries.find(row => row.id === key);
  return entry?.date;
}

export function documentsAtDate(documents: Record<string, DonationDocument> | null, auditEvents: readonly AuditEvent[] = [], entries: readonly Entry[] = [], asOf: string) {
  if (!documents) return documents;
  const hasHistory = auditEvents.some(event => ["gift_document", "cgt_filing"].includes(String(event.action)));
  const relevant = auditEvents.filter(event => ["gift_document", "cgt_filing"].includes(String(event.action)) && !eventIsAfter(event, asOf));
  if (!hasHistory) {
    return Object.fromEntries(Object.entries(documents).filter(([key, value]) => {
      const date = sourceEntryDate(key, entries);
      return Boolean(date && date <= asOf && (!value.filedOn || value.filedOn <= asOf));
    }));
  }
  const latest = new Map<string, AuditEvent>();
  for (const event of relevant.sort((a, b) => effectiveDate(a)?.localeCompare(effectiveDate(b) ?? "") || Number(eventId(a)) - Number(eventId(b)))) {
    const value = record(parsed(event.after_state));
    const key = String(event.entry_id ?? event.entryId ?? value?.entry_id ?? "");
    if (key) latest.set(key, event);
  }
  const output: Record<string, DonationDocument> = {};
  for (const [key, event] of latest) {
    const value = parsed(event.after_state);
    if (!record(value)) continue;
    const doc = value as DonationDocument;
    output[key] = doc;
    if (doc.journalNo) output[`journal:${doc.journalNo}`] = doc;
  }
  return output;
}
