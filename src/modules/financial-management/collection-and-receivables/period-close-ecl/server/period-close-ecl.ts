import "server-only";

import { randomUUID } from "node:crypto";
import {
  CustomerMasterlistHttpError,
  fetchDirectusRows,
  type AuthenticatedActor,
  type DirectusConfig,
} from "../../customer-masterlist/server/directusClient";
import type { AgingRecord, WorkflowActorView } from "../../workflow-workspace/production";
import { calculateEcl } from "../domain/calculation";
import { assertBalancedIntegerCentavoLines as assertProjectionBalance, validateReplay as validateProjectionReplay } from "../domain/projection";
import { readDirectusLedger } from "../../../investment-donations/server/read-directus-ledger";
import { createPosting, getPosting } from "../../../investment-donations/server/directus-postings.mjs";

const REQUIRED_MAPPINGS = [
  "AR_RECEIVABLE",
  "AR_PENALTY_INCOME",
  "AR_DEFERRED_REVENUE",
  "AR_ECL_EXPENSE",
  "AR_ECL_ALLOWANCE",
  "AR_WRITEOFF_EXPENSE",
  "AR_WRITEOFF_RECEIVABLE",
] as const;

const MAPPING_COLLECTIONS = [
  "ar_account_mappings",
  "ar_gl_mappings",
  "ar_period_close_account_mappings",
  "cgl_account_mappings",
] as const;
const PENALTY_COLLECTIONS = ["ar_penalty_rate_configs", "ar_collection_penalty_configs", "ar_late_fee_configs"] as const;
const POSTING_OPERATIONS = { close: "ar-period-close", reopen: "ar-period-reopen" } as const;

export type EclRate = {
  minDays: number;
  maxDays: number | null;
  rateBps: number;
};

type MappingValue = {
  accountId: number | null;
  code: string | null;
  mappingStatus?: string | null;
  accountStatus?: string | null;
};

type LedgerLine = { acct: string; dr: number; cr: number; tag: string };
type LedgerEntry = {
  id: string;
  no: number;
  date: string;
  type: string;
  memo: string;
  lines: LedgerLine[];
  data: Record<string, unknown>;
  reversedBy?: string;
};
type LedgerPeriod = { month_start: string; closed_at?: string | null; closedAt?: string | null; [key: string]: unknown };
type PeriodEvent = {
  id: number;
  month: string;
  actor: number;
  actorName?: string;
  action: string;
  entryId: string | null;
  reason: string | null;
  commandId?: string | null;
  occurredAt: string;
};
type ArCloseRecord = {
  id: string;
  period: string;
  status: "CLOSED" | "REOPENED";
  businessDate: string;
  actor: number;
  actorName: string;
  entryId: string | null;
  entryNo: number | null;
  totalEclCents: number;
  totalPenaltyCents: number;
  closedAt: string;
  reopenedAt?: string;
  reopenReason?: string | null;
};
type ArCloseEvent = {
  id: number;
  commandId: string;
  period: string;
  action: "close" | "reopen";
  actor: number;
  actorName: string;
  entryId: string | null;
  reason: string | null;
  occurredAt: string;
};
type ArPeriodCloseState = {
  closes: ArCloseRecord[];
  balances: Array<Record<string, unknown>>;
  checks: Array<Record<string, unknown>>;
  events: ArCloseEvent[];
};
type LedgerSnapshot = {
  journal: LedgerEntry[];
  registers: Record<string, unknown>;
  periods?: LedgerPeriod[] | Record<string, Record<string, unknown>>;
  periodEvents?: PeriodEvent[];
  auditEvents?: Array<Record<string, unknown>>;
  posting?: { stateRevision?: number };
  [key: string]: unknown;
};

export type PeriodCloseCapability = {
  canAssess: boolean;
  canPost: boolean;
  canReopen: boolean;
  reason: string;
  blockers: string[];
  mappingTable: string | null;
  mappings: Record<string, { accountId: number | null; code: string | null }>;
  missingMappings: string[];
  ecl: { configured: boolean; rateCount: number; reason: string };
  penalty: { configured: boolean; rateBps: number | null; reason: string };
  /** Retained for UI compatibility; the legacy command table is not required. */
  cglCommand: { accessible: boolean; status: number | null };
  cglPostings: { readable: boolean; hasSnapshot: boolean; status: number | null };
  latestClose: { id: string; status: string; period: string; closedThrough: string | null } | null;
  adapter: "mysql" | "remote" | null;
};

