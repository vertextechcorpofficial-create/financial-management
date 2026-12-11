import type { ReconciliationPeriod } from "../setup-types";
import { directusCreate, directusItem } from "./directus";
import { BankReconciliationRequestError } from "./errors";
import { getAuditHistory, getClosedPeriods } from "./history-reports";
import { buildReconcileModel } from "./lifecycle";
import { getPeriod } from "./periods";
import { getPosting } from "./posting";
import { getReports } from "./reports";
import { numberValue, text } from "./state";
import { manilaNow } from "./time";

type RawRow = Record<string, unknown>;

const JOURNAL_STATUSES = ["NEEDS_ACCOUNT", "READY", "PENDING", "EXPORTED", "FAILED", "POSTED", "REVERSED", "REVERSAL", "WITHDRAWN", "SUPERSEDED"];
const REPORT_FILTERS: Record<string, Set<string>> = {
  statement: new Set(),
  aging: new Set(["itemType", "bucket"]),
  journal: new Set(["search", "status"]),
  audit: new Set(["search", "action", "actorId", "fromDate", "toDate"]),
  closedPeriods: new Set(["periodMonth"])
};

function validateFormat(value: unknown) {
  if (!["xlsx", "pdf"].includes(text(value))) {
    throw new BankReconciliationRequestError(400, "Choose Excel or PDF.", { format: "Choose Excel or PDF." });
  }
}

function validateVersions(period: ReconciliationPeriod, version: unknown, bankVersion: unknown) {
  if (version === null || version === undefined || bankVersion === null || bankVersion === undefined) {
    throw new BankReconciliationRequestError(400, "Send the saved period and bank configuration versions.", { version: "Send the saved period and bank configuration versions." });
  }
  if (Number(version) !== period.version || Number(bankVersion) !== period.bank.version) {
    throw new BankReconciliationRequestError(409, "The period or bank configuration changed. Reload before exporting.");
  }
}

function exportFilename(period: ReconciliationPeriod, entity: RawRow | null, format: string, module: string): string {
  let name = text(entity?.name).trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  if (!name) name = "Entity-not-set";
  if (name.length > 100) name = name.slice(0, 100);
  return `Bank-rec_${name}_${period.periodEnd ?? "Undated"}_${module}.${format}`;
}

async function entityForPeriod(period: ReconciliationPeriod, signal?: AbortSignal): Promise<RawRow | null> {
  if (period.companyId === null) return null;
  const row = await directusItem<RawRow>("company_list", period.companyId, {
    fields: "company_id,company_code,company_name",
    signal
  });
  return row ? { id: numberValue(row.company_id), code: text(row.company_code), name: text(row.company_name) } : null;
}

function requireEntity(entity: RawRow | null) {
  if (!entity || !text(entity.name).trim()) {
    throw new BankReconciliationRequestError(400, "Select an entity in Reconcile before copying or exporting Reports.", { companyId: "Select an entity in Reconcile before copying or exporting Reports." });
  }
}

async function auditEvent(period: ReconciliationPeriod, actorId: number, action: string, details: RawRow, signal?: AbortSignal) {
  await directusCreate("bank_reconciliation_audit_events", {
    period_id: period.id,
    bank_id: period.bankId,
    actor_id: actorId,
    action,
    occurred_at: manilaNow(),
    before_data: null,
    after_data: details
  }, { signal });
}

function validateDate(value: string, field: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BankReconciliationRequestError(400, "Use a valid date in YYYY-MM-DD format.", { [field]: "Use a valid date in YYYY-MM-DD format." });
  }
}

