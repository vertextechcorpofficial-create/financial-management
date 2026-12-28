import "server-only";

import { createHash, randomUUID } from "node:crypto";
import {
  CustomerMasterlistHttpError,
  directusRequest,
  type AuthenticatedActor,
  type DirectusConfig,
} from "../../customer-masterlist/server/directusClient";
import type { AgingRecord, WorkflowActorView } from "../../workflow-workspace/production";
import { calculateEcl, parseEclRate } from "../domain/calculation";
import { selectedPeriod } from "../domain/period";
import { assertBalancedIntegerCentavoLines as assertProjectionBalance, validateReplay as validateProjectionReplay } from "../domain/projection";
import { createPosting, getPosting } from "../../../investment-donations/server/directus-postings.mjs";
import { AR_INTERNAL_CODES, AR_MAPPING_KEYS, AR_REVENUE_MAPPING_KEYS, validateArNamespaceMappings, type ArInternalMapping } from "./ar-mappings";
import { earnedRevenueCents, validateRevenueSchedule, type RevenueSchedule } from "../domain/recognition";

const REQUIRED_MAPPINGS = AR_MAPPING_KEYS;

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
  companyId?: number;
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
  [key: string]: unknown;
};
type LedgerSnapshot = {
  journal: LedgerEntry[];
  registers: Record<string, unknown>;
  periods?: LedgerPeriod[] | Record<string, Record<string, unknown>>;
  periodEvents?: PeriodEvent[];
  auditEvents?: Array<Record<string, unknown>>;
  posting?: { stateRevision?: number; [key: string]: unknown };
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
  arMappingNamespace: "initialized" | "missing" | "partial";
  canInitializeArMappings: boolean;
};

type RawMapping = Record<string, unknown>;
type RawRate = Record<string, unknown>;

async function fetchDirectusRows<T>(config: DirectusConfig, path: string): Promise<T[]> {
  const response = await directusRequest<T[]>(config, path);
  if (!Array.isArray(response.data)) throw new CustomerMasterlistHttpError("Required period-close evidence did not return a row array.", 503);
  return response.data;
}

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

function internalArMappings(ledger: LedgerSnapshot | null) {
  const rows = ledger && Array.isArray(ledger.registers.accountMappings)
    ? ledger.registers.accountMappings as Array<Record<string, unknown>>
    : [];
  return rows.filter(row => {
    const key = String(row.id) as keyof typeof AR_INTERNAL_CODES;
    return Object.hasOwn(AR_INTERNAL_CODES, key) && row.account === AR_INTERNAL_CODES[key];
  });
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

export function assessPenalties(rows: AgingRecord[], businessDate: string, monthlyRateBps: number) {
  if (!Number.isSafeInteger(monthlyRateBps) || monthlyRateBps < 0) throw new CustomerMasterlistHttpError("A valid penalty rate in whole basis points is required.", 409);
  // A period can recognize one monthly penalty per invoice. Debit memos never enter this basis.
  return rows.map((row) => {
    const rateBps = row.penaltyRateBps ?? monthlyRateBps;
    if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10000 || !Number.isSafeInteger(row.openAmountCents) || row.openAmountCents < 0) throw new CustomerMasterlistHttpError("Invalid invoice principal or customer penalty rate.", 409);
    return {
      ...row,
      penaltyCents: row.penaltyEligible !== false && row.penaltyAssessedPeriod !== businessDate.slice(0, 7) && row.daysOverdue > 0 && row.openAmountCents > 0
        ? Number((BigInt(row.openAmountCents) * BigInt(rateBps) + 5000n) / 10000n)
        : 0,
      assessedAt: businessDate,
    };
  });
}

async function readMappings(config: DirectusConfig) {
  try {
    return { collection: "ar_account_mappings", rows: await fetchDirectusRows<RawMapping>(config, "items/ar_account_mappings?fields=*&limit=-1") };
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status !== 403 && status !== 404) throw error;
  }
  return { collection: null, rows: [] as RawMapping[] };
}

async function readRates(config: DirectusConfig, asOfDate: string, companyId?: number | null): Promise<EclRate[]> {
  try {
    const rows = await fetchDirectusRows<RawRate>(config, "items/ar_ecl_rate_configs?fields=*&limit=-1");
    return rows.filter(row => (!companyId || !row.company_id || Number(row.company_id) === companyId)
      && (!row.status || ["ACTIVE", "APPROVED"].includes(String(row.status).toUpperCase()))
      && (!row.effective_from || String(row.effective_from).slice(0, 10) <= asOfDate)
      && (!row.effective_to || String(row.effective_to).slice(0, 10) >= asOfDate))
      .map(parseEclRate).filter((row): row is EclRate => row !== null);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 403 || status === 404) return [];
    throw error;
  }
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return (value as T) ?? fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function snapshotArState(snapshot: LedgerSnapshot): ArPeriodCloseState {
  const raw = snapshot.arPeriodClose ?? snapshot.registers.arPeriodClose;
  const state = parseJson<Partial<ArPeriodCloseState>>(raw, {});
  return {
    ...state,
    closes: Array.isArray(state.closes) ? state.closes as ArCloseRecord[] : [],
    balances: Array.isArray(state.balances) ? state.balances as Array<Record<string, unknown>> : [],
    checks: Array.isArray(state.checks) ? state.checks as Array<Record<string, unknown>> : [],
    events: Array.isArray(state.events) ? state.events as ArCloseEvent[] : [],
  };
}

function latestArClose(snapshot: LedgerSnapshot, companyId?: number | null) {
  const state = snapshotArState(snapshot);
  const records = state.closes.filter(row => row.status.toUpperCase() === "CLOSED" && (!companyId || row.companyId === companyId));
  const row = records.sort((a, b) => `${b.period}:${b.closedAt}`.localeCompare(`${a.period}:${a.closedAt}`))[0];
  return row ? {
    id: row.id,
    status: row.status,
    period: row.period,
    closedThrough: row.businessDate,
  } : null;
}

async function readRemoteLedger(config: DirectusConfig): Promise<LedgerSnapshot> {
  if (process.env.CGL_MYSQL_URL?.trim()) {
    throw new CustomerMasterlistHttpError("The AR period-close command requires the remote cgl_postings projection; local CGL mode is not used.", 503);
  }
  try {
    const rows = await fetchDirectusRows<Record<string, unknown>>(config, "items/cgl_postings?fields=*&sort=-state_revision&limit=1");
    const current = parseJson<LedgerSnapshot | null>(rows[0]?.snapshot, null);
    if (!current || !Array.isArray(current.journal) || !current.registers || typeof current.registers !== "object" || Array.isArray(current.registers)) {
      throw new Error("The current cgl_postings snapshot is incomplete.");
    }
    if (rows[0]?.status !== "posted" || !Number.isSafeInteger(Number(rows[0].state_revision))) throw new Error("Latest ledger projection is not committed or has an invalid revision.");
    const row = rows[0];
    return { ...current, posting: { ...current.posting, id: row.id, commandId: row.command_id, stateRevision: Number(row.state_revision), actor: row.actor, operation: row.operation, hash: row.payload_hash, date: row.posting_date, status: row.status, createdAt: row.created_at } };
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
  const raw = snapshot.periods ?? snapshot.registers.periods;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, Record<string, unknown>>).map(([month, row]) => ({
    ...row,
    month_start: String(row.month_start ?? `${month}-01`),
    closed_at: typeof (row.closed_at ?? row.closedAt) === "string" ? String(row.closed_at ?? row.closedAt) : null,
  }));
}