type RawMapping = Record<string, unknown>;
type RawRate = Record<string, unknown>;

function actorView(actor: AuthenticatedActor & WorkflowActorView): WorkflowActorView {
  return { id: actor.userId, name: actor.userName, role: actor.role, companyId: actor.companyId };
}

function asNumber(value: unknown): number | null {
  const result = Number(value);
  return Number.isSafeInteger(result) ? result : null;
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : value === null || value === undefined ? null : String(value);
}

function keyOf(row: RawMapping): string {
  return asText(row.mapping_key ?? row.account_key ?? row.key ?? row.purpose ?? row.role ?? row.name)?.toUpperCase() || "";
}

function mappingValue(row: RawMapping): MappingValue {
  const accountId = asNumber(row.coa_id ?? row.account_id ?? row.gl_account_id);
  const code = asText(row.gl_code ?? row.account_code ?? row.code ?? row.account);
  return {
    accountId: accountId && accountId > 0 ? accountId : null,
    code,
    mappingStatus: asText(row.status ?? row.mapping_status),
    accountStatus: asText(row.account_status ?? row.coa_status),
  };
}

function configuredEnvMappings(): Record<string, MappingValue> {
  const raw = process.env.FM_AR_ACCOUNT_MAPPINGS_JSON?.trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).map(([key, value]) => {
      const row = typeof value === "object" && value !== null ? value as RawMapping : { account: value };
      return [key.toUpperCase(), mappingValue(row)];
    }));
  } catch {
    return {};
  }
}

function parseRate(row: RawRate): EclRate | null {
  const minDays = asNumber(row.min_days_overdue ?? row.bucket_min_days ?? row.days_from ?? row.min_days) ?? 0;
  const maxDays = asNumber(row.max_days_overdue ?? row.bucket_max_days ?? row.days_to ?? row.max_days);
  const rawBasisPoints = asNumber(row.loss_rate_bps ?? row.rate_bps ?? row.ecl_rate_bps);
  const rawRate = rawBasisPoints === null
    ? Number(row.rate_percent ?? row.ecl_rate_percent ?? row.rate ?? row.ecl_rate)
    : rawBasisPoints / 100;
  if (!Number.isFinite(rawRate) || rawRate < 0 || minDays < 0 || (maxDays !== null && maxDays < minDays)) return null;
  const rateBps = Math.round(rawRate * 100);
  return { minDays, maxDays, rateBps };
}

export function assessPenalties(rows: AgingRecord[], businessDate: string, monthlyRateBps: number) {
  // A period can recognize one monthly penalty per invoice. Debit memos never enter this basis.
  return rows.map((row) => ({
    ...row,
    penaltyCents: row.daysOverdue > 0 && row.openAmountCents > 0
      ? Number((BigInt(row.openAmountCents) * BigInt(monthlyRateBps) + 5000n) / 10000n)
      : 0,
    assessedAt: businessDate,
  }));
}

async function readMappings(config: DirectusConfig) {
  for (const collection of MAPPING_COLLECTIONS) {
    try {
      const rows = await fetchDirectusRows<RawMapping>(config, `items/${collection}?fields=*&limit=-1`);
      if (rows.length || collection === MAPPING_COLLECTIONS[MAPPING_COLLECTIONS.length - 1]) {
        return { collection, rows };
      }
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status !== 403 && status !== 404) throw error;
    }
  }
  return { collection: null, rows: [] as RawMapping[] };
}

async function readRates(config: DirectusConfig): Promise<EclRate[]> {
  try {
    const rows = await fetchDirectusRows<RawRate>(config, "items/ar_ecl_rate_configs?fields=*&limit=-1");
    return rows.map(parseRate).filter((row): row is EclRate => row !== null);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 403 || status === 404) return [];
    throw error;
  }
}

