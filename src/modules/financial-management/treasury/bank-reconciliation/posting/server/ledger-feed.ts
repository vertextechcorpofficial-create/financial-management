import type { LedgerCheck } from "../setup-types";
import { directusItems } from "../../server/directus";
import { amount, ledgerCheckNotAvailable, numberValue, type PeriodRow } from "./state";

interface LedgerLineRow {
  source_key?: unknown;
  amount?: unknown;
  source_void_review?: unknown;
  ledger_treatment?: unknown;
}

export async function getLedgerCheck(
  period: PeriodRow,
  fresh: boolean,
  signal?: AbortSignal
): Promise<LedgerCheck> {
  if (
    !fresh
    || period.ledger_feed_opening === null
    || period.ledger_feed_opening === undefined
    || period.ledger_feed_expected_lines === null
    || period.ledger_feed_expected_lines === undefined
    || period.ledger_before_adjustments === null
    || period.ledger_before_adjustments === undefined
  ) {
    return ledgerCheckNotAvailable();
  }

  const rows = await directusItems<LedgerLineRow>("bank_reconciliation_ledger_lines", {
    "filter[period_id][_eq]": String(period.id),
    "filter[carried_from_period_id][_null]": "true",
    "filter[is_current][_eq]": "1",
    "filter[deleted_at][_null]": "true",
    fields: "source_key,amount,source_void_review,ledger_treatment",
    limit: "-1"
  }, { signal });

  const hasSourceKey = (row: LedgerLineRow) => row.source_key !== null && row.source_key !== undefined;
  const loaded = rows.filter(hasSourceKey).length;
  const openingCents = Math.round(amount(period.ledger_feed_opening) * 100);
  const movementCents = rows.reduce(
    (sum, row) => sum + (hasSourceKey(row) ? Math.round(amount(row.amount) * 100) : 0),
    0
  );
  const calculatedCents = openingCents + movementCents;
  const differenceCents = Math.round(amount(period.ledger_before_adjustments) * 100) - calculatedCents;
  const voidReviews = rows.reduce((sum, row) => sum + numberValue(row.source_void_review), 0);
  const fallback = rows.filter(row =>
    !hasSourceKey(row) && String(row.ledger_treatment ?? "") !== "BOOK_ERROR"
  ).length;
  const expected = numberValue(period.ledger_feed_expected_lines);
  const agrees = differenceCents === 0 && expected === loaded;

  return {
    state: agrees ? "AGREES" : "WARNING",
    message: agrees
      ? (loaded === 0
        ? "Ledger feed connected. No eligible GL postings for this period."
        : "Opening GL balance plus this period's GL lines agrees with the ledger balance before adjustments.")
      : "The saved Books feed differs from the GL. Refresh ledger and review missing or extra lines.",
    openingBalance: (openingCents / 100).toFixed(2),
    movement: (movementCents / 100).toFixed(2),
    calculated: (calculatedCents / 100).toFixed(2),
    difference: (differenceCents / 100).toFixed(2),
    expectedLines: expected,
    loadedLines: loaded,
    voidReviewLines: voidReviews,
    fallbackLines: fallback
  };
}
