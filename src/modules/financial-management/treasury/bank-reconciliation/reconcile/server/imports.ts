import { createHash } from "node:crypto";
import type { ReconciliationPeriod } from "../setup-types";
import type { ImportReport, ImportRow, TransactionSide } from "../transaction-types";
import { withCommandLease } from "./commands";
import { directusCreate, directusCreateMany, directusDelete, directusItem, directusItems, directusUpdate } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import { dateOnly, numberValue, positiveId, text } from "./state";
import { manilaNow } from "../../server/time";
import { loadTransactionRows } from "./transactions";

type RawRow = Record<string, unknown>;

export interface ImportDraft {
  version?: unknown;
  requestId?: unknown;
  fileName?: unknown;
  fileHash?: unknown;
  rows?: unknown;
}

interface ValidRow {
  row: number;
  date: string;
  reference: string;
  description: string;
  cents: number;
}

interface Issue {
  row: number;
  kind: "INVALID" | "DUPLICATE";
  message: string;
}

function fieldError(field: string, message: string) {
  return new BankReconciliationRequestError(400, message, { [field]: message });
}

function sideValue(value: string): TransactionSide {
  if (value !== "BANK" && value !== "LEDGER") throw fieldError("side", "Choose BANK or LEDGER.");
  return value;
}

function referenceKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

function bounded(value: unknown, field: string, max: number): string {
  const result = text(value);
  if (result.length > max) throw fieldError(field, `Use at most ${max} characters for ${field}.`);
  return result;
}

function lineDate(value: unknown): string {
  const raw = text(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) throw fieldError("date", "date isn't valid");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || year > 9999
    || parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day) {
    throw fieldError("date", "date isn't valid");
  }
  return raw;
}

function lineAmount(value: unknown): number {
  const raw = text(value);
  if (!/^[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?$/.test(raw)) {
    throw fieldError("amount", "amount isn't a number");
  }
  const normalized = raw.replace(/,/g, "");
  const fraction = normalized.split(".")[1] ?? "";
  if (fraction.length > 2) throw fieldError("amount", "use at most two decimal places");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) throw fieldError("amount", "amount isn't a number");
  if (parsed === 0) throw fieldError("amount", "no amount; enter a nonzero amount");
  if (normalized.replace(/^[+-]/, "").replace(/^0+/, "").replace(".", "").length > 18) {
    throw fieldError("amount", "amount is too large");
  }
  return parsed;
}

function duplicateKey(date: string, reference: string, cents: number): string {
  return `${date}|${referenceKey(reference)}|${(cents / 100).toFixed(2)}`;
}

function parseReport(value: unknown): ImportReport | null {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? parsed as ImportReport : null;
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" ? value as ImportReport : null;
}

