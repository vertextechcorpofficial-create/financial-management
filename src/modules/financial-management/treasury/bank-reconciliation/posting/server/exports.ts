import type { ReconciliationPeriod } from "../setup-types";
import { directusCreate, directusItem } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import { getPosting } from "./posting";
import { numberValue, text } from "./state";
import { manilaNow } from "../../server/time";

type RawRow = Record<string, unknown>;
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