function validateReportFilters(report: string | null, requested: Record<string, unknown> | null | undefined): Record<string, string> {
  if (report === null) {
    if (requested && Object.keys(requested).length > 0) {
      throw new BankReconciliationRequestError(400, "Send valid filters for the selected report.", { filters: "Send valid filters for the selected report." });
    }
    return {};
  }
  const allowed = REPORT_FILTERS[report];
  if (!allowed) throw new BankReconciliationRequestError(400, "Choose a valid report.", { report: "Choose a valid report." });
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(requested ?? {})) {
    if (!allowed.has(key) || value == null || String(value).length > 200) {
      throw new BankReconciliationRequestError(400, "Send valid filters for the selected report.", { filters: "Send valid filters for the selected report." });
    }
    if (String(value).trim()) values[key] = String(value).trim();
  }
  if (values.itemType && !["DIT", "OC"].includes(values.itemType)) {
    throw new BankReconciliationRequestError(400, "Choose a valid outstanding item type.", { itemType: "Choose a valid outstanding item type." });
  }
  if (values.bucket && !/^[0-3]$/.test(values.bucket)) {
    throw new BankReconciliationRequestError(400, "Choose one of the four aging buckets.", { bucket: "Choose one of the four aging buckets." });
  }
  if (values.status && !JOURNAL_STATUSES.includes(values.status)) {
    throw new BankReconciliationRequestError(400, "Choose a valid journal status.", { status: "Choose a valid journal status." });
  }
  if (values.periodMonth && (!/^\d{4}-\d{2}$/.test(values.periodMonth) || Number(values.periodMonth.slice(0, 4)) < 1)) {
    throw new BankReconciliationRequestError(400, "Use a valid period-end month in YYYY-MM format.", { periodMonth: "Use a valid period-end month in YYYY-MM format." });
  }
  if (values.actorId && (!/^\d+$/.test(values.actorId) || Number(values.actorId) < 1)) {
    throw new BankReconciliationRequestError(400, "Choose a valid audit user.", { actorId: "Choose a valid audit user." });
  }
  if (values.fromDate) validateDate(values.fromDate, "fromDate");
  if (values.toDate) validateDate(values.toDate, "toDate");
  if (values.fromDate && values.toDate && values.fromDate > values.toDate) {
    throw new BankReconciliationRequestError(400, "From date must be on or before To date.", { fromDate: "From date must be on or before To date." });
  }
  if ((values.action ?? "").length > 60) {
    throw new BankReconciliationRequestError(400, "Choose a valid audit action.", { action: "Choose a valid audit action." });
  }
  return values;
}

function validateBoundaries(report: string | null, event: number | null, closure: number | null, record: boolean) {
  const needEvent = report === "audit" || (report === null && record);
  const needClosure = report === "closedPeriods" || (report === null && record);
  if ((needEvent ? event === null || event < 0 : event !== null) || (needClosure ? closure === null || closure < 0 : closure !== null)) {
    throw new BankReconciliationRequestError(400, "Send the captured history boundary for this export.", { history: "Send the captured history boundary for this export." });
  }
}

function reportModule(report: string | null): string {
  return report === null ? "Reports" : `Reports_${report}`;
}

export async function getReconcileExportData(
  periodId: number,
  version: unknown,
  bankVersion: unknown,
  format: string,
  closureId: number | null,
  actorId: number,
  actorName: string,
  signal?: AbortSignal
): Promise<RawRow> {
  validateFormat(format);
  const period = await getPeriod(periodId, closureId, signal);
  validateVersions(period, version, bankVersion);
  const model = await buildReconcileModel(period, actorId, actorName, signal) as RawRow;
  return { ...model, filename: exportFilename(period, model.entity as RawRow | null, format, "Reconcile") };
}

export async function recordReconcileExport(
  periodId: number,
  draft: RawRow,
  actorId: number,
  signal?: AbortSignal
): Promise<RawRow> {
  validateFormat(draft.format);
  const period = await getPeriod(periodId, draft.closureId == null ? null : Number(draft.closureId), signal);
  validateVersions(period, draft.version, draft.bankVersion);
  const entity = await entityForPeriod(period, signal);
  if (exportFilename(period, entity, text(draft.format), "Reconcile") !== text(draft.filename)) {
    throw new BankReconciliationRequestError(409, "Export information changed. Reload before exporting.");
  }
  if (!Number.isFinite(Date.parse(text(draft.generatedAt)))) {
    throw new BankReconciliationRequestError(400, "Send the export snapshot generation time.", { generatedAt: "Send the export snapshot generation time." });
  }
  await auditEvent(period, actorId, "EXPORTED", {
    module: "Reconcile",
    format: text(draft.format).toUpperCase(),
    filename: text(draft.filename),
    version: draft.version,
    bankVersion: draft.bankVersion,
    snapshotGeneratedAt: draft.generatedAt,
    detail: "File generated; browser download completion is not tracked.",
    ...(draft.closureId ? { closureId: draft.closureId } : {})
  }, signal);
  return { recorded: true };
}

export async function getPostingExportData(
  periodId: number,
  version: unknown,
  bankVersion: unknown,
  format: string,
  closureId: number | null,
  actorId: number,
  actorName: string,
  signal?: AbortSignal
): Promise<RawRow> {
  validateFormat(format);
  const posting = await getPosting(periodId, closureId, signal, false, actorId) as RawRow;
  const period = posting.period as ReconciliationPeriod;
  validateVersions(period, version, bankVersion);
  return {
    ...posting,
    filename: exportFilename(period, posting.entity as RawRow | null, format, "Posting"),
    generatedAt: `${manilaNow()}+08:00`,
    generatedBy: { id: actorId, name: actorName }
  };
}

