import type { Entry } from "../ledger";
import { validateLines } from "../ledger";
import { ledgerClient, ledgerRows } from "./directus-ledger.mjs";
import { registerKeys, type AuditEvent, type LedgerRegisters, type MasterEvent } from "./registers";
import { ledgerDatabase } from "./database";
import { assertStorageReady, readStoredJournal, readStoredRegisters, withPeriodEvents } from "./storage.mjs";
import { latestPostingSnapshot } from "./read-postings.mjs";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
const historyRows = <T extends Record<string, unknown>>(rows: T[]) => rows.map(row => ({ ...row,
  before_state: row.before_state == null ? row.before_state : json(row.before_state),
  after_state: row.after_state == null ? row.after_state : json(row.after_state),
}));
const withMappingHealth = (registers: LedgerRegisters, journal: readonly Entry[]) => {
  const mappings = registers.accountMappings ?? [];
  const mapped = new Set(mappings.filter(row => row.coaCode).map(row => row.account));
  const activeAccounts = new Set(journal.flatMap(entry => entry.lines.filter(line => line.dr || line.cr).map(line => line.acct)));
  return { ...registers, unmappedAccounts: [...activeAccounts].filter(account => !mapped.has(account)).length };
};
const withAuthoritativePeriodEvents = (snapshot: { registers: LedgerRegisters; periodEvents?: Array<Record<string, unknown>> }) => {
  type PeriodEvent = NonNullable<LedgerRegisters["periodEvents"]>[number];
  const rawEvents: Record<string, unknown>[] = snapshot.periodEvents ?? (snapshot.registers.periodEvents ?? []) as Record<string, unknown>[];
  const events: PeriodEvent[] = rawEvents.map((event, index) => ({
    id: Number(event.id ?? index + 1),
    month: String(event.month ?? event.month_start ?? "").slice(0, 7),
    actor: Number(event.actor ?? 0),
    actorName: String(event.actorName ?? event.actor_name ?? ""),
    action: String(event.action ?? ""),
    entryId: event.entryId == null && event.entry_id == null ? null : String(event.entryId ?? event.entry_id),
    reason: event.reason == null ? null : String(event.reason),
    occurredAt: String(event.occurredAt ?? event.occurred_at ?? ""),
  }));
  const periods = { ...snapshot.registers.periods };
  for (const event of events) {
    const month = event.month;
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const current = periods[month] ?? { closedAt: null };
    const occurredAt = event.occurredAt;
    if (event.action === "accrue") Object.assign(current, { accruedAt: occurredAt, accruedBy: String(event.actor ?? "") });
    if (event.action === "close") Object.assign(current, { closedAt: occurredAt, closedBy: String(event.actor ?? ""), closedByName: events.find(candidate => candidate.id === event.id)?.actorName ?? "" });
    if (event.action === "reopen") Object.assign(current, { closedAt: null, closedBy: undefined, closedByName: undefined, reopenedAt: occurredAt, reopenReason: event.reason ?? null });
    periods[month] = current;
  }
  return { ...snapshot.registers, periods, periodEvents: events };
};

export async function readDirectusLedger() {
  if (process.env.CGL_MYSQL_URL) {
    // One MVCC snapshot avoids mixed headers/registers when a posting commits mid-read.
    return ledgerDatabase().transaction(async trx => {
      await assertStorageReady(trx);
      const [journal, registers, periods, events, masterEvents, auditEvents] = await Promise.all([
        readStoredJournal(trx), readStoredRegisters((table: string) => trx(table).select("*")),
        trx("cgl_periods").select("*"), trx("cgl_period_events").select("*"),
        trx("cgl_master_events").select("*"), trx("cgl_audit_events").select("*"),
      ]);
      for (const entry of journal) validateLines(entry.lines);
      return { journal: journal as Entry[], registers: withMappingHealth(withPeriodEvents(registers, periods, events) as LedgerRegisters, journal as Entry[]),
        masterEvents: historyRows(masterEvents as Record<string, unknown>[]) as MasterEvent[], auditEvents: historyRows(auditEvents as Record<string, unknown>[]) as AuditEvent[] };
    }, { isolationLevel: "repeatable read", readOnly: true });
  }
  // Directus is the existing read authority for this subsystem. Once the
  // normalized collections are exposed read-only, use them automatically;
  // this path must not require an additional environment variable.
  const request = ledgerClient();
  let authoritative = null;
  try { authoritative = await latestPostingSnapshot(request); }
  catch (error) {
    // The source-record table is introduced after the existing normalized
    // deployment. Its absence is a migration state, not a reason to hide the
    // established read-only ledger; malformed existing snapshots still throw.
    if (!/HTTP (403|404)/.test(error instanceof Error ? error.message : "")) throw error;
  }
  if (authoritative) {
    // Do not carry a prior legal entity's immutable snapshot into the current
    // source when the snapshot already exists. CGL is an independent source;
    // its corporation identity is not compared to FM's company directory.
     const registers = withAuthoritativePeriodEvents(authoritative);
     return { ...authoritative, registers: withMappingHealth(registers, authoritative.journal), masterEvents: authoritative.masterEvents ?? [], auditEvents: authoritative.auditEvents ?? [] };
  }
  const version = await ledgerRows(request, "cgl_storage_state", "id");
  if (Number(version[0]?.schema_version) !== 1) throw new Error("Normalized ledger migration is required.");
  const [headers, lines, stored, periods, events, masterEvents, auditEvents] = await Promise.all([
    ledgerRows(request, "cgl_journal_entries", "entry_number", { sealed: { _eq: 1 } }),
    ledgerRows(request, "cgl_journal_lines", "id"),
    readStoredRegisters((table: string) => ledgerRows(request, table, table === "cgl_registers" ? "name" : "id")),
    ledgerRows(request, "cgl_periods", "month_start"),
    ledgerRows(request, "cgl_period_events", "id"),
    ledgerRows(request, "cgl_master_events", "id").catch(() => []),
    ledgerRows(request, "cgl_audit_events", "id").catch(() => []),
  ]);
  const registers = withPeriodEvents(stored, periods, events) as LedgerRegisters;
  if (registerKeys.some(key => registers[key] == null)) throw new Error("Directus ledger has not been fully seeded.");
  const grouped = new Map<string, typeof lines>();
  for (const line of lines) {
    const group = grouped.get(line.entry_id) ?? [];
    group.push(line);
    grouped.set(line.entry_id, group);
  }
  const reversals = new Map(headers.filter(row => row.reverses_id).map(row => [row.reverses_id, row.id]));
  const journal: Entry[] = headers.map(row => {
    const entryLines = (grouped.get(row.id) ?? []).sort((a, b) => a.line_no - b.line_no).map(line => ({
      acct: line.account, dr: Number(line.debit) / 100, cr: Number(line.credit) / 100, tag: line.tag,
    }));
    validateLines(entryLines);
    return {
      id: row.id, no: Number(row.entry_number), date: String(row.entry_date).slice(0, 10),
      memo: row.memo, type: row.entry_type, data: json(row.entry_data), lines: entryLines,
      reversedBy: reversals.get(row.id),
    };
  });
   return { journal, registers: withMappingHealth(registers, journal), masterEvents: historyRows(masterEvents as Record<string, unknown>[]) as MasterEvent[],
    auditEvents: historyRows(auditEvents as Record<string, unknown>[]) as AuditEvent[] };
}
// Source-sync marker: keep the Directus ledger reader in promotion deltas.