async function readPenaltyRate(config: DirectusConfig): Promise<number | null> {
  for (const collection of PENALTY_COLLECTIONS) {
    try {
      const rows = await fetchDirectusRows<RawRate>(config, `items/${collection}?fields=*&limit=1&sort=-id`);
      const value = Number(rows[0]?.monthly_rate_percent ?? rows[0]?.penalty_rate_percent ?? rows[0]?.rate_percent ?? rows[0]?.rate);
      if (Number.isFinite(value) && value >= 0) return Math.round(value * 100);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status !== 403 && status !== 404) throw error;
    }
  }
  // The approved AR policy defines 2% monthly when no customer-specific policy exists.
  return 200;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return (value as T) ?? fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function snapshotArState(snapshot: LedgerSnapshot): ArPeriodCloseState {
  const raw = snapshot.arPeriodClose ?? snapshot.registers.arPeriodClose;
  const state = parseJson<Partial<ArPeriodCloseState>>(raw, {});
  return {
    closes: Array.isArray(state.closes) ? state.closes as ArCloseRecord[] : [],
    balances: Array.isArray(state.balances) ? state.balances as Array<Record<string, unknown>> : [],
    checks: Array.isArray(state.checks) ? state.checks as Array<Record<string, unknown>> : [],
    events: Array.isArray(state.events) ? state.events as ArCloseEvent[] : [],
  };
}

function latestArClose(snapshot: LedgerSnapshot) {
  const state = snapshotArState(snapshot);
  const records = state.closes.filter(row => row.status.toUpperCase() === "CLOSED");
  const row = records.sort((a, b) => `${b.period}:${b.closedAt}`.localeCompare(`${a.period}:${a.closedAt}`))[0];
  return row ? {
    id: row.id,
    status: row.status,
    period: row.period,
    closedThrough: row.businessDate,
  } : null;
}

async function readRemoteLedger(): Promise<LedgerSnapshot> {
  if (process.env.CGL_MYSQL_URL?.trim()) {
    throw new CustomerMasterlistHttpError("The AR period-close command requires the remote cgl_postings projection; local CGL mode is not used.", 503);
  }
  try {
    const current = await readDirectusLedger() as unknown as LedgerSnapshot;
    if (!current || !Array.isArray(current.journal) || !current.registers || typeof current.registers !== "object") {
      throw new Error("The current cgl_postings snapshot is incomplete.");
    }
    return current;
  } catch (error) {
    throw new CustomerMasterlistHttpError(
      `The authoritative cgl_postings ledger snapshot is unavailable: ${error instanceof Error ? error.message : String(error)}`,
      503,
    );
  }
}

async function probeCglPostings(config: DirectusConfig) {
  try {
    const rows = await fetchDirectusRows<Record<string, unknown>>(
      config,
      "items/cgl_postings?fields=id,command_id,state_revision,status,snapshot&sort=-state_revision&limit=1",
    );
    return { readable: true, hasSnapshot: Boolean(rows[0]?.snapshot), status: 200 };
  } catch (error) {
    return { readable: false, hasSnapshot: false, status: (error as { status?: number }).status ?? null };
  }
}

function periodRows(snapshot: LedgerSnapshot): LedgerPeriod[] {
  if (Array.isArray(snapshot.periods)) return snapshot.periods.map(row => ({ ...row, month_start: String(row.month_start ?? "") }));
  const raw = snapshot.registers.periods;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, Record<string, unknown>>).map(([month, row]) => ({
    ...row,
    month_start: String(row.month_start ?? `${month}-01`),
    closed_at: typeof (row.closed_at ?? row.closedAt) === "string" ? String(row.closed_at ?? row.closedAt) : null,
  }));
}

function closedMonths(snapshot: LedgerSnapshot): Set<string> {
  return new Set(periodRows(snapshot)
    .filter(row => row.closed_at ?? row.closedAt)
    .map(row => String(row.month_start).slice(0, 7)));
}

export function periodBlockers(snapshot: LedgerSnapshot, period: string, forReopen = false): string[] {
  const closed = closedMonths(snapshot);
  if (forReopen) {
    if (!closed.has(period)) return ["The AR period is not closed."];
    if ([...closed].some(month => month > period)) return ["Reopen later closed periods first."];
    return [];
  }
  const currentMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit" }).format(new Date());
  if (period >= currentMonth) return ["The month has not ended."];
  if (closed.has(period)) return ["This period is already closed."];
  if ([...closed].some(month => month > period)) return ["Reopen later closed periods before backdating an earlier period."];
  return [];
}

function nextNumber(journal: LedgerEntry[]): number {
  return journal.reduce((max, entry) => Math.max(max, Number(entry.no) || 0), 0) + 1;
}