export async function recordPostingExport(
  periodId: number,
  draft: RawRow,
  actorId: number,
  signal?: AbortSignal
): Promise<RawRow> {
  validateFormat(draft.format);
  const period = await getPeriod(periodId, draft.closureId == null ? null : Number(draft.closureId), signal);
  validateVersions(period, draft.version, draft.bankVersion);
  const entity = await entityForPeriod(period, signal);
  if (exportFilename(period, entity, text(draft.format), "Posting") !== text(draft.filename)) {
    throw new BankReconciliationRequestError(409, "Export information changed. Reload before exporting.");
  }
  if (!Number.isFinite(Date.parse(text(draft.generatedAt)))) {
    throw new BankReconciliationRequestError(400, "Send the export snapshot generation time.", { generatedAt: "Send the export snapshot generation time." });
  }
  await auditEvent(period, actorId, "EXPORTED", {
    module: "Posting",
    format: text(draft.format).toUpperCase(),
    filename: text(draft.filename),
    version: draft.version,
    bankVersion: draft.bankVersion,
    snapshotGeneratedAt: draft.generatedAt,
    detail: "File generated; browser download completion is not tracked.",
    ...(draft.closureId ? { closureId: draft.closureId } : {})
  }, signal);
  return { recorded: true };
}

export async function getReportsExportData(
  periodId: number,
  version: unknown,
  bankVersion: unknown,
  format: string,
  closureId: number | null,
  report: string | null,
  filters: Record<string, unknown> | null | undefined,
  throughEventId: number | null,
  throughClosureId: number | null,
  actorId: number,
  actorName: string,
  signal?: AbortSignal
): Promise<RawRow> {
  if (format !== "text") validateFormat(format);
  const validated = validateReportFilters(report, filters);
  validateBoundaries(report, throughEventId, throughClosureId, false);
  const result = await getReports(periodId, closureId, report, actorId, actorName, signal);
  const period = result.period as ReconciliationPeriod;
  validateVersions(period, version, bankVersion);
  const entity = result.entity as RawRow | null;
  requireEntity(entity);
  if (report === null) {
    const audit = await getAuditHistory(periodId, 1, 0, null, validated, signal, true);
    const closed = await getClosedPeriods(periodId, 1, 0, null, validated.periodMonth ?? null, signal, true);
    result.audit = audit.items;
    result.closedPeriods = closed.items;
    result.throughEventId = audit.throughEventId;
    result.throughClosureId = closed.throughClosureId;
  } else {
    result.filters = validated;
    if (report === "audit") {
      const audit = await getAuditHistory(periodId, 1, 0, throughEventId, validated, signal, true);
      result.audit = audit.items;
      result.throughEventId = audit.throughEventId;
    } else if (report === "closedPeriods") {
      const closed = await getClosedPeriods(periodId, 1, 0, throughClosureId, validated.periodMonth ?? null, signal, true);
      result.closedPeriods = closed.items;
      result.throughClosureId = closed.throughClosureId;
    }
  }
  result.filename = exportFilename(period, entity, format === "text" ? "txt" : format, reportModule(report));
  result.generatedAt = `${manilaNow()}+08:00`;
  result.generatedBy = { id: actorId, name: actorName };
  return result;
}

export async function recordReportsExport(
  periodId: number,
  draft: RawRow,
  actorId: number,
  signal?: AbortSignal
): Promise<RawRow> {
  validateFormat(draft.format);
  const report = draft.report == null ? null : text(draft.report);
  const validated = validateReportFilters(report, draft.filters as Record<string, unknown> | null | undefined);
  validateBoundaries(report, draft.throughEventId == null ? null : Number(draft.throughEventId), draft.throughClosureId == null ? null : Number(draft.throughClosureId), true);
  const period = await getPeriod(periodId, draft.closureId == null ? null : Number(draft.closureId), signal);
  validateVersions(period, draft.version, draft.bankVersion);
  const entity = await entityForPeriod(period, signal);
  requireEntity(entity);
  if (exportFilename(period, entity, text(draft.format), reportModule(report)) !== text(draft.filename)) {
    throw new BankReconciliationRequestError(409, "Export information changed. Refresh before exporting.");
  }
  if (!Number.isFinite(Date.parse(text(draft.generatedAt)))) {
    throw new BankReconciliationRequestError(400, "Send the report snapshot generation time.", { generatedAt: "Send the report snapshot generation time." });
  }
  await auditEvent(period, actorId, "EXPORTED", {
    module: "Reports",
    format: text(draft.format).toUpperCase(),
    filename: text(draft.filename),
    version: draft.version,
    bankVersion: draft.bankVersion,
    snapshotGeneratedAt: draft.generatedAt,
    detail: "File generated; browser download completion is not tracked.",
    ...(report ? { report, filters: validated } : {}),
    ...(draft.throughEventId != null ? { throughEventId: draft.throughEventId } : {}),
    ...(draft.throughClosureId != null ? { throughClosureId: draft.throughClosureId } : {}),
    ...(draft.closureId ? { closureId: draft.closureId } : {})
  }, signal);
  return { recorded: true };
}