function closedMonths(snapshot: LedgerSnapshot): Set<string> {
  const closed = new Set(periodRows(snapshot)
    .filter(row => row.closed_at ?? row.closedAt)
    .map(row => String(row.month_start).slice(0, 7)));
  const registered = snapshot.registers.periods;
  if (registered && typeof registered === "object" && !Array.isArray(registered)) {
    for (const [month, value] of Object.entries(registered)) {
      if (value && typeof value === "object" && ((value as LedgerPeriod).closed_at ?? (value as LedgerPeriod).closedAt)) closed.add(month.slice(0, 7));
    }
  }
  return closed;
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
    add(accountCode(mappings, "AR_ECL_EXPENSE"), Math.max(totalEclCents, 0), Math.max(-totalEclCents, 0), "AR_ECL");
    add(accountCode(mappings, "AR_ECL_ALLOWANCE"), Math.max(-totalEclCents, 0), Math.max(totalEclCents, 0), "AR_ECL");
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
  const current = { ...(periods[index] ?? { month_start: `${month}-01` }), closed_at: closedAt, closedAt };
  if (index < 0) periods.push(current); else periods[index] = current;
  const registered = typeof snapshot.registers.periods === "object" && snapshot.registers.periods !== null && !Array.isArray(snapshot.registers.periods)
    ? { ...(snapshot.registers.periods as Record<string, unknown>) }
    : {};
  const old = (registered[month] && typeof registered[month] === "object" ? registered[month] : {}) as Record<string, unknown>;
  registered[month] = { ...old, closedAt, closed_at: closedAt };
  return { periods: snapshot.periods && !Array.isArray(snapshot.periods) ? Object.fromEntries(periods.map(row => [row.month_start.slice(0, 7), row])) : periods, registered };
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
    companyId: actor.companyId ?? undefined,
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
    ...state,
    closes: [...state.closes, record],
    balances: [...state.balances, ...assessment.penaltyRows.map(row => ({ period, invoiceNo: row.invoiceNo, openAmountCents: row.openAmountCents, penaltyCents: row.penaltyCents, eclCents: assessment.eclRows.find(item => item.invoiceNo === row.invoiceNo)?.eclCents ?? 0 }))],
    checks: [...state.checks, { period, commandId, totalEclCents: assessment.totalEclCents, totalPenaltyCents: assessment.totalPenaltyCents, occurredAt }],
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

export async function ledgerCloseChecks(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, cutoff: string) {
  const ledger = await readRemoteLedger(config).catch(() => null);
  let unbalanced = 0;
  if (ledger) for (const entry of ledger.journal.filter(entry => entry.date <= cutoff)) {
    try { assertBalancedIntegerCentavoLines(entry.lines); } catch { unbalanced++; }
  }
  const recognition = ledger ? await recognitionFacts(config, actor, ledger, cutoff).catch(error => ({ blockers: [error instanceof Error ? error.message : "Recognition evidence unavailable."], dueCents: 0 })) : null;
  const revenueCheck = { key: "revenue", label: "Revenue recognition", status: !recognition || recognition.blockers.length ? "unknown" as const : recognition.dueCents ? "blocked" as const : "passed" as const, detail: !recognition ? "Authoritative recognition ledger unavailable." : recognition.blockers.length ? `Recognition cannot be certified: ${recognition.blockers.join(" ")}` : `${recognition.dueCents} centavos remain to be recognized through ${cutoff}; obligation coverage and deferred balance reconciled.` };
  return [
    { key: "ledger", label: "Balanced ledger", status: !ledger ? "unknown" as const : unbalanced ? "blocked" as const : "passed" as const, detail: !ledger ? "Authoritative ledger unavailable." : `${unbalanced} unbalanced journal entry/entries through the cutoff.` },
    revenueCheck,
  ];
}

async function recognitionFacts(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, ledger: LedgerSnapshot, cutoff: string) {
  if (!actor.companyId) throw new CustomerMasterlistHttpError("A company-scoped actor is required for revenue recognition.", 409);
  const [{ mappings }, subscriptions, invoices, customers, chart] = await Promise.all([
    mappingFacts(config, cutoff, actor.companyId),
    fetchDirectusRows<Record<string, unknown>>(config, "items/ar_subscriptions?fields=id,company_id,start_date&limit=-1"),
    fetchDirectusRows<Record<string, unknown>>(config, "items/sales_invoice?fields=invoice_id,invoice_type,customer_code,invoice_date&limit=-1"),
    fetchDirectusRows<Record<string, unknown>>(config, `items/customer?fields=customer_code,company_code&filter[company_code][_eq]=${actor.companyId}&limit=-1`),
    fetchDirectusRows<Record<string, unknown>>(config, "items/chart_of_accounts?fields=coa_id,gl_code,status&limit=-1"),
  ]);
  const registered = internalArMappings(ledger);
  const schedules = (ledger.registers.arRevenueSchedules ?? []) as RevenueSchedule[];
  if (!Array.isArray(schedules)) throw new Error("Revenue schedules are malformed.");
  const relevant = schedules.filter(row => row.companyId === actor.companyId);
  const blockers: string[] = [];
  const customerCodes = new Set(customers.map(row => String(row.customer_code)));
  const obligations = [
    ...subscriptions.filter(row => Number(row.company_id) === actor.companyId).map(row => ({ kind: "subscription", id: String(row.id), startsAt: String(row.start_date || "") })),
    ...invoices.filter(row => customerCodes.has(String(row.customer_code)) && /SERVICE/i.test(String(row.invoice_type))).map(row => ({ kind: "service", id: String(row.invoice_id), startsAt: String(row.invoice_date || "").slice(0, 10) })),
  ];
  const requiredRevenueMappings = ["AR_DEFERRED_REVENUE", ...(relevant.some(row => row.obligationKind === "subscription") || obligations.some(row => row.kind === "subscription" && row.startsAt <= cutoff) ? ["AR_SUBSCRIPTION_REVENUE"] : []), ...(relevant.some(row => row.obligationKind === "service") || obligations.some(row => row.kind === "service" && row.startsAt <= cutoff) ? ["AR_SERVICE_REVENUE"] : [])];
  for (const key of requiredRevenueMappings) {
    if (registered.filter(row => row.id === key && row.coaCode === mappings[key]?.code).length !== 1) throw new Error(`Verified ${key} namespace mapping is required.`);
    const mapping = mappings[key];
    if (!mapping.mappingStatus || !["ACTIVE", "APPROVED"].includes(mapping.mappingStatus.toUpperCase()) || chart.filter(row => Number(row.coa_id) === mapping.accountId && row.gl_code === mapping.code && String(row.status).toUpperCase() === "APPROVED").length !== 1) throw new Error(`Approved exact chart mapping ${key} is required.`);
  }
  const deferred = AR_INTERNAL_CODES.AR_DEFERRED_REVENUE;
  const netCredit = (entry: LedgerEntry) => entry.lines.filter(line => line.acct === deferred).reduce((sum, line) => sum + Math.round((line.cr - line.dr) * 100), 0);
  for (const obligation of obligations) if ((!obligation.startsAt || obligation.startsAt <= cutoff) && !relevant.some(row => row.obligationKind === obligation.kind && row.obligationId === obligation.id)) blockers.push(`No funded recognition schedule covers ${obligation.kind} ${obligation.id}, regardless of its current status.`);
  const ids = new Set<string>();
  const due = relevant.map(schedule => {
    validateRevenueSchedule(schedule);
    if (ids.has(schedule.id)) throw new Error("Duplicate revenue schedule ID.");
    ids.add(schedule.id);
    if (!obligations.some(row => row.kind === schedule.obligationKind && row.id === schedule.obligationId)) throw new Error(`Schedule ${schedule.id} has no verified obligation at this cutoff.`);
    const source = ledger.journal.find(entry => entry.id === schedule.sourceEntryId);
    if (!source || Number(source.data.companyId) !== actor.companyId || String(source.data[schedule.obligationKind === "subscription" ? "subscriptionId" : "invoiceId"]) !== schedule.obligationId || source.date > schedule.startDate || netCredit(source) <= 0 || source.reversedBy) throw new Error(`Schedule ${schedule.id} has no verified company-scoped deferred funding journal linked to this obligation.`);
    assertBalancedIntegerCentavoLines(source.lines);
    const revenueAccount = schedule.obligationKind === "subscription" ? AR_INTERNAL_CODES.AR_SUBSCRIPTION_REVENUE : AR_INTERNAL_CODES.AR_SERVICE_REVENUE;
    const recognitions = ledger.journal.filter(entry => entry.data.revenueScheduleId === schedule.id);
    if (recognitions.some(entry => entry.date > cutoff)) blockers.push(`Schedule ${schedule.id} has later recognition postings; backdated recognition is unsafe.`);
    let recognizedCents = 0;
    for (const entry of recognitions) {
      assertBalancedIntegerCentavoLines(entry.lines);
      const amount = -netCredit(entry);
      if (amount < 0 || entry.lines.some(line => ![deferred, revenueAccount].includes(line.acct)) || entry.lines.filter(line => line.acct === revenueAccount).reduce((sum, line) => sum + Math.round((line.cr - line.dr) * 100), 0) !== amount) throw new Error(`Schedule ${schedule.id} has invalid recognition journals.`);
      if (entry.date <= cutoff) recognizedCents += amount;
    }
    const earnedCents = earnedRevenueCents(schedule, cutoff);
    if (recognizedCents > earnedCents) blockers.push(`Schedule ${schedule.id} is over-recognized at the cutoff.`);
    return { schedule, earnedCents, recognizedCents, dueCents: Math.max(0, earnedCents - recognizedCents), revenueAccount };
  });
  const funding = ledger.journal.filter(entry => entry.date <= cutoff && netCredit(entry) > 0);
  for (const entry of funding) {
    const assigned = schedules.filter(row => row.sourceEntryId === entry.id).reduce((sum, row) => sum + row.amountCents, 0);
    if (Number(entry.data.companyId) !== actor.companyId || assigned !== netCredit(entry)) blockers.push(`Deferred funding ${entry.id} is not fully allocated to verified obligations for this company.`);
  }
  const balance = ledger.journal.filter(entry => entry.date <= cutoff).reduce((sum, entry) => sum + netCredit(entry), 0);
  const remaining = due.filter(row => ledger.journal.find(entry => entry.id === row.schedule.sourceEntryId)!.date <= cutoff).reduce((sum, row) => sum + row.schedule.amountCents - row.recognizedCents, 0);
  if (balance !== remaining) blockers.push("Deferred revenue ledger and funded schedule balances do not reconcile.");
  return { blockers, due, dueCents: due.reduce((sum, row) => sum + row.dueCents, 0) };
}

export async function saveRevenueSchedule(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, value: RevenueSchedule, requestedCommandId?: string) {
  if (!actor.isAdmin && actor.role !== "FM") throw new CustomerMasterlistHttpError("FM authorization is required for a funded revenue schedule.", 403);
  const commandId = assertCommandId(requestedCommandId);
  const schedule = { ...value, id: commandId, companyId: actor.companyId! };
  try { validateRevenueSchedule(schedule); } catch (error) { throw new CustomerMasterlistHttpError(error instanceof Error ? error.message : "Invalid revenue schedule.", 422); }
  const existing = await postingForCommand(commandId);
  if (existing) return validateReplay(existing as Record<string, unknown>, actor.userId, "ar-revenue-schedule", schedule);
  const current = await readRemoteLedger(config);
  const schedules = current.registers.arRevenueSchedules ?? [];
  if (!Array.isArray(schedules)) throw new CustomerMasterlistHttpError("Revenue schedule register is malformed.", 409);
  const snapshot = { ...current, registers: { ...current.registers, arRevenueSchedules: [...schedules, schedule] } };
  // Incomplete coverage may be resolved by later schedules, but each new
  // schedule must have real funding and an existing obligation immediately.
  await recognitionFacts(config, actor, snapshot, schedule.endDate).catch(error => { throw new CustomerMasterlistHttpError(error instanceof Error ? error.message : "Revenue schedule evidence could not be verified.", 409); });
  const source = current.journal.find(entry => entry.id === schedule.sourceEntryId)!;
  const funding = source.lines.filter(line => line.acct === AR_INTERNAL_CODES.AR_DEFERRED_REVENUE).reduce((sum, line) => sum + Math.round((line.cr - line.dr) * 100), 0);
  const allocated = (snapshot.registers.arRevenueSchedules as RevenueSchedule[]).filter(row => row.sourceEntryId === source.id).reduce((sum, row) => sum + row.amountCents, 0);
  if (allocated > funding) throw new CustomerMasterlistHttpError("Schedule allocations exceed the source deferred-revenue funding.", 409);
  snapshot.auditEvents = [...(current.auditEvents ?? []), { id: auditId(current.auditEvents ?? []), actor: actor.userId, commandId, action: "ar_revenue_schedule", after_state: schedule, occurred_at: new Date().toISOString() }];
  return createPosting({ commandId, stateRevision: Number(current.posting?.stateRevision) + 1, actor: actor.userId, operation: "ar-revenue-schedule", postingDate: actor.businessDate, input: schedule, snapshot });
}

export async function readRevenueRecognition(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, cutoff: string) {
  const current = await readRemoteLedger(config);
  const schedules = Array.isArray(current.registers.arRevenueSchedules) ? (current.registers.arRevenueSchedules as RevenueSchedule[]).filter(row => row.companyId === actor.companyId) : [];
  const facts = await recognitionFacts(config, actor, current, cutoff).catch(error => ({ blockers: [error instanceof Error ? error.message : "Recognition evidence unavailable."], dueCents: 0 }));
  return { schedules, dueCents: facts.dueCents, blockers: facts.blockers, canManage: actor.isAdmin || actor.role === "FM" };
}

export async function recognizePeriodRevenue(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, businessDate: string, requestedCommandId?: string) {
  if (!actor.isAdmin && actor.role !== "FM") throw new CustomerMasterlistHttpError("FM authorization is required to post revenue recognition.", 403);
  const commandId = assertCommandId(requestedCommandId);
  const input = { date: businessDate, companyId: actor.companyId };
  const existing = await postingForCommand(commandId);
  if (existing) return validateReplay(existing as Record<string, unknown>, actor.userId, "ar-revenue-recognition", input);
  if (selectedPeriod(businessDate.slice(0, 7), actor.businessDate).asOfDate !== businessDate) throw new CustomerMasterlistHttpError("Recognition date must equal the selected period cutoff.", 422);
  const current = await readRemoteLedger(config);
  if (closedMonths(current).has(businessDate.slice(0, 7)) || [...closedMonths(current)].some(month => month > businessDate.slice(0, 7))) throw new CustomerMasterlistHttpError("Reopen closed periods before recognizing revenue at this cutoff.", 409);
  const facts = await recognitionFacts(config, actor, current, businessDate).catch(error => { throw new CustomerMasterlistHttpError(error instanceof Error ? error.message : "Revenue recognition evidence unavailable.", 409); });
  if (facts.blockers.length) throw new CustomerMasterlistHttpError(facts.blockers.join(" "), 409);
  const entries = facts.due.filter(row => row.dueCents > 0).map((row, index): LedgerEntry => ({
    id: `${commandId}:revenue:${index}`, no: nextNumber(current.journal) + index, date: businessDate, type: "ar-revenue-recognition", memo: `Daily revenue recognition through ${businessDate}`,
    lines: [{ acct: AR_INTERNAL_CODES.AR_DEFERRED_REVENUE, dr: row.dueCents / 100, cr: 0, tag: "AR_REVENUE" }, { acct: row.revenueAccount, dr: 0, cr: row.dueCents / 100, tag: "AR_REVENUE" }],
    data: { commandId, companyId: actor.companyId, revenueScheduleId: row.schedule.id, throughDate: businessDate },
  }));
  entries.forEach(entry => assertBalancedIntegerCentavoLines(entry.lines));
  const snapshot = { ...current, journal: [...current.journal, ...entries], auditEvents: [...(current.auditEvents ?? []), { id: auditId(current.auditEvents ?? []), actor: actor.userId, commandId, action: "ar_revenue_recognition", after_state: entries, occurred_at: new Date().toISOString() }] };
  return createPosting({ commandId, stateRevision: Number(current.posting?.stateRevision) + 1, actor: actor.userId, operation: "ar-revenue-recognition", postingDate: businessDate, input, snapshot });
}

export type ArWriteoff = {
  id: string;
  company_id: number;
  invoice_no: string;
  principal_cents: number;
  status: string;
  evidence: unknown;
  recommended_by: number;
  reviewed_by?: number;
  approved_by?: number;
  [key: string]: unknown;
};

export async function readWriteoffs(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, snapshot?: LedgerSnapshot) {
  const current = snapshot ?? await readRemoteLedger(config);
  const source = await fetchDirectusRows<ArWriteoff>(config, "items/ar_bad_debt_writeoffs?fields=*&limit=-1");
  const overlay = current.registers.arBadDebtWriteoffs ?? [];
  if (!Array.isArray(overlay)) throw new CustomerMasterlistHttpError("The authoritative write-off register is malformed.", 503);
  return [...new Map([...source, ...overlay as ArWriteoff[]].map(row => [row.id, row])).values()].filter(row => row.company_id === actor.companyId);
}

export async function transitionWriteoff(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, action: "recommend" | "review" | "approve" | "reject", requestId: string, reason: string, currentAging: AgingRecord[], requestedCommandId?: string) {
  if (!actor.companyId) throw new CustomerMasterlistHttpError("A company-scoped actor is required.", 409);
  const allowed = action === "recommend" ? actor.role === "AR" : action === "review" ? actor.role === "FM" : action === "approve" ? actor.role === "GM" : ["FM", "GM"].includes(actor.role);
  if (!allowed && !actor.isAdmin) throw new CustomerMasterlistHttpError("The required AR, FM or GM stage authorization is missing.", 403);
  if (!reason.trim() || reason.trim().length > 500) throw new CustomerMasterlistHttpError("Evidence or a decision reason of up to 500 characters is required.", 422);
  const commandId = assertCommandId(requestedCommandId);
  const input = { action, requestId, reason: reason.trim(), companyId: actor.companyId };
  const existing = await postingForCommand(commandId);
  if (existing) return validateReplay(existing as Record<string, unknown>, actor.userId, "ar-writeoff-stage", input);
  const current = await readRemoteLedger(config);
  const requests = await readWriteoffs(config, actor, current);
  let record: ArWriteoff;
  const now = new Date().toISOString();
  if (action === "recommend") {
    const invoices = currentAging.filter(row => row.invoiceNo === requestId && row.daysOverdue > 90 && row.openAmountCents > 0 && row.penaltyEligible !== false);
    if (invoices.length !== 1) throw new CustomerMasterlistHttpError("Exactly one current, open invoice over 90 days overdue is required.", 409);
    if (requests.some(row => (row.invoice_no === requestId || Number(row.invoice_id) === invoices[0].invoiceId) && !["REJECTED", "CANCELLED"].includes(row.status.toUpperCase()))) throw new CustomerMasterlistHttpError("This invoice already has an active write-off request.", 409);
    record = { id: commandId, company_id: actor.companyId, invoice_id: invoices[0].invoiceId, customer_id: invoices[0].customerId, invoice_no: requestId, principal_cents: invoices[0].openAmountCents, penalty_cents: 0, days_overdue: invoices[0].daysOverdue, status: "RECOMMENDED", evidence: { reason: input.reason, aging: invoices[0] }, recommended_by: actor.userId, recommended_at: now, created_at: now };
  } else {
    const prior = requests.find(row => row.id === requestId);
    if (!prior) throw new CustomerMasterlistHttpError("The company-scoped write-off request does not exist.", 404);
    const status = prior.status.toUpperCase();
    if (action === "review" && status !== "RECOMMENDED" || action === "approve" && status !== "FM_REVIEWED" || action === "reject" && !["RECOMMENDED", "FM_REVIEWED"].includes(status)) throw new CustomerMasterlistHttpError("The write-off is not at the required approval stage.", 409);
    if (Number(prior.recommended_by) === actor.userId || action === "approve" && Number(prior.reviewed_by) === actor.userId) throw new CustomerMasterlistHttpError("Recommendation, FM review and GM approval require separate actors.", 403);
    if (action !== "reject") {
      const basis = currentAging.filter(row => prior.invoice_id ? row.invoiceId === Number(prior.invoice_id) : row.invoiceNo === prior.invoice_no);
      if (basis.length !== 1 || basis[0].daysOverdue <= 90 || basis[0].openAmountCents !== Number(prior.principal_cents)) throw new CustomerMasterlistHttpError("The current receivable no longer matches the recommended write-off. Reconcile and submit a fresh recommendation.", 409);
    }
    record = { ...prior, status: action === "review" ? "FM_REVIEWED" : action === "approve" ? "APPROVED" : "REJECTED", updated_at: now,
      ...(action === "review" ? { reviewed_by: actor.userId, reviewed_at: now } : action === "approve" ? { approved_by: actor.userId, approved_at: now } : { rejection_reason: input.reason }),
      decision_reason: input.reason };
  }
  const overlay = current.registers.arBadDebtWriteoffs as ArWriteoff[] | undefined ?? [];
  const snapshot = { ...current, registers: { ...current.registers, arBadDebtWriteoffs: [...overlay.filter(row => row.id !== record.id), record] }, auditEvents: [...(current.auditEvents ?? []), { id: auditId(current.auditEvents ?? []), actor: actor.userId, commandId, action: `ar_writeoff_${action}`, before_state: requests.find(row => row.id === requestId) ?? null, after_state: record, occurred_at: now }] };
  return createPosting({ commandId, stateRevision: Number(current.posting?.stateRevision) + 1, actor: actor.userId, operation: "ar-writeoff-stage", postingDate: actor.businessDate, input, snapshot });
}

async function mappingFacts(config: DirectusConfig, asOfDate: string, companyId?: number | null) {
  const [mappingResult, rates] = await Promise.all([readMappings(config), readRates(config, asOfDate, companyId)]);
  const penaltyRateBps = 200;
  const mapped = mappingResult.rows.filter(row => !companyId || Number(row.company_id) === companyId).reduce<Record<string, MappingValue>>((result, row) => {
    const key = keyOf(row);
    if (key && result[key]) throw new CustomerMasterlistHttpError(`Duplicate company-scoped AR mapping ${key}.`, 409);
    if (key) result[key] = mappingValue(row);
    return result;
  }, {});
  const mappingTable = mappingResult.rows.length ? mappingResult.collection : null;
  const mappings = mappingTable ? mapped : configuredEnvMappings();
  const codesByAccount = new Map<string, string>();
  for (const key of REQUIRED_MAPPINGS) {
    const code = mappings[key]?.code;
    if (!code) continue;
    const account = AR_INTERNAL_CODES[key];
    if (codesByAccount.has(account) && codesByAccount.get(account) !== code) throw new CustomerMasterlistHttpError(`AR account ${account} has conflicting approved chart mappings.`, 409);
    codesByAccount.set(account, code);
  }
  return { mappingTable, mappings, rates, penaltyRateBps };
}

export async function periodCloseCapability(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, requestedPeriod?: string): Promise<PeriodCloseCapability> {
  const { period, asOfDate } = selectedPeriod(requestedPeriod, actor.businessDate);
  const [{ mappingTable, mappings, rates, penaltyRateBps }, cglPostings, ledger] = await Promise.all([
    mappingFacts(config, asOfDate, actor.companyId), probeCglPostings(config), readRemoteLedger(config).catch(() => null),
  ]);
  const missingMappings = REQUIRED_MAPPINGS.filter((key) => !mappings[key] || (!mappings[key].accountId && !mappings[key].code));
  let registeredCodes = new Set<string>();
  let registeredIds = new Set<number>();
  let registeredStatuses = new Map<string, string>();
  let registeredAccountCodes = new Map<number, string>();
  try {
    const rows = await fetchDirectusRows<{ coa_id?: unknown; gl_code?: unknown; status?: unknown }>(config, "items/chart_of_accounts?fields=coa_id,gl_code,status&limit=-1");
    registeredCodes = new Set(rows.map(row => asText(row.gl_code)?.toUpperCase()).filter((code): code is string => Boolean(code)));
    registeredIds = new Set(rows.map(row => asNumber(row.coa_id)).filter((id): id is number => id !== null));
    registeredStatuses = new Map(rows.map(row => [String(row.gl_code ?? "").toUpperCase(), String(row.status ?? "").toUpperCase()]));
    registeredAccountCodes = new Map(rows.map(row => [Number(row.coa_id), String(row.gl_code ?? "").toUpperCase()]));
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status !== 403 && status !== 404) throw error;
  }
  const invalidMappings = REQUIRED_MAPPINGS.filter((key) => {
    const mapping = mappings[key];
    if (!mapping || (mapping.accountId === null && mapping.code === null)) return false;
    const registered = mapping.accountId !== null ? registeredIds.has(mapping.accountId) && registeredAccountCodes.get(mapping.accountId) === mapping.code?.toUpperCase() : registeredCodes.has(String(mapping.code).toUpperCase());
    const mappingActive = Boolean(mapping.mappingStatus && ["ACTIVE", "APPROVED"].includes(mapping.mappingStatus.toUpperCase()));
    const accountApproved = !mapping.accountStatus || mapping.accountStatus.toUpperCase() === "APPROVED";
    const chartApproved = !mapping.code || !registeredStatuses.size || registeredStatuses.get(mapping.code.toUpperCase()) === "APPROVED";
    return !registered || !mappingActive || !accountApproved || !chartApproved || !mapping.code;
  });
  const roleCanAssess = actor.isAdmin || ["FM", "AR"].includes(actor.role);
  const roleCanPost = actor.isAdmin || actor.role === "FM";
  const closeBlockers = ledger ? periodBlockers(ledger, period) : ["The authoritative cgl_postings ledger snapshot is unavailable."];
  const latestClose = ledger ? latestArClose(ledger, actor.companyId) : null;
  const arInternal = internalArMappings(ledger).filter(row => AR_MAPPING_KEYS.includes(String(row.id) as typeof AR_MAPPING_KEYS[number]));
  const arMappingNamespace = arInternal.length === REQUIRED_MAPPINGS.length ? "initialized" : arInternal.length ? "partial" : "missing";
  const assessmentBlockers: string[] = [];
  if (!actor.companyId) assessmentBlockers.push("A company-scoped actor is required for period close and ECL.");
  try { calculateEcl([], rates); } catch (error) { assessmentBlockers.push(error instanceof Error ? error.message : "Invalid ECL rate policy."); }
  if (penaltyRateBps === null) assessmentBlockers.push("No monthly penalty rate is configured in an approved AR penalty configuration table.");
  if (!roleCanAssess) assessmentBlockers.push("AR or FM period-close permission is required to assess this period.");
  const postingBlockers: string[] = [];
  if (ledger) {
    const internal = Array.isArray(ledger.registers.accountMappings) ? ledger.registers.accountMappings as Array<Record<string, unknown>> : [];
    for (const key of REQUIRED_MAPPINGS) {
      const code = mappings[key]?.code;
      const matches = internal.filter(row => row.id === key && row.account === AR_INTERNAL_CODES[key] && row.coaCode === code);
      if (matches.some(row => row.companyId !== undefined && Number(row.companyId) !== actor.companyId)) postingBlockers.push(`AR internal mapping ${key} belongs to another company.`);
      if (code && matches.length !== 1) postingBlockers.push(`AR internal mapping ${key} is missing or does not match its approved chart code.`);
      if (matches.length === 1) mappings[key] = { ...mappings[key], code: String(matches[0].account) };
    }
  }
  if (!mappingTable && !Object.keys(mappings).length) postingBlockers.push("No AR account mapping table is readable and FM_AR_ACCOUNT_MAPPINGS_JSON is not configured.");
  if (missingMappings.length) postingBlockers.push(`Missing approved AR account mappings: ${missingMappings.join(", ")}.`);
  if (invalidMappings.length) postingBlockers.push(`Invalid or unapproved AR account mappings: ${invalidMappings.join(", ")}.`);
  if (!cglPostings.readable || !cglPostings.hasSnapshot) postingBlockers.push(cglPostings.status === 403 ? "cgl_postings read permission is unavailable for the authenticated server actor." : "No complete cgl_postings ledger snapshot is available.");
  if (!roleCanPost) postingBlockers.push("FM period-close approval permission is required to post or reopen a period.");
  postingBlockers.push(...closeBlockers);
  const canAssess = assessmentBlockers.length === 0;
  const canPost = canAssess && roleCanPost && postingBlockers.length === 0;
  const canReopen = Boolean(roleCanPost && ledger && latestClose && periodBlockers(ledger, latestClose.period, true).length === 0);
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
    arMappingNamespace,
    canInitializeArMappings: (actor.isAdmin || actor.role === "FM") && (arMappingNamespace !== "initialized" || AR_REVENUE_MAPPING_KEYS.some(key => mappings[key]?.code && !internalArMappings(ledger).some(row => row.id === key))) && Boolean(mappingTable) && missingMappings.length === 0 && invalidMappings.length === 0,
  };
}