function cents(value: number): number {
  if (!Number.isFinite(value) || !Number.isSafeInteger(value)) throw new Error("Ledger amounts must be integer centavos.");
  return value;
}

export function assertBalancedIntegerCentavoLines(lines: readonly LedgerLine[]) {
  assertProjectionBalance(lines);
}

function accountCode(mappings: Record<string, MappingValue>, key: string): string {
  const code = mappings[key]?.code;
  if (!code) throw new CustomerMasterlistHttpError(`The approved AR mapping ${key} has no chart account code.`, 409);
  return code;
}

export function buildArCloseEntry({
  commandId,
  date,
  journal,
  mappings,
  totalEclCents,
  totalPenaltyCents,
  assessment,
}: {
  commandId: string;
  date: string;
  journal: LedgerEntry[];
  mappings: Record<string, MappingValue>;
  totalEclCents: number;
  totalPenaltyCents: number;
  assessment: Record<string, unknown>;
}): LedgerEntry | null {
  const lines: LedgerLine[] = [];
  const add = (acct: string, debitCents: number, creditCents: number, tag: string) => {
    if (debitCents || creditCents) lines.push({ acct, dr: cents(debitCents) / 100, cr: cents(creditCents) / 100, tag });
  };
  if (totalPenaltyCents) {
    add(accountCode(mappings, "AR_RECEIVABLE"), totalPenaltyCents, 0, "AR_PENALTY");
    add(accountCode(mappings, "AR_PENALTY_INCOME"), 0, totalPenaltyCents, "AR_PENALTY");
  }
  if (totalEclCents) {
    add(accountCode(mappings, "AR_ECL_EXPENSE"), totalEclCents, 0, "AR_ECL");
    add(accountCode(mappings, "AR_ECL_ALLOWANCE"), 0, totalEclCents, "AR_ECL");
  }
  if (!lines.length) return null;
  assertBalancedIntegerCentavoLines(lines);
  return {
    id: `${commandId}:entry`,
    no: nextNumber(journal),
    date,
    type: "ar-period-close",
    memo: "Accounts receivable period close and ECL",
    lines,
    data: { commandId, periodClose: date.slice(0, 7), totalEclCents, totalPenaltyCents, assessment },
  };
}

function withPeriodChange(snapshot: LedgerSnapshot, month: string, closedAt: string | null) {
  const periods = periodRows(snapshot);
  const index = periods.findIndex(row => String(row.month_start).slice(0, 7) === month);
  const current = { ...(periods[index] ?? { month_start: `${month}-01` }), closed_at: closedAt };
  if (index < 0) periods.push(current); else periods[index] = current;
  const registered = typeof snapshot.registers.periods === "object" && snapshot.registers.periods !== null && !Array.isArray(snapshot.registers.periods)
    ? { ...(snapshot.registers.periods as Record<string, unknown>) }
    : {};
  const old = (registered[month] && typeof registered[month] === "object" ? registered[month] : {}) as Record<string, unknown>;
  registered[month] = { ...old, closedAt };
  return { periods, registered };
}

function eventId(events: PeriodEvent[]): number {
  return events.reduce((max, event) => Math.max(max, Number(event.id) || 0), 0) + 1;
}

function auditId(events: Array<Record<string, unknown>>): number {
  return events.reduce((max, event) => Math.max(max, Number(event.id) || 0), 0) + 1;
}

function arEventId(events: ArCloseEvent[]): number {
  return events.reduce((max, event) => Math.max(max, Number(event.id) || 0), 0) + 1;
}

function arStateWith(snapshot: LedgerSnapshot, state: ArPeriodCloseState): LedgerSnapshot {
  return {
    ...snapshot,
    registers: { ...snapshot.registers, arPeriodClose: state },
    arPeriodClose: state,
    arPeriodCloseEvents: state.events,
  };
}

