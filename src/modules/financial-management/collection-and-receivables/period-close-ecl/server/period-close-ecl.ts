import "server-only";

import {
  CustomerMasterlistHttpError,
  fetchDirectusRows,
  type AuthenticatedActor,
  type DirectusConfig,
} from "../../customer-masterlist/server/directusClient";
import type { AgingRecord, WorkflowActorView } from "../../workflow-workspace/production";
import { calculateEcl } from "../domain/calculation";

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

export type EclRate = {
  minDays: number;
  maxDays: number | null;
  rateBps: number;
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
  cglCommand: { accessible: boolean; status: number | null };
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

function mappingValue(row: RawMapping) {
  const accountId = asNumber(row.coa_id ?? row.account_id ?? row.gl_account_id);
  const code = asText(row.gl_code ?? row.account_code ?? row.code ?? row.account);
  return { accountId: accountId && accountId > 0 ? accountId : null, code };
}

function configuredEnvMappings(): Record<string, { accountId: number | null; code: string | null }> {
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
  const rawRate = Number(row.rate_percent ?? row.ecl_rate_percent ?? row.rate ?? row.ecl_rate);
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
  // The specification defines 2% monthly as the default when no customer-specific
  // penalty policy is configured. Customer overrides can be added later through
  // one of the supported configuration collections.
  return 200;
}

async function readLatestClose(config: DirectusConfig, actor: AuthenticatedActor) {
  const companyFilter = actor.companyId ? `&filter[company_id][_eq]=${actor.companyId}` : "";
  try {
    const rows = await fetchDirectusRows<Record<string, unknown>>(config, `items/ar_period_closes?fields=*&sort=-id&limit=1${companyFilter}`);
    const row = rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      status: asText(row.status ?? row.state) || "UNKNOWN",
      period: asText(row.period ?? row.period_key ?? row.month) || "",
      closedThrough: asText(row.closed_through ?? row.closedThrough),
    };
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 403 || status === 404) return null;
    throw error;
  }
}

async function probeCglCommand(config: DirectusConfig) {
  try {
    await fetchDirectusRows(config, "items/cgl_ledger_commands?fields=id&limit=0");
    return { accessible: true, status: 200 };
  } catch (error) {
    const status = (error as { status?: number }).status ?? null;
    return { accessible: false, status };
  }
}

async function transactionAdapter(config: DirectusConfig): Promise<PeriodCloseCapability["adapter"]> {
  // The investment-donations adapter is not an AR schema adapter. Do not infer
  // write capability from CGL_MYSQL_URL alone or fan out REST mutations.
  if (process.env.CGL_MYSQL_URL?.trim()) return null;
  try {
    const response = await fetch(`${config.baseUrl}/cgl-ledger/health`, {
      headers: { Authorization: `Bearer ${config.token}` }, cache: "no-store", signal: AbortSignal.timeout(5_000),
    });
    if (response.ok) return "remote";
  } catch {
    // Capability remains false; no write is attempted through Directus REST.
  }
  return null;
}

