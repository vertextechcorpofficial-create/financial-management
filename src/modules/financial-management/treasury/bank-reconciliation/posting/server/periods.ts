import type { ReconciliationPeriod } from "../setup-types";
import { getBankConfiguration } from "./configuration";
import { directusItem, directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getLedgerCheck } from "./ledger-feed";
import { buildPeriod, isPeriodFresh, type PeriodRow } from "./state";
import { getLifecycle, getPostingPeriodId, loadClosedPeriod } from "./snapshots";

const PERIOD_FIELDS = [
  "id",
  "bank_id",
  "company_id",
  "department_id",
  "currency",
  "period_end",
  "statement_opening",
  "statement_ending",
  "status",
  "version",
  "cash_coa_id",
  "ledger_before_adjustments",
  "ledger_as_of",
  "bank_config_version",
  "updated_at",
  "ledger_signature",
  "previous_period_id",
  "current_closure_id",
  "ledger_feed_opening",
  "ledger_feed_expected_lines"
].join(",");

async function periodRow(id: number, signal?: AbortSignal): Promise<PeriodRow> {
  const period = await directusItem<PeriodRow>("bank_reconciliation_periods", id, {
    fields: PERIOD_FIELDS,
    signal
  });
  if (!period) throw new BankReconciliationRequestError(404, "Reconciliation period not found.");
  return period;
}

async function bankLines(periodId: number, signal?: AbortSignal) {
  return directusItems<{ amount?: unknown }>("bank_reconciliation_bank_lines", {
    "filter[period_id][_eq]": String(periodId),
    "filter[deleted_at][_null]": "true",
    fields: "amount",
    limit: "-1"
  }, { signal });
}

async function outputPeriod(period: PeriodRow, signal?: AbortSignal): Promise<ReconciliationPeriod> {
  const bank = await getBankConfiguration(Number(period.bank_id), signal);
  const [lines, lifecycle] = await Promise.all([
    bankLines(Number(period.id), signal),
    getLifecycle(period, false, signal)
  ]);
  const ledgerCheck = await getLedgerCheck(period, isPeriodFresh(period, bank), signal);
  return buildPeriod({ period, bank, lifecycle, ledgerCheck, bankLines: lines });
}

export async function getOpenPeriod(bankId: number, signal?: AbortSignal): Promise<{ period: ReconciliationPeriod | null }> {
  await getBankConfiguration(bankId, signal);
  const rows = await directusItems<PeriodRow>("bank_reconciliation_periods", {
    "filter[bank_id][_eq]": String(bankId),
    "filter[status][_eq]": "OPEN",
    fields: PERIOD_FIELDS,
    limit: "1"
  }, { signal });
  if (!rows[0]) return { period: null };
  return { period: await outputPeriod(rows[0], signal) };
}

export async function getPeriod(
  id: number,
  closureId: number | null = null,
  signal?: AbortSignal
): Promise<ReconciliationPeriod> {
  const period = await periodRow(id, signal);
  const frozen = await loadClosedPeriod(period, closureId, signal);
  if (frozen) return frozen;
  return outputPeriod(period, signal);
}

export { getPostingPeriodId };