export function snapshotWithClose({
  snapshot,
  actor,
  commandId,
  businessDate,
  assessment,
  entry,
}: {
  snapshot: LedgerSnapshot;
  actor: AuthenticatedActor & WorkflowActorView;
  commandId: string;
  businessDate: string;
  assessment: ReturnType<typeof assessPenalties> extends infer P ? { penaltyRows: P; eclRows: ReturnType<typeof calculateEcl>; totalEclCents: number; totalPenaltyCents: number } : never;
  entry: LedgerEntry | null;
}) {
  const occurredAt = new Date().toISOString();
  const period = businessDate.slice(0, 7);
  const state = snapshotArState(snapshot);
  const record: ArCloseRecord = {
    id: commandId,
    period,
    status: "CLOSED",
    businessDate,
    actor: actor.userId,
    actorName: actor.userName,
    entryId: entry?.id ?? null,
    entryNo: entry?.no ?? null,
    totalEclCents: assessment.totalEclCents,
    totalPenaltyCents: assessment.totalPenaltyCents,
    closedAt: occurredAt,
  };
  const arEvent: ArCloseEvent = {
    id: arEventId(state.events), commandId, period, action: "close", actor: actor.userId,
    actorName: actor.userName, entryId: entry?.id ?? null, reason: null, occurredAt,
  };
  const priorPeriodEvents = Array.isArray(snapshot.periodEvents)
    ? snapshot.periodEvents
    : parseJson<PeriodEvent[]>(snapshot.registers.periodEvents, []);
  const closeEvent: PeriodEvent = {
    id: eventId(priorPeriodEvents), month: period,
    actor: actor.userId, actorName: actor.userName, action: "close", entryId: entry?.id ?? null,
    reason: null, commandId, occurredAt,
  };
  const auditEvents = Array.isArray(snapshot.auditEvents) ? [...snapshot.auditEvents] : [];
  if (entry) auditEvents.push({ id: auditId(auditEvents), entry_id: entry.id, actor: actor.userId, commandId, action: "ar_period_close", after_state: entry, occurred_at: occurredAt });
  const periodChange = withPeriodChange(snapshot, period, occurredAt);
  const nextState: ArPeriodCloseState = {
    closes: [...state.closes.filter(row => row.period !== period), record],
    balances: [...state.balances, ...assessment.penaltyRows.map(row => ({ period, invoiceNo: row.invoiceNo, openAmountCents: row.openAmountCents, penaltyCents: row.penaltyCents, eclCents: assessment.eclRows.find(item => item.invoiceNo === row.invoiceNo)?.eclCents ?? 0 }))],
    checks: [...state.checks, { period, commandId, balanced: true, mappingsValidated: true, totalEclCents: assessment.totalEclCents, totalPenaltyCents: assessment.totalPenaltyCents, occurredAt }],
    events: [...state.events, arEvent],
  };
  return arStateWith({
    ...snapshot,
    journal: entry ? [...snapshot.journal, entry] : snapshot.journal,
    periods: periodChange.periods,
    registers: { ...snapshot.registers, periods: periodChange.registered, periodEvents: [...priorPeriodEvents, closeEvent] },
    periodEvents: [...priorPeriodEvents, closeEvent],
    auditEvents,
  }, nextState);
}

export function snapshotWithReopen({ snapshot, actor, commandId, reason, close }: { snapshot: LedgerSnapshot; actor: AuthenticatedActor & WorkflowActorView; commandId: string; reason: string; close: ArCloseRecord }) {
  const source = close.entryId ? snapshot.journal.find(entry => entry.id === close.entryId) : null;
  const reversal = source ? {
    id: `${commandId}:entry`, no: nextNumber(snapshot.journal), date: source.date, type: "reversal",
    memo: `Reverse AR period close ${close.period}`, lines: source.lines.map(line => ({ ...line, dr: line.cr, cr: line.dr })),
    data: { commandId, reverses: source.id, periodClose: close.period, reason },
  } satisfies LedgerEntry : null;
  if (reversal) assertBalancedIntegerCentavoLines(reversal.lines);
  const occurredAt = new Date().toISOString();
  const state = snapshotArState(snapshot);
  const arEvent: ArCloseEvent = { id: arEventId(state.events), commandId, period: close.period, action: "reopen", actor: actor.userId, actorName: actor.userName, entryId: reversal?.id ?? null, reason, occurredAt };
  const priorPeriodEvents = Array.isArray(snapshot.periodEvents)
    ? snapshot.periodEvents
    : parseJson<PeriodEvent[]>(snapshot.registers.periodEvents, []);
  const closeEvent: PeriodEvent = { id: eventId(priorPeriodEvents), month: close.period, actor: actor.userId, actorName: actor.userName, action: "reopen", entryId: reversal?.id ?? null, reason, commandId, occurredAt };
  const periods = withPeriodChange(snapshot, close.period, null);
  const auditEvents = Array.isArray(snapshot.auditEvents) ? [...snapshot.auditEvents] : [];
  if (reversal) auditEvents.push({ id: auditId(auditEvents), entry_id: reversal.id, actor: actor.userId, commandId, action: "ar_period_reopen", after_state: reversal, occurred_at: occurredAt });
  const nextState: ArPeriodCloseState = {
    ...state,
    closes: state.closes.map(row => row.id === close.id ? { ...row, status: "REOPENED", reopenedAt: occurredAt, reopenReason: reason } : row),
    events: [...state.events, arEvent],
  };
  return arStateWith({
    ...snapshot,
    journal: reversal ? [...snapshot.journal, reversal] : snapshot.journal,
    periods: periods.periods,
    registers: { ...snapshot.registers, periods: periods.registered, periodEvents: [...priorPeriodEvents, closeEvent] },
    periodEvents: [...priorPeriodEvents, closeEvent],
    auditEvents,
  }, nextState);
}