export async function periodCloseCapability(
  config: DirectusConfig,
  actor: AuthenticatedActor & WorkflowActorView,
): Promise<PeriodCloseCapability> {
  const [mappingResult, rates, penaltyRateBps, latestClose, adapter, cglCommand] = await Promise.all([
    readMappings(config),
    readRates(config),
    readPenaltyRate(config),
    readLatestClose(config, actor),
    transactionAdapter(config),
    probeCglCommand(config),
  ]);
  const mapped = mappingResult.rows.reduce<Record<string, { accountId: number | null; code: string | null }>>((result, row) => {
    const key = keyOf(row);
    if (key) result[key] = mappingValue(row);
    return result;
  }, {});
  const mappingTable = mappingResult.rows.length ? mappingResult.collection : null;
  const mappings = mappingTable ? mapped : configuredEnvMappings();
  const missingMappings = REQUIRED_MAPPINGS.filter((key) => !mappings[key] || (!mappings[key].accountId && !mappings[key].code));
  let registeredCodes = new Set<string>();
  let registeredIds = new Set<number>();
  try {
    const query = new URLSearchParams({ fields: "coa_id,gl_code", limit: "-1" });
    const rows = await fetchDirectusRows<{ coa_id?: unknown; gl_code?: unknown }>(config, `items/chart_of_accounts?${query.toString()}`);
    registeredCodes = new Set(rows.map((row) => asText(row.gl_code)).filter((code): code is string => Boolean(code)));
    registeredIds = new Set(rows.map((row) => asNumber(row.coa_id)).filter((id): id is number => id !== null));
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status !== 403 && status !== 404) throw error;
  }
  const invalidMappings = REQUIRED_MAPPINGS.filter((key) => {
    const mapping = mappings[key];
    if (!mapping || (mapping.accountId === null && mapping.code === null)) return false;
    return mapping.accountId !== null ? !registeredIds.has(mapping.accountId) : !registeredCodes.has(mapping.code as string);
  });
  const blockers: string[] = [];
  if (!mappingTable && !Object.keys(mappings).length) blockers.push("No AR account mapping table is readable and FM_AR_ACCOUNT_MAPPINGS_JSON is not configured.");
  if (missingMappings.length) blockers.push(`Missing approved AR account mappings: ${missingMappings.join(", ")}. Do not use PDF account codes as a substitute.`);
  if (invalidMappings.length) blockers.push(`Unregistered AR account mappings: ${invalidMappings.join(", ")}. Replace placeholder values with existing chart_of_accounts codes or IDs.`);
  if (!rates.length) blockers.push("No valid rows are configured in ar_ecl_rate_configs.");
  if (penaltyRateBps === null) blockers.push("No monthly penalty rate is configured in an approved AR penalty configuration table.");
  if (!cglCommand.accessible) blockers.push(cglCommand.status === 403 ? "cgl_ledger_commands returned 403 for the authenticated server actor; posting requires the deployed CGL command permission." : `cgl_ledger_commands is not available (HTTP ${cglCommand.status ?? "unknown"}).`);
  if (!adapter) blockers.push("No deployed AR transactional CGL adapter is available. cgl_ledger_commands is not writable through the current command contract; provision the AR extension or an approved AR SQL adapter before posting.");
  if (adapter === "remote") blockers.push("The deployed CGL command endpoint does not expose the AR period-close operation; no REST fan-out is attempted.");
  const roleCanAssess = actor.isAdmin || ["FM", "AR"].includes(actor.role);
  const roleCanPost = actor.isAdmin || actor.role === "FM";
  if (!roleCanAssess) blockers.push("AR or FM period-close permission is required to assess this period.");
  if (!roleCanPost) blockers.push("FM period-close approval permission is required to post or reopen a period.");
  const canPost = roleCanPost && !missingMappings.length && !invalidMappings.length && rates.length > 0 && penaltyRateBps !== null && adapter === "mysql";
  const canReopen = canPost && !!latestClose && !["REOPENED", "REVERSED"].includes(latestClose.status.toUpperCase());
  return {
    canAssess: roleCanAssess && rates.length > 0 && penaltyRateBps !== null,
    canPost,
    canReopen,
    reason: blockers[0] || "The period-close transaction contract is ready.",
    blockers,
    mappingTable,
    mappings,
    missingMappings,
    ecl: { configured: rates.length > 0, rateCount: rates.length, reason: rates.length ? "ECL rate configuration loaded." : "Configure ar_ecl_rate_configs before assessing ECL." },
    penalty: { configured: penaltyRateBps !== null, rateBps: penaltyRateBps, reason: penaltyRateBps === null ? "Configure one approved monthly penalty rate before assessing penalties." : "Monthly penalty rate loaded; each overdue invoice is assessed once for this period." },
    cglCommand,
    latestClose,
    adapter,
  };
}

export async function assessPeriodClose(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, rows: AgingRecord[], businessDate: string) {
  const capability = await periodCloseCapability(config, actor);
  if (!capability.canAssess) throw new CustomerMasterlistHttpError(capability.reason, 409);
  const rates = await readRates(config);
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

export async function postPeriodClose(_config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView): Promise<never> {
  const capability = await periodCloseCapability(_config, actor);
  if (!capability.canPost) throw new CustomerMasterlistHttpError(`Period close was not posted. ${capability.blockers.join(" ")}`, 409);
  throw new CustomerMasterlistHttpError("The configured MySQL transaction adapter is not enabled for the AR schema contract.", 503);
}

export async function reopenPeriodClose(_config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, reason: string): Promise<never> {
  if (!reason.trim()) throw new CustomerMasterlistHttpError("A reason is required to reopen the latest period close.", 422);
  const capability = await periodCloseCapability(_config, actor);
  if (!capability.canReopen) throw new CustomerMasterlistHttpError(`Period close was not reopened. ${capability.blockers.join(" ")}`, 409);
  throw new CustomerMasterlistHttpError("The configured MySQL transaction adapter is not enabled for the AR schema contract.", 503);
}