export async function initializeArLedgerMappings(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, commandId: string) {
  if (!actor.isAdmin && actor.role !== "FM") throw new CustomerMasterlistHttpError("Admin or FM authorization is required to initialize AR ledger mappings.", 403);
  if (!actor.companyId) throw new CustomerMasterlistHttpError("A company-scoped actor is required to initialize AR mappings.", 409);
  commandId = assertCommandId(commandId);
  const input = { entity: "accountMappings", operation: "upsert", namespace: "AR", companyId: actor.companyId };
  const existingPosting = await postingForCommand(commandId);
  if (existingPosting) return validateProjectionReplay(existingPosting as Record<string, unknown>, actor.userId, "ar-account-mappings", input);
  const ledger = await readRemoteLedger(config);
  const existing = Array.isArray(ledger.registers.accountMappings) ? ledger.registers.accountMappings as Array<Record<string, unknown>> : [];
  const source = await readMappings(config);
  const sourceRows = source.rows.filter(row => Number(row.company_id) === actor.companyId);
  const sourceByKey = new Map(sourceRows.map(row => [keyOf(row), row]));
  const chart = await fetchDirectusRows<{ coa_id: number; gl_code: string; status: string }>(config, "items/chart_of_accounts?fields=coa_id,gl_code,status&limit=-1");
  const rows = [...REQUIRED_MAPPINGS, ...AR_REVENUE_MAPPING_KEYS.filter(key => sourceByKey.has(key))].map(key => {
    if (sourceRows.filter(row => keyOf(row) === key).length !== 1) throw new CustomerMasterlistHttpError(`AR mapping ${key} must have exactly one applicable approved configuration.`, 409);
    const sourceRow = sourceByKey.get(key);
    const code = asText(sourceRow?.gl_code ?? sourceRow?.account_code ?? sourceRow?.code ?? sourceRow?.account);
    if (!code) throw new CustomerMasterlistHttpError(`Approved AR chart mapping ${key} is unavailable.`, 409);
    const mappingStatus = asText(sourceRow?.status ?? sourceRow?.mapping_status)?.toUpperCase();
    const accountStatus = asText(sourceRow?.account_status ?? sourceRow?.coa_status)?.toUpperCase();
    if ((mappingStatus && !["ACTIVE", "APPROVED"].includes(mappingStatus)) || (accountStatus && accountStatus !== "APPROVED")) {
      throw new CustomerMasterlistHttpError(`AR chart mapping ${key} is not active and approved.`, 409);
    }
    const matches = chart.filter(row => row.gl_code === code && Number(row.coa_id) === Number(sourceRow?.coa_id ?? sourceRow?.account_id) && row.status.toUpperCase() === "APPROVED");
    if (matches.length !== 1 || !mappingStatus) throw new CustomerMasterlistHttpError(`AR mapping ${key} does not reference an exact approved chart account.`, 409);
    return { id: key, account: AR_INTERNAL_CODES[key], coaCode: code, companyId: actor.companyId, description: `AR internal namespace for ${key}` };
  }) as ArInternalMapping[];
  validateArNamespaceMappings(rows, existing);
  for (const row of rows) {
    const prior = existing.filter(item => item.id === row.id);
    if (prior.length > 1 || prior.some(item => item.account !== row.account || item.coaCode !== row.coaCode || item.companyId !== undefined && item.companyId !== actor.companyId)) throw new CustomerMasterlistHttpError(`Existing AR mapping ${row.id} conflicts with the approved configuration.`, 409);
  }
  const additions = rows.filter(row => !existing.some(item => item.id === row.id));
  if (!additions.length) throw new CustomerMasterlistHttpError("AR ledger mappings already exist. Refresh before retrying.", 409);
  const revision = Number((ledger.registers.masterRevisions as Record<string, unknown> | undefined)?.accountMappings ?? 0);
  const event = {
    id: commandId,
    actor: actor.userId,
    action: "ar_account_mappings",
    entity: "accountMappings",
    revision: revision + 1,
    commandId,
    entity_id: "accountMappings",
    after_state: rows,
    before_state: existing,
    occurred_at: new Date().toISOString(),
  };
  const snapshot = {
    ...ledger,
    posting: { ...(ledger.posting || {}), commandId, stateRevision: Number(ledger.posting?.stateRevision ?? Math.max(0, ...ledger.journal.map(entry => entry.no))) + 1 },
    registers: {
      ...ledger.registers,
      accountMappings: [...existing, ...additions],
      masterRevisions: { ...(ledger.registers.masterRevisions || {}), accountMappings: revision + 1 },
    },
    masterEvents: [...(Array.isArray(ledger.masterEvents) ? ledger.masterEvents : []), event],
  };
  try {
    const saved = await createPosting({ commandId, stateRevision: Number(snapshot.posting.stateRevision), actor: actor.userId, operation: "ar-account-mappings", postingDate: actor.businessDate, input, snapshot });
    return { ok: true as const, id: String(saved.id ?? commandId), revision: Number(saved.state_revision ?? snapshot.posting.stateRevision), replayed: Boolean(saved.replayed) };
  } catch (error) {
    throw new CustomerMasterlistHttpError(`AR ledger mappings were not committed to cgl_postings: ${error instanceof Error ? error.message : String(error)}`, 503);
  }
}