async function touch(period: ReconciliationPeriod, actorId: number, signal?: AbortSignal): Promise<number> {
  const next = period.version + 1;
  const updated = await directusUpdate(
    "bank_reconciliation_periods",
    { id: { _eq: period.id }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
    { version: next, updated_by: actorId, updated_at: manilaNow() },
    { signal }
  );
  if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
  return next;
}

export async function importRows(
  periodId: number,
  sideInput: string,
  draft: ImportDraft,
  actorId: number,
  signal?: AbortSignal
): Promise<{ period: ReconciliationPeriod; report: ImportReport }> {
  const side = sideValue(sideInput);
  if (!draft || typeof draft !== "object") throw fieldError("file", "Invalid import request.");
  const requestId = text(draft.requestId);
  const fileHash = text(draft.fileHash);
  if (!/^[a-fA-F0-9-]{36}$/.test(requestId) || !/^[a-fA-F0-9]{64}$/.test(fileHash)) {
    throw fieldError("file", "Invalid import request.");
  }
  const fileName = bounded(draft.fileName, "fileName", 255);
  if (!fileName.toLowerCase().endsWith(".xlsx")) throw fieldError("file", "Save the file as .xlsx.");
  const rows = Array.isArray(draft.rows) ? draft.rows as ImportRow[] : [];
  const leaseId = createHash("sha256").update(`IMPORT|${periodId}|${side}|${requestId}|${fileHash}`).digest("hex").slice(0, 36);

  return withCommandLease({
    periodId,
    requestId: leaseId,
    action: "IMPORT",
    payload: { side, fileName, fileHash }
  }, async () => {
    const period = await getPeriod(periodId, null, signal);
    const previous = (await directusItems<RawRow>("bank_reconciliation_import_batches", {
      "filter[period_id][_eq]": String(periodId),
      "filter[request_id][_eq]": requestId,
      fields: "id,side,file_hash,report",
      limit: "1"
    }, { signal }))[0];
    if (previous) {
      if (side !== text(previous.side) || fileHash !== text(previous.file_hash)) {
        throw new BankReconciliationRequestError(409, "This import request was already used for a different file.");
      }
      const report = parseReport(previous.report);
      if (!report) throw new BankReconciliationRequestError(503, "The import report is unavailable.");
      return { period, report };
    }
    if (period.status !== "OPEN") throw new BankReconciliationRequestError(409, "This reconciliation period is closed.");
    if (draft.version === null || draft.version === undefined || Number(draft.version) !== period.version) {
      throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
    }

    const existing = await loadTransactionRows(period, side, period.ledgerBalance !== null, signal);
    const seen = new Set(existing.map(row => duplicateKey(
      dateOnly(row.transaction_date) ?? "",
      text(row.reference),
      Math.round(numberValue(row.amount) * 100)
    )));
    const issues: Issue[] = [];
    const valid: ValidRow[] = [];
    let duplicates = 0;
    let lastRow = 1;
    for (const row of rows) {
      if (!row || typeof row !== "object") throw fieldError("file", "Excel row numbers must be unique and ordered, starting at row 2.");
      const rowNumber = Number(row.row);
      if (!Number.isSafeInteger(rowNumber) || rowNumber <= lastRow) {
        throw fieldError("file", "Excel row numbers must be unique and ordered, starting at row 2.");
      }
      lastRow = rowNumber;
      try {
        if (text(row.error)) throw new Error(bounded(row.error, "row error", 300));
        const date = lineDate(row.date);
        const reference = bounded(row.reference, "reference", 255);
        const description = bounded(row.description, "description", 1000);
        const moneyIn = text(row.moneyIn);
        const moneyOut = text(row.moneyOut);
        const incoming = moneyIn !== "";
        const outgoing = moneyOut !== "";
        if (incoming && outgoing) throw new Error("has both money in and money out; split it into two rows");
        if (!incoming && !outgoing) throw new Error("no amount");
        let amount = lineAmount(incoming ? row.moneyIn : row.moneyOut);
        if (amount < 0) throw new Error("amount is negative; use the correct column");
        if (outgoing) amount = -amount;
        const cents = Math.round(amount * 100);
        const key = duplicateKey(date, reference, cents);
        if (seen.has(key)) {
          duplicates += 1;
          issues.push({ row: rowNumber, kind: "DUPLICATE", message: "Same date, reference and amount already in the list or this file." });
        } else {
          seen.add(key);
          valid.push({ row: rowNumber, date, reference, description, cents });
        }
      } catch (error) {
        issues.push({
          row: rowNumber,
          kind: "INVALID",
          message: error instanceof Error ? error.message : "Invalid row."
        });
      }
    }
    const invalid = issues.length - duplicates;

    const now = manilaNow();
    let batchId: number | null = null;
    let nextVersion: number | null = null;
    const createdIds: number[] = [];
    try {
      const batch = await directusCreate<RawRow>("bank_reconciliation_import_batches", {
        period_id: periodId,
        side,
        request_id: requestId,
        file_name: fileName,
        file_hash: fileHash,
        uploaded_by: actorId,
        uploaded_at: now,
        report: {}
      }, { signal });
      batchId = positiveId(batch.id);
      if (!batchId) throw new BankReconciliationRequestError(503, "Directus did not return the import batch.");

      const table = side === "BANK" ? "bank_reconciliation_bank_lines" : "bank_reconciliation_ledger_lines";
      for (let start = 0; start < valid.length; start += 500) {
        const chunk = valid.slice(start, start + 500);
        const created = await directusCreateMany<RawRow>(table, chunk.map(row => ({
          period_id: periodId,
          transaction_date: row.date,
          reference: row.reference,
          normalized_reference: referenceKey(row.reference),
          description: row.description,
          amount: (row.cents / 100).toFixed(2),
          ...(side === "BANK" ? { source: "IMPORT" } : { origin: "IMPORT" }),
          import_batch_id: batchId,
          excel_row: row.row,
          created_by: actorId,
          created_at: now
        })), { signal });
        for (const row of created) {
          const id = positiveId(row.id);
          if (id) createdIds.push(id);
        }
      }

      const report: ImportReport = {
        id: batchId,
        side,
        requestId,
        fileName,
        imported: valid.length,
        invalid,
        duplicates,
        issues
      };
      await directusUpdate("bank_reconciliation_import_batches", { id: { _eq: batchId } }, {
        rows_imported: valid.length,
        rows_invalid: invalid,
        rows_duplicate: duplicates,
        report
      }, { signal });
      nextVersion = await touch(period, actorId, signal);
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: periodId,
        bank_id: period.bankId,
        actor_id: actorId,
        action: "IMPORTED",
        occurred_at: now,
        before_data: null,
        after_data: {
          batchId,
          side,
          fileName,
          imported: valid.length,
          invalid,
          duplicates
        }
      }, { signal });
      return { period: await getPeriod(periodId, null, signal), report };
    } catch (error) {
      for (const id of createdIds) {
        await directusDelete(
          side === "BANK" ? "bank_reconciliation_bank_lines" : "bank_reconciliation_ledger_lines",
          id,
          { signal }
        ).catch(() => undefined);
      }
      if (batchId !== null) {
        const leftovers = await directusItems<RawRow>(
          side === "BANK" ? "bank_reconciliation_bank_lines" : "bank_reconciliation_ledger_lines",
          { "filter[import_batch_id][_eq]": String(batchId), fields: "id", limit: "-1" },
          { signal }
        ).catch(() => []);
        for (const row of leftovers) {
          const id = positiveId(row.id);
          if (id) await directusDelete(
            side === "BANK" ? "bank_reconciliation_bank_lines" : "bank_reconciliation_ledger_lines",
            id,
            { signal }
          ).catch(() => undefined);
        }
        await directusDelete("bank_reconciliation_import_batches", batchId, { signal }).catch(() => undefined);
      }
      if (nextVersion !== null) {
        await directusUpdate("bank_reconciliation_periods", { id: { _eq: periodId } }, { version: period.version }, { signal }).catch(() => undefined);
      }
      throw error;
    }
  });
}

export async function getImportReport(
  periodId: number,
  batchId: number,
  signal?: AbortSignal
): Promise<ImportReport> {
  const batch = await directusItem<RawRow>("bank_reconciliation_import_batches", batchId, {
    fields: "id,period_id,report",
    signal
  });
  if (!batch || numberValue(batch.period_id) !== periodId) {
    throw new BankReconciliationRequestError(404, "Import report not found.");
  }
  const report = parseReport(batch.report);
  if (!report) throw new BankReconciliationRequestError(503, "The import report is unavailable.");
  return report;
}