async function postingForCommand(commandId: string) {
  try { return await getPosting(commandId); }
  catch (error) { throw new CustomerMasterlistHttpError(`The cgl_postings command status is unavailable: ${error instanceof Error ? error.message : String(error)}`, 503); }
}

function assertCommandId(commandId: string | undefined): string {
  const value = commandId || randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new CustomerMasterlistHttpError("A valid command UUID is required.", 422);
  }
  return value.toLowerCase();
}

export function validateReplay(existing: Record<string, unknown>, actor: number, operation: string, input: unknown) {
  try {
    return validateProjectionReplay(existing, actor, operation, input);
  } catch {
    throw new CustomerMasterlistHttpError("This command ID was already used for different input or another user.", 409);
  }
}

async function mappingFacts(config: DirectusConfig) {
  const [mappingResult, rates, penaltyRateBps] = await Promise.all([readMappings(config), readRates(config), readPenaltyRate(config)]);
  const mapped = mappingResult.rows.reduce<Record<string, MappingValue>>((result, row) => {
    const key = keyOf(row);
    if (key) result[key] = mappingValue(row);
    return result;
  }, {});
  const mappingTable = mappingResult.rows.length ? mappingResult.collection : null;
  const mappings = mappingTable ? mapped : configuredEnvMappings();
  return { mappingTable, mappings, rates, penaltyRateBps };
}