export async function assessPeriodClose(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, rows: AgingRecord[], businessDate: string) {
  if (selectedPeriod(businessDate.slice(0, 7), actor.businessDate).asOfDate !== businessDate) throw new CustomerMasterlistHttpError("Assessment cutoff must be the selected completed month end or today's real business date.", 422);
  const capability = await periodCloseCapability(config, actor, businessDate.slice(0, 7));
  if (!capability.canAssess) throw new CustomerMasterlistHttpError(capability.reason, 409);
  const rates = (await readRates(config, businessDate, actor.companyId));
  if (capability.penalty.rateBps === null) throw new CustomerMasterlistHttpError(capability.penalty.reason, 409);
  const ledger = await readRemoteLedger(config).catch(() => null);
  const provisions = ledger?.registers.arPeriodProvisions ?? [];
  if (!Array.isArray(provisions)) throw new CustomerMasterlistHttpError("The AR provision register is malformed.", 503);
  for (const provision of provisions) {
    const source = ledger?.journal.find(entry => entry.id === provision.entryId);
    if (!source || source.type !== "ar-period-provision" || source.reversedBy || source.data.commandId !== provision.commandId || source.data.companyId !== provision.companyId || !Array.isArray(provision.penaltyInvoices)) throw new CustomerMasterlistHttpError("An AR provision cannot be reconciled to its source journal.", 409);
  }
  const assessedInvoices = new Set(provisions.filter(row => row.companyId === actor.companyId && row.period === businessDate.slice(0, 7))
    .flatMap(row => Array.isArray(row.penaltyInvoices) ? row.penaltyInvoices as string[] : []));
  const penaltyRows = assessPenalties(rows.map(row => assessedInvoices.has(row.invoiceNo) ? { ...row, penaltyAssessedPeriod: businessDate.slice(0, 7) } : row), businessDate, capability.penalty.rateBps);
  const eclRows = calculateEcl(rows, rates);
  const allowance = capability.mappings.AR_ECL_ALLOWANCE?.code;
  const verifiedAccounts = !capability.blockers.some(blocker => /Invalid or unapproved AR account mappings|internal mapping AR_ECL_ALLOWANCE|Missing approved AR account mappings/.test(blocker));
  const allowanceEntries = ledger?.journal.filter(entry => entry.date <= businessDate && entry.lines.some(line => line.acct === allowance)) ?? [];
  const allowanceScoped = allowanceEntries.every(entry => Number(entry.data.companyId) === actor.companyId);
  const existingAllowanceCents = ledger && allowance && verifiedAccounts && allowanceScoped ? allowanceEntries
    .reduce((total, entry) => total + entry.lines.filter(line => line.acct === allowance).reduce((sum, line) => sum + Math.round((line.cr - line.dr) * 100), 0), 0) : null;
  const totalEclCents = eclRows.reduce((total, row) => total + row.eclCents, 0);
  const ledgerRevision = ledger?.posting?.stateRevision ?? null;
  const assessmentToken = createHash("sha256").update(JSON.stringify({ businessDate, companyId: actor.companyId, penaltyRows, eclRows, rates, existingAllowanceCents, ledgerRevision })).digest("hex");
  return {
    assessmentToken,
    ledgerRevision,
    businessDate,
    penaltyRows,
    eclRows,
    rates,
    existingAllowanceCents,
    adjustmentCents: existingAllowanceCents === null ? null : totalEclCents - existingAllowanceCents,
    totalEclCents,
    totalPenaltyCents: penaltyRows.reduce((total, row) => total + row.penaltyCents, 0),
    capabilities: capability,
    actor: actorView(actor),
  };
}

