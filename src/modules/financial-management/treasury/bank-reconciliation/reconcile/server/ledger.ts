import type { LedgerLine, LedgerPage } from "../setup-types";
import { directusItem, directusItemsPage } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import { dateOnly, money, numberValue, positiveId, text } from "./state";

interface PeriodRef {
  id?: unknown;
  status?: unknown;
  current_closure_id?: unknown;
}

interface ClosureRow {
  id?: unknown;
  period_id?: unknown;
  schema_version?: unknown;
  snapshot?: unknown;
}

interface LedgerRow {
  [key: string]: unknown;
}

const LEDGER_FIELDS = [
  "id", "source_key", "source_fingerprint", "transaction_date", "reference", "description", "amount",
  "source_type", "source_id", "source_line_id", "source_leg", "source_journal_no"
].join(",");

function objectValue(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function ledgerLine(row: LedgerRow): LedgerLine {
  const sourceKey = row.source_key == null ? null : String(row.source_key);
  const sourceType = row.source_type == null ? null : String(row.source_type);
  const sourceId = row.source_id == null ? null : String(row.source_id);
  const sourceLineId = row.source_line_id == null ? null : String(row.source_line_id);
  return {
    id: numberValue(row.id),
    sourceKey,
    sourceFingerprint: row.source_fingerprint == null ? null : String(row.source_fingerprint),
    date: dateOnly(row.transaction_date) ?? "",
    reference: text(row.reference),
    description: text(row.description),
    amount: money(row.amount) ?? "0.00",
    sourceJournal: sourceKey && sourceType && sourceId && sourceLineId
      ? {
        type: sourceType,
        journalId: sourceId,
        lineId: sourceLineId,
        leg: text(row.source_leg),
        journalNumber: row.source_journal_no == null ? null : String(row.source_journal_no)
      }
      : null
  };
}

async function closureLedger(
  id: number,
  period: PeriodRef,
  closureId: number | null,
  page: number,
  pageSize: number,
  signal?: AbortSignal
): Promise<LedgerPage> {
  const chosen = closureId ?? positiveId(period.current_closure_id);
  if (chosen === null) {
    throw new BankReconciliationRequestError(
      409,
      "This closed period has no preserved snapshot. Its history cannot be reconstructed from current GL data."
    );
  }
  const closure = await directusItem<ClosureRow>("bank_reconciliation_closures", chosen, {
    fields: "id,period_id,schema_version,snapshot",
    signal
  });
  if (!closure || positiveId(closure.period_id) !== id) {
    throw new BankReconciliationRequestError(404, "Closure revision not found.");
  }
  if (Number(closure.schema_version) !== 1) {
    throw new BankReconciliationRequestError(409, "This closure snapshot version is not supported.");
  }
  const snapshot = objectValue(closure.snapshot);
  const raw = snapshot?.rawLedger;
  const all = Array.isArray(raw) ? raw as LedgerRow[] : [];
  const offset = (page - 1) * pageSize;
  return {
    items: all.slice(offset, offset + pageSize).map(ledgerLine),
    page,
    pageSize,
    total: all.length
  };
}

export async function getLedger(
  id: number,
  page: number,
  pageSize: number,
  closureId: number | null = null,
  signal?: AbortSignal
): Promise<LedgerPage> {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new BankReconciliationRequestError(400, "Invalid ledger pagination.", { page: "Invalid ledger pagination." });
  }
  const period = await directusItem<PeriodRef>("bank_reconciliation_periods", id, {
    fields: "id,status,current_closure_id",
    signal
  });
  if (!period) throw new BankReconciliationRequestError(404, "Period not found.");

  if (closureId !== null || text(period.status) === "CLOSED") {
    return closureLedger(id, period, closureId, page, pageSize, signal);
  }

  const output = await getPeriod(id, null, signal);
  if (output.ledgerBalance === null) {
    throw new BankReconciliationRequestError(409, "Load the ledger after resolving the setup blockers.");
  }

  const result = await directusItemsPage<LedgerRow>("bank_reconciliation_ledger_lines", {
    "filter[period_id][_eq]": String(id),
    "filter[is_current][_eq]": "1",
    "filter[deleted_at][_null]": "true",
    fields: LEDGER_FIELDS,
    sort: "transaction_date,id",
    limit: String(pageSize),
    offset: String((page - 1) * pageSize)
  }, { signal });

  return {
    items: result.items.map(ledgerLine),
    page,
    pageSize,
    total: result.total
  };
}