export async function periodCloseCapability(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView): Promise<PeriodCloseCapability> {
  const [{ mappingTable, mappings, rates, penaltyRateBps }, cglPostings, ledger] = await Promise.all([
    mappingFacts(config), probeCglPostings(config), readRemoteLedger().catch(() => null),
  ]);
  const missingMappings = REQUIRED_MAPPINGS.filter((key) => !mappings[key] || (!mappings[key].accountId && !mappings[key].code));
  let registeredCodes = new Set<string>();
  let registeredIds = new Set<number>();
  let registeredStatuses = new Map<string, string>();
  try {
    const rows = await fetchDirectusRows<{ coa_id?: unknown; gl_code?: unknown; status?: unknown }>(config, "items/chart_of_accounts?fields=coa_id,gl_code,status&limit=-1");
    registeredCodes = new Set(rows.map(row => asText(row.gl_code)?.toUpperCase()).filter((code): code is string => Boolean(code)));
    registeredIds = new Set(rows.map(row => asNumber(row.coa_id)).filter((id): id is number => id !== null));
    registeredStatuses = new Map(rows.map(row => [String(row.gl_code ?? "").toUpperCase(), String(row.status ?? "").toUpperCase()]));
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status !== 403 && status !== 404) throw error;
  }
  const invalidMappings = REQUIRED_MAPPINGS.filter((key) => {
    const mapping = mappings[key];
    if (!mapping || (mapping.accountId === null && mapping.code === null)) return false;
    const registered = mapping.accountId !== null ? registeredIds.has(mapping.accountId) : registeredCodes.has(String(mapping.code).toUpperCase());
    const mappingActive = !mapping.mappingStatus || ["ACTIVE", "APPROVED"].includes(mapping.mappingStatus.toUpperCase());
    const accountApproved = !mapping.accountStatus || mapping.accountStatus.toUpperCase() === "APPROVED";
    const chartApproved = !mapping.code || !registeredStatuses.size || registeredStatuses.get(mapping.code.toUpperCase()) === "APPROVED";
    return !registered || !mappingActive || !accountApproved || !chartApproved || !mapping.code;
  });
  const roleCanAssess = actor.isAdmin || ["FM", "AR"].includes(actor.role);
  const roleCanPost = actor.isAdmin || actor.role === "FM";
  const period = actor.businessDate.slice(0, 7);
  const closeBlockers = ledger ? periodBlockers(ledger, period) : ["The authoritative cgl_postings ledger snapshot is unavailable."];
  const latestClose = ledger ? latestArClose(ledger) : null;
  const reopenBlockers = ledger && latestClose ? periodBlockers(ledger, latestClose.period, true) : ["No active AR period close is available to reopen."];
  const assessmentBlockers: string[] = [];
  if (!rates.length) assessmentBlockers.push("No valid rows are configured in ar_ecl_rate_configs.");
  if (penaltyRateBps === null) assessmentBlockers.push("No monthly penalty rate is configured in an approved AR penalty configuration table.");
  if (!roleCanAssess) assessmentBlockers.push("AR or FM period-close permission is required to assess this period.");
  const postingBlockers: string[] = [];
  if (!mappingTable && !Object.keys(mappings).length) postingBlockers.push("No AR account mapping table is readable and FM_AR_ACCOUNT_MAPPINGS_JSON is not configured.");
  if (missingMappings.length) postingBlockers.push(`Missing approved AR account mappings: ${missingMappings.join(", ")}.`);
  if (invalidMappings.length) postingBlockers.push(`Invalid or unapproved AR account mappings: ${invalidMappings.join(", ")}.`);
  if (!cglPostings.readable || !cglPostings.hasSnapshot) postingBlockers.push(cglPostings.status === 403 ? "cgl_postings read permission is unavailable for the authenticated server actor." : "No complete cgl_postings ledger snapshot is available.");
  if (!roleCanPost) postingBlockers.push("FM period-close approval permission is required to post or reopen a period.");
  postingBlockers.push(...closeBlockers);
  const canAssess = assessmentBlockers.length === 0;
  const canPost = canAssess && roleCanPost && postingBlockers.length === 0;
  const canReopen = roleCanPost && Boolean(latestClose) && cglPostings.readable && cglPostings.hasSnapshot && Boolean(ledger) && reopenBlockers.length === 0;
  const blockers = [...assessmentBlockers, ...postingBlockers];
  return {
    canAssess,
    canPost,
    canReopen,
    reason: blockers[0] || "The remote cgl_postings period-close transaction contract is ready.",
    blockers,
    mappingTable,
    mappings: Object.fromEntries(Object.entries(mappings).map(([key, value]) => [key, { accountId: value.accountId, code: value.code }])),
    missingMappings,
    ecl: { configured: rates.length > 0, rateCount: rates.length, reason: rates.length ? "ECL rate configuration loaded." : "Configure ar_ecl_rate_configs before assessing ECL." },
    penalty: { configured: penaltyRateBps !== null, rateBps: penaltyRateBps, reason: penaltyRateBps === null ? "Configure one approved monthly penalty rate before assessing penalties." : "Monthly penalty rate loaded; each overdue invoice is assessed once for this period." },
    cglCommand: { accessible: false, status: null },
    cglPostings,
    latestClose,
    adapter: cglPostings.readable && cglPostings.hasSnapshot ? "remote" : null,
  };
}

export async function assessPeriodClose(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, rows: AgingRecord[], businessDate: string) {
  const capability = await periodCloseCapability(config, actor);
  if (!capability.canAssess) throw new CustomerMasterlistHttpError(capability.reason, 409);
  const rates = (await readRates(config));
  if (capability.penalty.rateBps === null) throw new CustomerMasterlistHttpError(capability.penalty.reason, 409);
  const penaltyRows = assessPenalties(rows, businessDate, capability.penalty.rateBps);
  const eclRows = calculateEcl(rows, rates);
  return {
    businessDate,
    penaltyRows,
    eclRows,
    totalEclCents: eclRows.reduce((total, row) => total + row.eclCents, 0),
    totalPenaltyCents: penaltyRows.reduce((total, row) => total + row.penaltyCents, 0),
    capabilities: capability,
    actor: actorView(actor),
  };
}