export async function provisionPeriodEcl(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, businessDate: string, reviewedToken: string, requestedCommandId?: string) {
  if (!actor.isAdmin && actor.role !== "FM") throw new CustomerMasterlistHttpError("FM authorization is required to provision ECL and monthly penalties.", 403);
  const commandId = assertCommandId(requestedCommandId);
  const input = { date: businessDate, companyId: actor.companyId, reviewedToken };
  const existing = await postingForCommand(commandId);
  if (existing) return validateReplay(existing as Record<string, unknown>, actor.userId, "ar-period-provision", input);
  const { readPeriodCloseEcl } = await import("../../workflow-workspace/server/read-model");
  const data = await readPeriodCloseEcl(config, actor, businessDate.slice(0, 7));
  const assessment = await assessPeriodClose(config, actor, data.aging, businessDate);
  if (!reviewedToken || reviewedToken !== assessment.assessmentToken) throw new CustomerMasterlistHttpError("Run and review a fresh assessment before provisioning.", 409);
  const checks = data.checks.filter(check => !["ecl", "revenue"].includes(check.key) && check.status !== "passed");
  if (!assessment.capabilities.canPost || assessment.adjustmentCents === null || checks.length || data.sourceBlockers.length) throw new CustomerMasterlistHttpError([...assessment.capabilities.blockers, ...data.sourceBlockers, ...checks.map(check => check.detail), ...(assessment.adjustmentCents === null ? ["Existing allowance is not reconciled."] : [])].join(" "), 409);
  const current = await readRemoteLedger(config);
  if (current.posting?.stateRevision !== assessment.ledgerRevision) throw new CustomerMasterlistHttpError("The ledger changed; review a fresh assessment.", 409);
  const entry = buildArCloseEntry({ commandId, date: businessDate, journal: current.journal, mappings: assessment.capabilities.mappings, totalEclCents: assessment.adjustmentCents, totalPenaltyCents: assessment.totalPenaltyCents, assessment: input });
  if (!entry) throw new CustomerMasterlistHttpError("No allowance adjustment or unassessed monthly penalties are due.", 409);
  entry.type = "ar-period-provision";
  entry.memo = "AR allowance adjustment and monthly penalty provision (period remains open)";
  entry.data.companyId = actor.companyId;
  const provisions = current.registers.arPeriodProvisions ?? [];
  if (!Array.isArray(provisions)) throw new CustomerMasterlistHttpError("The AR provision register is malformed.", 503);
  const record = { commandId, companyId: actor.companyId, period: businessDate.slice(0, 7), entryId: entry.id, adjustmentCents: assessment.adjustmentCents, penaltyCents: assessment.totalPenaltyCents, penaltyInvoices: assessment.penaltyRows.filter(row => row.penaltyCents > 0).map(row => row.invoiceNo), assessmentToken: reviewedToken,
    reviewedAssessment: { rates: assessment.rates, eclRows: assessment.eclRows, penaltyRows: assessment.penaltyRows, totalEclCents: assessment.totalEclCents, existingAllowanceCents: assessment.existingAllowanceCents, ledgerRevision: assessment.ledgerRevision } };
  const snapshot = { ...current, journal: [...current.journal, entry], registers: { ...current.registers, arPeriodProvisions: [...provisions, record] }, auditEvents: [...(current.auditEvents ?? []), { id: auditId(current.auditEvents ?? []), actor: actor.userId, commandId, action: "ar_period_provision", after_state: record, occurred_at: new Date().toISOString() }] };
  return createPosting({ commandId, stateRevision: Number(current.posting?.stateRevision) + 1, actor: actor.userId, operation: "ar-period-provision", postingDate: businessDate, input, snapshot });
}

export async function postPeriodClose(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, rows: AgingRecord[], businessDate: string, requestedCommandId?: string, reviewedToken?: string, blockers: string[] = ["A complete period-close checklist is required."]) {
  const commandId = assertCommandId(requestedCommandId);
  if (!actor.isAdmin && actor.role !== "FM") throw new CustomerMasterlistHttpError("FM approval permission is required.", 403);
  if (!actor.companyId) throw new CustomerMasterlistHttpError("A company-scoped actor is required to close a period.", 409);
  if (selectedPeriod(businessDate.slice(0, 7), actor.businessDate).asOfDate !== businessDate) throw new CustomerMasterlistHttpError("Posting date must equal the selected period cutoff.", 422);
  const input = { period: businessDate.slice(0, 7), date: businessDate, companyId: actor.companyId, reviewedToken };
  const existing = await postingForCommand(commandId);
  if (existing) return validateReplay(existing as Record<string, unknown>, actor.userId, POSTING_OPERATIONS.close, input);
  // Re-read all six checks and source rows server-side; an internal caller must
  // not be able to bypass document checks by supplying an empty blocker list.
  const { readPeriodCloseEcl } = await import("../../workflow-workspace/server/read-model");
  const authoritative = await readPeriodCloseEcl(config, actor, businessDate.slice(0, 7));
  void rows;
  const assessment = await assessPeriodClose(config, actor, authoritative.aging, businessDate);
  if (!reviewedToken || reviewedToken !== assessment.assessmentToken) throw new CustomerMasterlistHttpError("Assessment changed or was not reviewed. Run and review a fresh assessment.", 409);
  if (blockers.length) throw new CustomerMasterlistHttpError(blockers.join(" "), 409);
  if (authoritative.capabilities.blockers.length) throw new CustomerMasterlistHttpError(authoritative.capabilities.blockers.join(" "), 409);
  const requiredChecks = await ledgerCloseChecks(config, actor, businessDate);
  if (requiredChecks.some(check => check.status !== "passed")) throw new CustomerMasterlistHttpError(requiredChecks.filter(check => check.status !== "passed").map(check => check.detail).join(" "), 409);
  if (!assessment.capabilities.canPost) throw new CustomerMasterlistHttpError(`Period close was not posted. ${assessment.capabilities.blockers.join(" ")}`, 409);
  if (assessment.totalPenaltyCents !== 0 || assessment.adjustmentCents !== 0) throw new CustomerMasterlistHttpError("Post the reviewed allowance and penalty provision separately, then reassess before closing the period.", 409);
  const current = await readRemoteLedger(config);
  if (assessment.ledgerRevision !== current.posting?.stateRevision) throw new CustomerMasterlistHttpError("The ledger changed during assessment. Review a fresh assessment before posting.", 409);
  if (assessment.existingAllowanceCents === null) throw new CustomerMasterlistHttpError("The company-scoped allowance cannot be reconciled.", 409);
  const period = businessDate.slice(0, 7);
  const periodErrors = periodBlockers(current, period);
  if (periodErrors.length) throw new CustomerMasterlistHttpError(periodErrors.join(" "), 409);
  const mappings = Object.fromEntries(Object.entries(assessment.capabilities.mappings).map(([key, value]) => [key, { ...value }])) as Record<string, MappingValue>;
  const existingAllowance = current.journal.filter(entry => entry.date <= businessDate).reduce((sum, entry) => sum + entry.lines.filter(line => line.acct === mappings.AR_ECL_ALLOWANCE.code).reduce((total, line) => total + Math.round((line.cr - line.dr) * 100), 0), 0);
  const entry = buildArCloseEntry({ commandId, date: businessDate, journal: current.journal, mappings, totalEclCents: assessment.totalEclCents - existingAllowance, totalPenaltyCents: assessment.totalPenaltyCents, assessment: input });
  if (entry) entry.data.companyId = actor.companyId;
  const snapshot = snapshotWithClose({ snapshot: current, actor, commandId, businessDate, assessment, entry });
  const recorded = snapshotArState(snapshot);
  recorded.checks[recorded.checks.length - 1].evidence = authoritative.checks.map(check => check.key === "ecl" ? { ...check, status: "passed", detail: `Assessment ${reviewedToken} reviewed by actor ${actor.userId}.` } : check);
  recorded.checks[recorded.checks.length - 1].reviewedAssessment = { assessmentToken: reviewedToken, rates: assessment.rates, eclRows: assessment.eclRows, penaltyRows: assessment.penaltyRows, existingAllowanceCents: assessment.existingAllowanceCents, ledgerRevision: assessment.ledgerRevision };
  try {
    const saved = await createPosting({ commandId, stateRevision: Number(current.posting?.stateRevision ?? Math.max(0, ...current.journal.map(row => row.no))) + 1, actor: actor.userId, operation: POSTING_OPERATIONS.close, postingDate: businessDate, input, snapshot });
    return { ok: true as const, id: String(saved.id ?? commandId), revision: Number(saved.state_revision ?? 0), replayed: Boolean(saved.replayed) };
  } catch (error) {
    throw new CustomerMasterlistHttpError(`Period close was not committed to cgl_postings: ${error instanceof Error ? error.message : String(error)}`, 503);
  }
}