export async function postPeriodClose(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, rows: AgingRecord[], businessDate: string, requestedCommandId?: string) {
  const commandId = assertCommandId(requestedCommandId);
  const assessment = await assessPeriodClose(config, actor, rows, businessDate);
  const input = {
    period: businessDate.slice(0, 7), date: businessDate,
    rows: assessment.penaltyRows.map(row => ({ invoiceNo: row.invoiceNo, openAmountCents: row.openAmountCents, daysOverdue: row.daysOverdue, penaltyCents: row.penaltyCents })),
    eclRows: assessment.eclRows.map(row => ({ invoiceNo: row.invoiceNo, eclCents: row.eclCents, eclRateBps: row.eclRateBps })),
    totalEclCents: assessment.totalEclCents, totalPenaltyCents: assessment.totalPenaltyCents,
  };
  const existing = await postingForCommand(commandId);
  if (existing) return validateReplay(existing as Record<string, unknown>, actor.userId, POSTING_OPERATIONS.close, input);
  if (!assessment.capabilities.canPost) throw new CustomerMasterlistHttpError(`Period close was not posted. ${assessment.capabilities.blockers.join(" ")}`, 409);
  const current = await readRemoteLedger();
  const period = businessDate.slice(0, 7);
  const periodErrors = periodBlockers(current, period);
  if (periodErrors.length) throw new CustomerMasterlistHttpError(periodErrors.join(" "), 409);
  const mappings = Object.fromEntries(Object.entries(assessment.capabilities.mappings).map(([key, value]) => [key, { ...value }])) as Record<string, MappingValue>;
  const entry = buildArCloseEntry({ commandId, date: businessDate, journal: current.journal, mappings, totalEclCents: assessment.totalEclCents, totalPenaltyCents: assessment.totalPenaltyCents, assessment: input });
  const snapshot = snapshotWithClose({ snapshot: current, actor, commandId, businessDate, assessment, entry });
  try {
    const saved = await createPosting({ commandId, stateRevision: Number(current.posting?.stateRevision ?? Math.max(0, ...current.journal.map(row => row.no))) + 1, actor: actor.userId, operation: POSTING_OPERATIONS.close, postingDate: businessDate, input, snapshot });
    return { ok: true as const, id: String(saved.id ?? commandId), revision: Number(saved.state_revision ?? 0), replayed: Boolean(saved.replayed) };
  } catch (error) {
    throw new CustomerMasterlistHttpError(`Period close was not committed to cgl_postings: ${error instanceof Error ? error.message : String(error)}`, 503);
  }
}

export async function reopenPeriodClose(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, reason: string, requestedCommandId?: string) {
  if (!reason.trim() || reason.trim().length > 500) throw new CustomerMasterlistHttpError("A reason of up to 500 characters is required to reopen the latest period close.", 422);
  const commandId = assertCommandId(requestedCommandId);
  const current = await readRemoteLedger();
  const close = snapshotArState(current).closes.filter(row => row.status === "CLOSED").sort((a, b) => `${b.period}:${b.closedAt}`.localeCompare(`${a.period}:${a.closedAt}`))[0];
  if (!close) throw new CustomerMasterlistHttpError("No active AR period close is available to reopen.", 409);
  const input = { period: close.period, reason: reason.trim() };
  const existing = await postingForCommand(commandId);
  if (existing) return validateReplay(existing as Record<string, unknown>, actor.userId, POSTING_OPERATIONS.reopen, input);
  const capability = await periodCloseCapability(config, actor);
  if (!capability.canReopen) throw new CustomerMasterlistHttpError(`Period close was not reopened. ${[...capability.blockers, ...periodBlockers(current, close.period, true)].join(" ")}`, 409);
  const snapshot = snapshotWithReopen({ snapshot: current, actor, commandId, reason: reason.trim(), close });
  try {
    const saved = await createPosting({ commandId, stateRevision: Number(current.posting?.stateRevision ?? Math.max(0, ...current.journal.map(row => row.no))) + 1, actor: actor.userId, operation: POSTING_OPERATIONS.reopen, postingDate: actor.businessDate, input, snapshot });
    return { ok: true as const, id: String(saved.id ?? commandId), revision: Number(saved.state_revision ?? 0), replayed: Boolean(saved.replayed) };
  } catch (error) {
    throw new CustomerMasterlistHttpError(`Period close reopen was not committed to cgl_postings: ${error instanceof Error ? error.message : String(error)}`, 503);
  }
}