export async function reopenPeriodClose(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, reason: string, requestedCommandId?: string, requestedCloseId?: string) {
  if (!reason.trim() || reason.trim().length > 500) throw new CustomerMasterlistHttpError("A reason of up to 500 characters is required to reopen the latest period close.", 422);
  const commandId = assertCommandId(requestedCommandId);
  if (!actor.isAdmin && actor.role !== "FM") throw new CustomerMasterlistHttpError("FM approval permission is required.", 403);
  if (!actor.companyId) throw new CustomerMasterlistHttpError("A company-scoped actor is required to reopen a period.", 409);
  if (!requestedCloseId) throw new CustomerMasterlistHttpError("The reviewed close ID is required to reopen a period.", 422);
  const input = { reason: reason.trim(), companyId: actor.companyId, closeId: requestedCloseId };
  const existing = await postingForCommand(commandId);
  if (existing) return validateReplay(existing as Record<string, unknown>, actor.userId, POSTING_OPERATIONS.reopen, input);
  const current = await readRemoteLedger(config);
  const latest = latestArClose(current, actor.companyId);
  if (!latest) throw new CustomerMasterlistHttpError("No closed AR period is available to reopen.", 409);
  if (latest.id !== requestedCloseId) throw new CustomerMasterlistHttpError("The latest close changed. Refresh and review the specific close before reopening.", 409);
  const blockers = periodBlockers(current, latest.period, true);
  if (blockers.length) throw new CustomerMasterlistHttpError(blockers.join(" "), 409);
  const state = snapshotArState(current);
  const record = state.closes.find(row => row.id === latest.id)!;
  const source = record.entryId ? current.journal.find(row => row.id === record.entryId) : null;
  if (record.entryId && (!source || source.reversedBy || source.type !== "ar-period-close" || source.data.commandId !== record.id || Number(source.data.companyId) !== actor.companyId)) {
    throw new CustomerMasterlistHttpError("The original close journal cannot be verified for reversal.", 409);
  }
  const occurredAt = new Date().toISOString();
  const reversal: LedgerEntry | null = source ? {
    id: `${commandId}:entry`, no: nextNumber(current.journal), date: record.businessDate,
    type: "reversal", memo: `Reopen AR period ${latest.period}: ${input.reason}`,
    lines: source.lines.map(line => ({ ...line, dr: line.cr, cr: line.dr })),
    data: { commandId, companyId: actor.companyId, reverses: source.id, periodClose: latest.period, reason: input.reason },
  } : null;
  if (reversal) assertBalancedIntegerCentavoLines(reversal.lines);
  const change = withPeriodChange(current, latest.period, null);
  const priorEvents = Array.isArray(current.periodEvents) ? current.periodEvents : parseJson<PeriodEvent[]>(current.registers.periodEvents, []);
  const event: PeriodEvent = { id: eventId(priorEvents), month: latest.period, actor: actor.userId, actorName: actor.userName, action: "reopen", entryId: reversal?.id ?? null, reason: input.reason, commandId, occurredAt };
  const audit = Array.isArray(current.auditEvents) ? current.auditEvents : [];
  const snapshot = arStateWith({
    ...current,
    journal: reversal ? [...current.journal.map(row => row.id === source!.id ? { ...row, reversedBy: reversal.id } : row), reversal] : current.journal,
    periods: change.periods,
    registers: { ...current.registers, periods: change.registered, periodEvents: [...priorEvents, event] },
    periodEvents: [...priorEvents, event],
    auditEvents: [...audit, { id: auditId(audit), actor: actor.userId, commandId, action: "ar_period_reopen", reason: input.reason, before_state: record, after_state: reversal, occurred_at: occurredAt }],
  }, {
    ...state,
    closes: state.closes.map(row => row.id === record.id ? { ...row, status: "REOPENED", reopenedAt: occurredAt, reopenReason: input.reason } : row),
    events: [...state.events, { id: arEventId(state.events), commandId, period: latest.period, action: "reopen", actor: actor.userId, actorName: actor.userName, entryId: reversal?.id ?? null, reason: input.reason, occurredAt }],
  });
  try {
    const saved = await createPosting({ commandId, stateRevision: Number(current.posting?.stateRevision) + 1, actor: actor.userId, operation: POSTING_OPERATIONS.reopen, postingDate: record.businessDate, input, snapshot });
    return { ok: true as const, id: String(saved.id ?? commandId), revision: Number(saved.state_revision ?? 0), replayed: Boolean(saved.replayed) };
  } catch (error) {
    throw new CustomerMasterlistHttpError(`Period reopen was not committed: ${error instanceof Error ? error.message : String(error)}`, 503);
  }
}
