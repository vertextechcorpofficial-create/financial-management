import { createHash } from "node:crypto";
import { autoMatch, type AutoItem } from "./auto-matcher";
import type { ReconciliationPeriod } from "../setup-types";
import type { TransactionSide } from "../transaction-types";
import { withCommandLease } from "./commands";
import { getLedgerFeed } from "./gl-feed";
import { BankReconciliationDirectusError, directusCreate, directusDelete, directusItem, directusItems, directusUpdate } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import {
  amount,
  dateOnly,
  flag,
  matchable,
  money,
  numberValue,
  positiveId,
  reconciliationSummary,
  text,
  usableAccount
} from "./state";
import { manilaNow, parseManilaTimestamp } from "../../server/time";
import { loadTransactionRows } from "./transactions";

type RawRow = Record<string, unknown>;

export interface MatchDraft {
  version?: unknown;
  bankLineIds?: unknown;
  ledgerLineIds?: unknown;
  classification?: unknown;
  offsetAccountId?: unknown;
}

export interface MatchVersionDraft {
  version?: unknown;
}

export interface MatchAccountDraft {
  version?: unknown;
  offsetAccountId?: unknown;
}

interface MatchRow {
  id?: unknown;
  label?: unknown;
  difference?: unknown;
  difference_kind?: unknown;
  offset_account_id?: unknown;
  unmatched_at?: unknown;
  unmatched_by?: unknown;
  created_at?: unknown;
  posted?: boolean;
  bankLineIds?: number[];
  ledgerLineIds?: number[];
}

interface MembershipRow {
  id?: unknown;
  match_id?: unknown;
  line_id?: unknown;
}

interface LinkRow {
  adjusting_entry_id?: unknown;
  source_type?: unknown;
  source_id?: unknown;
  workbench_journal_id?: unknown;
}

interface JournalRow {
  id?: unknown;
  kind?: unknown;
  lifecycle?: unknown;
  gl_status?: unknown;
  source_type?: unknown;
  source_id?: unknown;
}

const MATCH_FIELDS = "id,label,difference,difference_kind,offset_account_id,unmatched_at,unmatched_by,created_at";

/**
 * Session context for the CHECK write-back (manual match and auto-match
 * pass 1): the owning app origin plus the caller's forwarded cookie header.
 * The BR route handler ([...operation]/route.ts) supplies both; direct
 * service import of the check-clearing module is not allowed (route silo),
 * so the clear goes over HTTP to the check-clearing action endpoint with
 * this cookie.
 */
export interface MatchOriginContext {
  origin: string;
  cookie: string;
}

function fieldError(field: string, message: string) {
  return new BankReconciliationRequestError(400, message, { [field]: message });
}

function editable(period: ReconciliationPeriod, version: unknown) {
  if (period.status !== "OPEN") throw new BankReconciliationRequestError(409, "This reconciliation period is closed.");
  if (version === null || version === undefined || Number(version) !== period.version) {
    throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
  }
}

function commandId(prefix: string, ...parts: unknown[]): string {
  return createHash("sha256")
    .update([prefix, ...parts.map(part => part == null ? "" : String(part))].join("|"))
    .digest("hex")
    .slice(0, 36);
}

function cents(value: unknown): number {
  return Math.round(amount(value) * 100);
}

function selected(
  ids: unknown,
  rows: RawRow[],
  side: "bank" | "ledger"
): { ids: number[]; rows: RawRow[] } {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw fieldError("selection", `Select distinct eligible ${side} lines.`);
  }
  const parsed = ids.map(value => Number(value));
  if (parsed.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(parsed).size !== parsed.length) {
    throw fieldError("selection", `Select distinct eligible ${side} lines.`);
  }
  const byId = new Map(rows.map(row => [numberValue(row.id), row]));
  const chosen: RawRow[] = [];
  for (const id of parsed) {
    const row = byId.get(id);
    if (!row) throw fieldError("selection", `A selected ${side} line is unavailable or belongs to another period.`);
    if (!matchable(row)) {
      throw new BankReconciliationRequestError(409, "A selected line is matched, queued, posted, reserved for GL, or a standalone book error. Reload the transactions.");
    }
    chosen.push(row);
  }
  return { ids: parsed, rows: chosen };
}

async function lookupAccount(id: number, signal?: AbortSignal): Promise<RawRow | null> {
  const account = await directusItem<RawRow>("chart_of_accounts", id, {
    fields: "coa_id,status,account_title",
    signal
  });
  return account ? {
    offset_id: account.coa_id,
    offset_status: account.status,
    offset_name: account.account_title,
    offset_normal_balance: "",
    offset_statement: "",
    offset_account_type: "",
    offset_classification: ""
  } : null;
}

async function auditLines(rows: RawRow[]): Promise<RawRow[]> {
  return rows.map(row => ({
    id: row.id,
    reference: row.reference,
    description: row.description,
    amount: amount(row.amount),
    source_key: row.source_key ?? null,
    date: text(row.transaction_date)
  }));
}

async function result(periodId: number, signal?: AbortSignal) {
  const period = await getPeriod(periodId, null, signal);
  const bankRows = await loadTransactionRows(period, "BANK", true, signal);
  const ledgerRows = await loadTransactionRows(period, "LEDGER", period.ledgerBalance !== null, signal);
  return {
    period,
    reconciliation: reconciliationSummary(period, bankRows, ledgerRows)
  };
}

async function membership(side: "bank" | "ledger", matchId: number, lineIds: number[], signal?: AbortSignal) {
  const table = `bank_reconciliation_match_${side}_lines`;
  for (const lineId of lineIds) {
    await directusCreate(table, { match_id: matchId, line_id: lineId }, { signal });
  }
}

interface Candidate {
  bank: number[];
  ledger: number[];
  difference: number;
  classification: string | null;
  offset: number | null;
}

async function persistCandidates(
  period: ReconciliationPeriod,
  candidates: Candidate[],
  actorId: number,
  signal?: AbortSignal
) {
  if (candidates.length === 0) return [] as RawRow[];
  const source = await directusItem<RawRow>("bank_reconciliation_periods", period.id, {
    fields: "id,version,next_match_number",
    signal
  });
  const start = numberValue(source?.next_match_number ?? 1);
  const now = manilaNow();
  const created: RawRow[] = [];
  const membershipRows: Array<{ side: "bank" | "ledger"; id: number }> = [];
  try {
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      const label = `M${start + index}`;
      const match = await directusCreate<RawRow>("bank_reconciliation_matches", {
        period_id: period.id,
        label,
        difference: (candidate.difference / 100).toFixed(2),
        difference_kind: candidate.classification,
        offset_account_id: candidate.offset,
        created_by: actorId,
        created_at: now
      }, { signal });
      const matchId = positiveId(match.id);
      if (!matchId) throw new BankReconciliationRequestError(503, "Directus did not return the created match.");
      await membership("bank", matchId, candidate.bank, signal);
      await membership("ledger", matchId, candidate.ledger, signal);
      for (const row of await directusItems<MembershipRow>("bank_reconciliation_match_bank_lines", {
        "filter[match_id][_eq]": String(matchId),
        fields: "id",
        limit: "-1"
      }, { signal })) {
        const id = positiveId(row.id);
        if (id) membershipRows.push({ side: "bank", id });
      }
      for (const row of await directusItems<MembershipRow>("bank_reconciliation_match_ledger_lines", {
        "filter[match_id][_eq]": String(matchId),
        fields: "id",
        limit: "-1"
      }, { signal })) {
        const id = positiveId(row.id);
        if (id) membershipRows.push({ side: "ledger", id });
      }
      created.push({
        id: matchId,
        label,
        bankLineIds: candidate.bank,
        ledgerLineIds: candidate.ledger,
        difference: (candidate.difference / 100).toFixed(2),
        classification: candidate.classification,
        offsetAccountId: candidate.offset
      });
    }
    const updated = await directusUpdate(
      "bank_reconciliation_periods",
      { id: { _eq: period.id }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
      {
        next_match_number: start + candidates.length,
        version: period.version + 1,
        updated_by: actorId,
        updated_at: now
      },
      { signal }
    );
    if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
    return created;
  } catch (error) {
    for (const row of membershipRows) {
      await directusDelete(`bank_reconciliation_match_${row.side}_lines`, row.id, { signal }).catch(() => undefined);
    }
    for (const row of created) {
      await directusDelete("bank_reconciliation_matches", numberValue(row.id), { signal }).catch(() => undefined);
    }
    await directusUpdate(
      "bank_reconciliation_periods",
      { id: { _eq: period.id } },
      { next_match_number: start, version: period.version },
      { signal }
    ).catch(() => undefined);
    throw error;
  }
}

function depositSlipId(sourceKey: string): number | null {
  const match = /^DEPOSIT:(\d+)(?::CHK)?$/.exec(sourceKey);
  return match ? positiveId(match[1]) : null;
}

function checkPaymentId(sourceKey: string): number | null {
  const match = /^CHECK:(\d+)$/.exec(sourceKey);
  return match ? positiveId(match[1]) : null;
}

// GL disbursement payment lines (Spring ledger feed) keyed
// DIS:<disbursementId>:<paymentId>:PAYMENT — the normal path when the
// disbursement was Posted before the next BR refresh (refresh.ts
// releasedCheckCents movement-matches the posted journal and suppresses
// the CHECK:<paymentId> lifecycle line).
function disbursementPaymentId(sourceKey: string): number | null {
  const match = /^DIS:\d+:(\d+):PAYMENT$/.exec(sourceKey);
  return match ? positiveId(match[1]) : null;
}

// DEPOSITED slips are outside the ERP clearDeposit statuses it accepts
// (PREPARED|PARTIALLY_BOUNCED only), so the cleared state is mirrored in Directus:
// header under a status compare-and-swap (a concurrent clear elsewhere also
// satisfies the goal), then in-flight detail lines to CLEARED. The CAS also
// stamps deposit_reference_no with depositReference — the same derived clear
// reference the clearPreparedSlip branch sends (first matched bank line reference
// sliced to 100 chars, else `BR-MATCH-<matchId>`) — so the unmatch revert in
// revertClearedDepositsOnRelease can identify this slip as BR-cleared by its
// reference evidence (empty reference, the released match's bank reference,
// or `BR-MATCH-<matchId>`). cleared_by is
// an integer User FK like prepared_by (Spring BankDeposit.cleared_by
// @ManyToOne User; v2 writes prepared_by as a number, deposit.service.ts:859,
// 1021), so the actor id goes as a number. Throws when the slip changed
// underfoot; callers decide whether that rolls the match back (fail-closed
// lifecycle lines) or is swallowed (best-effort cash-only lines).
async function mirrorClearDepositedSlip(slipId: number, actorId: number, depositReference: string, signal?: AbortSignal) {
  const updated = await directusUpdate(
    "bank_deposit",
    { id: { _eq: slipId }, status: { _eq: "DEPOSITED" } },
    { status: "CLEARED", cleared_at: manilaNow(), cleared_by: actorId, deposit_reference_no: depositReference },
    { signal }
  );
  if (updated.length === 0) {
    const current = await directusItem<RawRow>("bank_deposit", slipId, { fields: "id,status", signal });
    if (!current || text(current.status).toUpperCase() !== "CLEARED") {
      throw new BankReconciliationRequestError(503, `Deposit slip #${slipId} changed before it could be cleared. The match was rolled back.`);
    }
    return;
  }
  await directusUpdate(
    "bank_deposit_details",
    { bank_deposit_id: { _eq: slipId }, deposit_status: { _in: "IN_TRANSIT,FOR_CLEARING,DEPOSITED" } },
    { deposit_status: "CLEARED" },
    { signal }
  );
}

// Directus clear for PREPARED / PARTIALLY_BOUNCED slips, replicating ERP
// BankDepositService.clearDeposit: the caller has already status-guarded
// the slip; a non-empty deposit reference is required (the BR-derived
// reference, no validation document on this path); at least one
// IN_TRANSIT detail line must remain (409 otherwise, as in ERP); then the
// header {status CLEARED, cleared_at, cleared_by, deposit_reference_no,
// validated_slip_file_id: null — the Directus field for the ERP
// validationDocumentFileId column} is written under a status CAS and the
// IN_TRANSIT detail lines move to CLEARED. Throws
// BankReconciliationRequestError on failure so callers roll the match
// back (fail-closed), as the Spring clear did.
async function clearPreparedSlip(slipId: number, actorId: number, depositReference: string, signal?: AbortSignal) {
  const reference = depositReference.trim().slice(0, 100);
  if (!reference) {
    throw new BankReconciliationRequestError(400, "A deposit reference number or validation document is required.");
  }
  try {
    const inTransit = await directusItems<RawRow>("bank_deposit_details", {
      "filter[bank_deposit_id][_eq]": String(slipId),
      "filter[deposit_status][_eq]": "IN_TRANSIT",
      fields: "id",
      limit: "1"
    }, { signal });
    if (inTransit.length === 0) {
      throw new BankReconciliationRequestError(409, "A deposit cannot be cleared because no assets remain in transit.");
    }
    const updated = await directusUpdate(
      "bank_deposit",
      { id: { _eq: slipId }, status: { _in: "PREPARED,PARTIALLY_BOUNCED" } },
      {
        status: "CLEARED",
        cleared_at: manilaNow(),
        cleared_by: actorId,
        deposit_reference_no: reference,
        validated_slip_file_id: null
      },
      { signal }
    );
    if (updated.length === 0) {
      const current = await directusItem<RawRow>("bank_deposit", slipId, { fields: "id,status", signal });
      if (!current || text(current.status).toUpperCase() !== "CLEARED") {
        throw new BankReconciliationRequestError(503, `Deposit slip #${slipId} changed before it could be cleared. The match was rolled back.`);
      }
      return;
    }
    await directusUpdate(
      "bank_deposit_details",
      { bank_deposit_id: { _eq: slipId }, deposit_status: { _eq: "IN_TRANSIT" } },
      { deposit_status: "CLEARED" },
      { signal }
    );
  } catch (error) {
    if (error instanceof BankReconciliationDirectusError) {
      throw new BankReconciliationRequestError(
        error.status >= 500 ? 503 : error.status,
        error.message || "The matched deposit could not be cleared in the bank deposit module."
      );
    }
    throw error;
  }
}

// Mirror-revert of mirrorClearDepositedSlip (best-effort, called only from
// revertClearedDepositsOnRelease after its CLEARED + cleared_by == actor +
// evidence checks pass): header back to DEPOSITED with
// cleared_at/cleared_by nulled under a status+actor CAS, then CLEARED detail
// lines back to the values bank-management-v2 markDepositSlipDeposited
// writes (cash DEPOSITED, checks FOR_CLEARING per payment_method 4 = CHECK).
// Returns false when the CAS matched nothing (slip changed underfoot).
async function mirrorRevertClearedDepositedSlip(slipId: number, actorId: number, signal?: AbortSignal) {
  const updated = await directusUpdate(
    "bank_deposit",
    { id: { _eq: slipId }, status: { _eq: "CLEARED" }, cleared_by: { _eq: actorId } },
    { status: "DEPOSITED", cleared_at: null, cleared_by: null },
    { signal }
  );
  if (updated.length === 0) return false;
  const details = await directusItems<RawRow>("bank_deposit_details", {
    "filter[bank_deposit_id][_eq]": String(slipId),
    "filter[deposit_status][_eq]": "CLEARED",
    fields: "id,payment_method",
    limit: "-1"
  }, { signal });
  const cashIds = details.filter(detail => numberValue(detail.payment_method) !== 4).map(detail => numberValue(detail.id)).filter(id => id > 0);
  const checkIds = details.filter(detail => numberValue(detail.payment_method) === 4).map(detail => numberValue(detail.id)).filter(id => id > 0);
  if (cashIds.length > 0) {
    await directusUpdate(
      "bank_deposit_details",
      { id: { _in: cashIds.join(",") }, bank_deposit_id: { _eq: slipId }, deposit_status: { _eq: "CLEARED" } },
      { deposit_status: "DEPOSITED" },
      { signal }
    );
  }
  if (checkIds.length > 0) {
    await directusUpdate(
      "bank_deposit_details",
      { id: { _in: checkIds.join(",") }, bank_deposit_id: { _eq: slipId }, deposit_status: { _eq: "CLEARED" } },
      { deposit_status: "FOR_CLEARING" },
      { signal }
    );
  }
  return true;
}

async function matchedLedgerLineIds(periodId: number, signal?: AbortSignal): Promise<Set<number>> {
  const matches = await directusItems<MatchRow>("bank_reconciliation_matches", {
    "filter[period_id][_eq]": String(periodId),
    "filter[unmatched_at][_null]": "true",
    fields: "id",
    limit: "-1"
  }, { signal });
  const matchIds = matches.map(match => positiveId(match.id)).filter((value): value is number => value !== null);
  const memberships = await matchMemberships(periodId, matchIds, signal);
  return new Set(memberships.ledger.map(row => numberValue(row.line_id)));
}

// Deposit clear write-back after a successful MANUAL BR match, and (since
// the pass-1 extension) after auto-match pass-1 matches only (unique
// reference+amount; passes 2-3 deliberately do not invoke this).
// When every current LIFECYCLE DEPOSIT line of a slip in this period is
// matched, the slip is cleared upstream by status:
// - PREPARED / PARTIALLY_BOUNCED: Directus clear replicating ERP
//   BankDepositService.clearDeposit (see clearPreparedSlip) with the
//   depositReference from the matched bank line (or BR-MATCH-<matchId>),
//   no validation document.
// - DEPOSITED: ERP clearDeposit rejects these (it accepts only
//   PREPARED|PARTIALLY_BOUNCED with IN_TRANSIT lines), so the cleared state
//   is mirrored directly in Directus instead — bank_deposit header
//   {status:"CLEARED", cleared_at, cleared_by, deposit_reference_no} under a
//   status CAS (deposit_reference_no stamped with the same derived clear
//   reference the clearPreparedSlip branch sends, so the unmatch revert evidence check
//   identifies the slip), plus its
//   bank_deposit_details deposit_status moved to "CLEARED" for in-flight
//   lines (field/values per bank-management-v2 deposit.service.ts:45,49,50,
//   550,1042,1147; bounce-answer statuses are left untouched).
// - CLEARED / CANCELLED / BOUNCED: skip.
// Any failure throws and the caller rolls the just-created match back
// through release() below.
//
// Check payments are written back by clearCompletedChecks below
// (manual match and auto-match pass 1) from both the LIFECYCLE
// CHECK:<paymentId> line and the GL DIS:<disbId>:<paymentId>:PAYMENT
// line (the normal path when posting precedes refresh): the
// bank_checks row is resolved by source_ref = DP-<paymentId> and cleared
// over HTTP through the check-clearing action endpoint (PENDING+ISSUED rows
// are first RELEASEd, then CLEARed). On unmatch, release() mirror-reverts
// deposit slips this BR cleared (best-effort); checks are deliberately NOT
// reverted there — a cleared check stays CLEARED upstream.
//
// Residuals: (1) No unclear/revert endpoint exists on either path, so the
// deposit revert in release() is a Directus mirror only: a slip cleared
// here (PREPARED/PARTIALLY_BOUNCED) goes back to DEPOSITED in Directus
// while its GL clearing posting stands. (2) Cash-only DEPOSITED slips have
// no DEPOSIT:<id> lifecycle line to trigger the write-back here (their E07
// cash posting zeroes the lifecycle cash remainder at refresh, refresh.ts
// hasE07), so clearCashOnlyDepositedSlips below maps the matched GL cash
// line back via the line's persisted journal_reference (normalized
// deposit_no/deposit_reference_no match), falling back to the feed's E07
// journal_reference for pre-migration rows, on a best-effort basis. A
// DEPOSITED slip that does rematerialize a :CHK lifecycle line still clears
// via the Directus mirror above when its DEPOSIT-prefixed lines are all
// matched (the GL cash line is not part of that gate).
async function clearCompletedDeposits(
  period: ReconciliationPeriod,
  created: RawRow[],
  ledgerRows: RawRow[],
  bankRows: RawRow[],
  actorId: number,
  signal?: AbortSignal
) {
  const ledgerById = new Map(ledgerRows.map(row => [numberValue(row.id), row]));
  const bankById = new Map(bankRows.map(row => [numberValue(row.id), row]));
  const slips = new Map<number, { matchId: number; reference: string }>();
  for (const match of created) {
    const matchId = positiveId(match.id);
    if (!matchId) continue;
    const bankLineIds = Array.isArray(match.bankLineIds) ? match.bankLineIds : [];
    const reference = bankLineIds
      .map(id => bankById.get(numberValue(id)))
      .map(row => row ? text(row.reference) : "")
      .find(value => value !== "") ?? "";
    const ledgerLineIds = Array.isArray(match.ledgerLineIds) ? match.ledgerLineIds : [];
    for (const ledgerLineId of ledgerLineIds) {
      const row = ledgerById.get(numberValue(ledgerLineId));
      if (!row || text(row.origin) !== "LIFECYCLE") continue;
      const slipId = depositSlipId(text(row.source_key));
      if (slipId === null) continue;
      slips.set(slipId, { matchId, reference });
    }
  }
  if (slips.size === 0) return;
  const matched = await matchedLedgerLineIds(period.id, signal);
  for (const [slipId, info] of slips) {
    // Current period lines by source_key prefix DEPOSIT:<slipId>; the
    // anchored depositSlipId parse keeps slip 12 from counting DEPOSIT:123
    // or DEPOSIT:123:CHK lines the _contains prefix query also returns.
    const rows = await directusItems<RawRow>("bank_reconciliation_ledger_lines", {
      "filter[period_id][_eq]": String(period.id),
      "filter[source_key][_contains]": `DEPOSIT:${slipId}`,
      "filter[deleted_at][_null]": "true",
      fields: "id,source_key,origin,is_current,deleted_at",
      limit: "-1"
    }, { signal });
    const lines = rows.filter(row =>
      depositSlipId(text(row.source_key)) === slipId && flag(row.is_current) && row.deleted_at == null
    );
    if (lines.length === 0 || !lines.every(row => matched.has(numberValue(row.id)))) continue;
    const slip = await directusItem<RawRow>("bank_deposit", slipId, { fields: "id,status", signal });
    if (!slip) {
      throw new BankReconciliationRequestError(503, `Deposit slip #${slipId} was not found. The match was rolled back.`);
    }
    const status = text(slip.status).toUpperCase();
    if (["CLEARED", "CANCELLED", "BOUNCED"].includes(status)) continue;
    const depositReference = (info.reference || `BR-MATCH-${info.matchId}`).slice(0, 100);
    if (status === "DEPOSITED") {
      await mirrorClearDepositedSlip(slipId, actorId, depositReference, signal);
      continue;
    }
    if (!["PREPARED", "PARTIALLY_BOUNCED"].includes(status)) continue;
    await clearPreparedSlip(slipId, actorId, depositReference, signal);
  }
}

// POST one check-clearing action (RELEASE or CLEAR) for the check write-back
// below, over HTTP on our own origin with the caller's cookie forwarded by
// the BR route handler (direct service import would cross the route silo).
// Endpoint/business errors propagate as BankReconciliationRequestError so
// the caller rolls the match back (fail-closed); transport aborts pass
// through untouched.
async function postCheckClearingAction(
  checkId: number,
  body: { action: "RELEASE" | "CLEAR"; releaseDate?: string; clearedDate?: string },
  originContext: MatchOriginContext,
  signal?: AbortSignal
) {
  let response: Response;
  try {
    response = await fetch(
      `${originContext.origin}/api/fm/treasury/bank-management-v2/check-clearing-management/${checkId}/action`,
      {
        method: "POST",
        headers: {
          Cookie: originContext.cookie,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000)
      }
    );
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new BankReconciliationRequestError(503, "The matched check could not be cleared in check-clearing management. The match was rolled back.");
  }
  const payload = await response.json().catch(() => null) as { success?: unknown; error?: unknown; message?: unknown } | null;
  if (!response.ok || payload?.success === false) {
    const message = payload && typeof payload.error === "string" && payload.error
      ? payload.error
      : payload && typeof payload.message === "string" && payload.message
        ? payload.message
        : "The matched check could not be cleared in check-clearing management.";
    throw new BankReconciliationRequestError(response.status >= 500 ? 503 : response.status, message);
  }
}

// Check clear write-back after a successful MANUAL BR match, and (since the
// pass-1 extension) after auto-match pass-1 matches only (passes 2-3 do not
// invoke this). For each newly matched check payment line — a LIFECYCLE
// CHECK:<paymentId> line (the released-but-unposted window), or a GL
// DIS:<disbursementId>:<paymentId>:PAYMENT line (the normal path when the
// disbursement was Posted before the next BR refresh: refresh.ts
// releasedCheckCents movement-matches the posted journal and suppresses
// the CHECK: line) — the bank_checks row is resolved by
// source_ref = DP-<paymentId> (the handoff
// key written by disbursements/_check-handoff.ts; collection/fields per
// bank-management-v2 check-clearing checks.service.ts), by status:
// - multiple rows (reissues): an IN_CLEARING row wins (lowest id if
//   several), else a PENDING+ISSUED row (lowest id);
// - IN_CLEARING: CLEAR directly;
// - PENDING + ISSUED: pre-validate clearedDate >= check_date (see the
//   RELEASE guard below), first RELEASE (releaseDate = the same
//   clearedDate; moves the row to IN_CLEARING), then CLEAR;
// - CLEARED: skip (already cleared);
// - PENDING+RECEIVED and every other status (RETURNED/CANCELLED/...): skip —
//   there is no RELEASE/CLEAR path the endpoint would accept for them.
// clearedDate is the matched bank line's transaction_date; the endpoint
// enforces its own rules (date >= check date and >= released/deposited
// date, never in the future). Any failure in RELEASE or CLEAR throws and
// the caller rolls the just-created match back through release() below
// (fail-closed, same as deposits). Checks are not reverted on unmatch: a
// check cleared here stays CLEARED upstream.
async function clearCompletedChecks(
  created: RawRow[],
  ledgerRows: RawRow[],
  bankRows: RawRow[],
  originContext: MatchOriginContext | undefined,
  signal?: AbortSignal
) {
  const ledgerById = new Map(ledgerRows.map(row => [numberValue(row.id), row]));
  const bankById = new Map(bankRows.map(row => [numberValue(row.id), row]));
  const payments = new Map<number, string>();
  for (const match of created) {
    const bankLineIds = Array.isArray(match.bankLineIds) ? match.bankLineIds : [];
    const clearedDate = bankLineIds
      .map(id => bankById.get(numberValue(id)))
      .map(row => row ? dateOnly(row.transaction_date) : null)
      .find((value): value is string => value !== null) ?? "";
    const ledgerLineIds = Array.isArray(match.ledgerLineIds) ? match.ledgerLineIds : [];
    for (const ledgerLineId of ledgerLineIds) {
      const row = ledgerById.get(numberValue(ledgerLineId));
      if (!row) continue;
      const sourceKey = text(row.source_key);
      const origin = text(row.origin);
      const paymentId =
        (origin === "LIFECYCLE" ? checkPaymentId(sourceKey) : null)
        ?? (origin === "GL" ? disbursementPaymentId(sourceKey) : null);
      if (paymentId === null || payments.has(paymentId)) continue;
      payments.set(paymentId, clearedDate);
    }
  }
  if (payments.size === 0) return;
  for (const [paymentId, clearedDate] of payments) {
    const rows = await directusItems<RawRow>("bank_checks", {
      "filter[source_ref][_eq]": `DP-${paymentId}`,
      fields: "id,status,source_ref,direction,check_date",
      limit: "-1"
    }, { signal });
    if (rows.length === 0) continue;
    const byIdAsc = (left: RawRow, right: RawRow) => (positiveId(left.id) ?? 0) - (positiveId(right.id) ?? 0);
    const inClearing = rows
      .filter(row => text(row.status).toUpperCase() === "IN_CLEARING")
      .sort(byIdAsc);
    const pendingIssued = rows
      .filter(row => text(row.status).toUpperCase() === "PENDING" && text(row.direction).toUpperCase() === "ISSUED")
      .sort(byIdAsc);
    // CLEARED rows and every other status (PENDING+RECEIVED, RETURNED,
    // CANCELLED, ...) are skipped: only IN_CLEARING (direct CLEAR) and
    // PENDING+ISSUED (RELEASE then CLEAR) progress a check here.
    if (inClearing.length === 0 && pendingIssued.length === 0) continue;
    const pendingRelease = inClearing.length === 0;
    const checkId = positiveId((pendingRelease ? pendingIssued[0] : inClearing[0]).id);
    if (!checkId) {
      throw new BankReconciliationRequestError(503, `Check for payment #${paymentId} has no valid id. The match was rolled back.`);
    }
    if (!originContext?.origin) {
      throw new BankReconciliationRequestError(503, "The session context needed to clear the matched check is unavailable. The match was rolled back.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clearedDate)) {
      throw new BankReconciliationRequestError(503, "The matched bank line has no valid date to clear the check with. The match was rolled back.");
    }
    if (pendingRelease) {
      // Pre-validate before RELEASE: the endpoint's RELEASE accepts any
      // release date (a post-dated check may be released early) and moves
      // the row PENDING -> IN_CLEARING, while CLEAR rejects a clearedDate
      // before check_date. Without this guard a pre-check-date bank line
      // would RELEASE successfully, then fail CLEAR — rolling the BR
      // match back but orphaning the check IN_CLEARING. Throwing here,
      // before any check-clearing call on this row, fails closed and
      // leaves the check PENDING untouched. No symmetric guard is needed
      // for the IN_CLEARING -> CLEAR-only path: no mutation precedes
      // CLEAR there, and the endpoint validates clearedDate >= check_date
      // before writing anything.
      const checkDate = dateOnly(pendingIssued[0].check_date);
      if (checkDate !== null && clearedDate < checkDate) {
        throw new BankReconciliationRequestError(503, `The matched bank line date ${clearedDate} is before the check date ${checkDate}. The match was rolled back.`);
      }
      // PENDING+ISSUED chain: RELEASE on the matched bank line's date first
      // (moves the row to IN_CLEARING), then CLEAR below with the same
      // date. Any failure throws and rolls the match back (fail-closed).
      await postCheckClearingAction(checkId, { action: "RELEASE", releaseDate: clearedDate }, originContext, signal);
    }
    await postCheckClearingAction(checkId, { action: "CLEAR", clearedDate }, originContext, signal);
  }
}

// Resolve deposit slips for GL journal numbers via the period feed's E07
// journal_reference (fallback shared by the cash-only clear below and the
// GL-seeded unmatch revert in revertClearedDepositsOnRelease, used when the
// line's persisted journal_reference does not resolve a slip): fetch the period GL
// feed (the Directus gl-feed the refresh route handler uses),
// map E07 deposit journals (journal_module=deposit, journal_event=E07)
// journal_no -> journal_reference, then find this period bank's slip by
// deposit_no/deposit_reference_no == journal_reference. Returns
// journal_no -> slip row (fields include total_checks + cleared_by for the
// callers' gates/revert checks); unresolved journal numbers are simply
// absent. Throws on transport/DB failure — both callers are best-effort
// and swallow it.
async function resolveSlipsByJournalNos(
  period: ReconciliationPeriod,
  journalNos: Set<string>,
  signal?: AbortSignal
): Promise<Map<string, RawRow>> {
  const slipByJournalNo = new Map<string, RawRow>();
  if (journalNos.size === 0) return slipByJournalNo;
  let feedRows: RawRow[];
  try {
    feedRows = (await getLedgerFeed(period.id, signal)).rows;
  } catch {
    return slipByJournalNo;
  }
  const referenceByJournalNo = new Map<string, string>();
  for (const row of feedRows) {
    if (text(row.journal_module) !== "deposit" || text(row.journal_event) !== "E07") continue;
    const journalNo = text(row.journal_no);
    const reference = text(row.journal_reference);
    if (journalNo && reference && !referenceByJournalNo.has(journalNo)) {
      referenceByJournalNo.set(journalNo, reference);
    }
  }
  const references = new Set<string>();
  for (const journalNo of journalNos) {
    const reference = referenceByJournalNo.get(journalNo);
    if (reference) references.add(reference);
  }
  if (references.size === 0) return slipByJournalNo;
  const slips = await directusItems<RawRow>("bank_deposit", {
    fields: "id,status,deposit_no,deposit_reference_no,total_checks,cleared_by,cleared_at",
    "filter[target_bank_id][_eq]": String(period.bankId),
    limit: "-1"
  }, { signal });
  const slipByReference = new Map<string, RawRow>();
  for (const slip of slips) {
    for (const reference of [text(slip.deposit_no), text(slip.deposit_reference_no)]) {
      if (reference && !slipByReference.has(reference)) slipByReference.set(reference, slip);
    }
  }
  for (const journalNo of journalNos) {
    const reference = referenceByJournalNo.get(journalNo);
    const slip = reference ? slipByReference.get(reference) : undefined;
    if (slip) slipByJournalNo.set(journalNo, slip);
  }
  return slipByJournalNo;
}

// Normalized journal_reference key (alphanumeric, upper-cased), matching
// refresh.ts referenceKey semantics for deposit references.
function journalReferenceKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

// Deterministic slip lookup by persisted journal_reference (preferred path,
// see clearCashOnlyDepositedSlips): this period bank's slips keyed by
// normalized deposit_no / deposit_reference_no. Returns
// normalized-reference -> slip row; references with no slip are simply
// absent (callers fall back to the feed lookup for those). Throws on
// transport/DB failure — both callers are best-effort and swallow it.
async function resolveSlipsByJournalReferences(
  period: ReconciliationPeriod,
  references: Iterable<string>,
  signal?: AbortSignal
): Promise<Map<string, RawRow>> {
  const slipByReferenceKey = new Map<string, RawRow>();
  const wanted = new Set<string>();
  for (const reference of references) {
    const key = journalReferenceKey(text(reference));
    if (key) wanted.add(key);
  }
  if (wanted.size === 0) return slipByReferenceKey;
  const slips = await directusItems<RawRow>("bank_deposit", {
    fields: "id,status,deposit_no,deposit_reference_no,total_checks,cleared_by,cleared_at",
    "filter[target_bank_id][_eq]": String(period.bankId),
    limit: "-1"
  }, { signal });
  for (const slip of slips) {
    for (const reference of [text(slip.deposit_no), text(slip.deposit_reference_no)]) {
      const key = journalReferenceKey(reference);
      if (key && wanted.has(key) && !slipByReferenceKey.has(key)) slipByReferenceKey.set(key, slip);
    }
  }
  return slipByReferenceKey;
}

// Check deposit_status values that are no longer outstanding (refresh.ts
// treats BOUNCED / "BOUNCED CHECK" / RETURNED check details as bounced;
// CLEARED is done and CANCELLED will never clear). Anything else on a check
// detail (FOR_CLEARING, DEPOSITED, IN_TRANSIT, empty, ...) is uncleared.
const SETTLED_DEPOSIT_DETAIL_STATUSES = new Set(["CLEARED", "BOUNCED", "BOUNCED CHECK", "RETURNED", "CANCELLED"]);

// Cash-only gate for clearCashOnlyDepositedSlips: matching the GL cash line
// alone must only mirror-clear a DEPOSITED slip when it is cash-only in
// substance — i.e. it has no uncleared check details (bank_deposit_details
// payment_method 4 = CHECK with a non-settled deposit_status; a slip whose
// header total_checks is positive but which carries no check detail rows
// cannot be verified cash-only and is treated as having uncleared checks).
// When uncleared check details remain, the slip may still clear only if the
// slip's current DEPOSIT:<id>:CHK lifecycle line exists in this period AND
// is matched; with no such line (or an unmatched one) the clear is
// premature and skipped. Best-effort like its caller: a false return simply
// leaves the slip DEPOSITED upstream for manual clearing there.
async function slipMayMirrorClearFromCashMatch(
  period: ReconciliationPeriod,
  slipId: number,
  slip: RawRow,
  signal?: AbortSignal
): Promise<boolean> {
  const details = await directusItems<RawRow>("bank_deposit_details", {
    "filter[bank_deposit_id][_eq]": String(slipId),
    fields: "id,payment_method,deposit_status",
    limit: "-1"
  }, { signal });
  const checkDetails = details.filter(detail => numberValue(detail.payment_method) === 4);
  const hasUnclearedChecks = checkDetails.some(detail =>
    !SETTLED_DEPOSIT_DETAIL_STATUSES.has(text(detail.deposit_status).toUpperCase())
  ) || (checkDetails.length === 0 && cents(slip.total_checks) > 0);
  if (!hasUnclearedChecks) return true;
  const rows = await directusItems<RawRow>("bank_reconciliation_ledger_lines", {
    "filter[period_id][_eq]": String(period.id),
    "filter[source_key][_contains]": `DEPOSIT:${slipId}`,
    "filter[deleted_at][_null]": "true",
    fields: "id,source_key,origin,is_current,deleted_at",
    limit: "-1"
  }, { signal });
  const chkLines = rows.filter(row =>
    text(row.source_key) === `DEPOSIT:${slipId}:CHK` && flag(row.is_current) && row.deleted_at == null
  );
  if (chkLines.length === 0) return false;
  const matched = await matchedLedgerLineIds(period.id, signal);
  return chkLines.every(row => matched.has(numberValue(row.id)));
}

// Cash-only DEPOSITED write-back, BEST-EFFORT (manual match and auto-match
// pass 1 only). A cash-only slip that was marked DEPOSITED has no
// DEPOSIT:<id> lifecycle line here: its E07 cash posting zeroes the
// lifecycle cash remainder at refresh (refresh.ts hasE07), so only the GL
// BANK_JOURNAL cash line is matched. The slip is resolved preferably from
// the line's persisted journal_reference (normalized
// deposit_no/deposit_reference_no match, resolveSlipsByJournalReferences),
// falling back to the feed lookup (resolveSlipsByJournalNos) for rows
// without it (pre-migration lines). A DEPOSITED slip is mirror-cleared
// through mirrorClearDepositedSlip (stamping deposit_reference_no with the
// matched bank line reference, else BR-MATCH-<matchId>, so the unmatch
// revert evidence check identifies it), but only when
// slipMayMirrorClearFromCashMatch passes: cash matching alone must not
// clear a slip whose check lines are still outstanding. ANY failure in
// this lookup/clear is swallowed: the GL match in BR is already correct,
// and failing to mirror the upstream clear must not roll it back.
// Residual: the slip stays DEPOSITED upstream until cleared manually there.
async function clearCashOnlyDepositedSlips(
  period: ReconciliationPeriod,
  created: RawRow[],
  ledgerRows: RawRow[],
  bankRows: RawRow[],
  actorId: number,
  signal?: AbortSignal
) {
  try {
    const ledgerById = new Map(ledgerRows.map(row => [numberValue(row.id), row]));
    const bankById = new Map(bankRows.map(row => [numberValue(row.id), row]));
    const journalNos = new Set<string>();
    const referenceByJournalNo = new Map<string, string>();
    const journalRefByJournalNo = new Map<string, string>();
    for (const match of created) {
      const matchId = positiveId(match.id);
      const bankLineIdsForMatch = Array.isArray(match.bankLineIds) ? match.bankLineIds : [];
      const bankReference = bankLineIdsForMatch
        .map(id => bankById.get(numberValue(id)))
        .map(row => row ? text(row.reference) : "")
        .find(value => value !== "") ?? "";
      const reference = (bankReference || (matchId === null ? "" : `BR-MATCH-${matchId}`)).slice(0, 100);
      const ledgerLineIds = Array.isArray(match.ledgerLineIds) ? match.ledgerLineIds : [];
      for (const ledgerLineId of ledgerLineIds) {
        const row = ledgerById.get(numberValue(ledgerLineId));
        if (!row || text(row.origin) !== "GL" || text(row.source_type) !== "BANK_JOURNAL") continue;
        const journalNo = text(row.source_journal_no);
        if (journalNo) {
          journalNos.add(journalNo);
          if (!referenceByJournalNo.has(journalNo)) referenceByJournalNo.set(journalNo, reference);
          const journalReference = text(row.journal_reference);
          if (journalReference && !journalRefByJournalNo.has(journalNo)) {
            journalRefByJournalNo.set(journalNo, journalReference);
          }
        }
      }
    }
    if (journalNos.size === 0) return;
    // Preferred: deterministic persisted journal_reference -> slip
    // (normalized match); feed fallback only for journal numbers it does
    // not resolve (pre-migration lines without the persisted field).
    const slipByJournalNo = new Map<string, RawRow>();
    const unresolved = new Set<string>();
    const slipsByReferenceKey = journalRefByJournalNo.size > 0
      ? await resolveSlipsByJournalReferences(period, journalRefByJournalNo.values(), signal)
      : new Map<string, RawRow>();
    for (const journalNo of journalNos) {
      const journalReference = journalRefByJournalNo.get(journalNo) ?? "";
      const slip = journalReference ? slipsByReferenceKey.get(journalReferenceKey(journalReference)) : undefined;
      if (slip) slipByJournalNo.set(journalNo, slip);
      else unresolved.add(journalNo);
    }
    if (unresolved.size > 0) {
      for (const [journalNo, slip] of await resolveSlipsByJournalNos(period, unresolved, signal)) {
        slipByJournalNo.set(journalNo, slip);
      }
    }
    const clearedSlipIds = new Set<number>();
    for (const [journalNo, slip] of slipByJournalNo) {
      const slipId = positiveId(slip.id);
      if (slipId === null || clearedSlipIds.has(slipId)) continue;
      if (text(slip.status).toUpperCase() !== "DEPOSITED") continue;
      clearedSlipIds.add(slipId);
      // Cash-only gate: matching the GL cash line alone must not clear a slip
      // whose check lines are still outstanding (see the gate comment above).
      if (!(await slipMayMirrorClearFromCashMatch(period, slipId, slip, signal))) continue;
      await mirrorClearDepositedSlip(slipId, actorId, referenceByJournalNo.get(journalNo) ?? "", signal);
    }
  } catch {
    // Best-effort by design (see comment above): the match stands.
  }
}

async function rollbackCreatedMatches(periodId: number, created: RawRow[], actorId: number, signal?: AbortSignal) {
  if (created.length === 0) return;
  const fresh = await getPeriod(periodId, null, signal).catch(() => null);
  if (!fresh) return;
  await release(fresh, created.map(match => ({ id: match.id })), actorId, signal).catch(() => undefined);
}

export async function matchPeriod(
  periodId: number,
  draft: MatchDraft,
  actorId: number,
  signal?: AbortSignal,
  originContext?: MatchOriginContext
) {
  if (!draft || typeof draft !== "object") throw new BankReconciliationRequestError(400, "Select the lines to match.");
  const requestId = commandId("MATCH", periodId, draft.version, JSON.stringify(draft.bankLineIds), JSON.stringify(draft.ledgerLineIds), draft.classification, draft.offsetAccountId);
  return withCommandLease({ periodId, requestId, action: "MATCH", payload: draft }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, draft.version);
    const bankRows = await loadTransactionRows(period, "BANK", true, signal);
    const ledgerRows = await loadTransactionRows(period, "LEDGER", period.ledgerBalance !== null, signal);
    const bank = selected(draft.bankLineIds, bankRows, "bank");
    const ledger = selected(draft.ledgerLineIds, ledgerRows, "ledger");
    const bankTotal = bank.rows.reduce((sum, row) => sum + cents(row.amount), 0);
    const ledgerTotal = ledger.rows.reduce((sum, row) => sum + cents(row.amount), 0);
    const difference = bankTotal - ledgerTotal;
    const classification = difference === 0 ? null : text(draft.classification);
    let offset: number | null = null;
    if (difference !== 0) {
      if (!["BOOK_ERROR", "BANK_ERROR"].includes(classification ?? "")) {
        throw fieldError("classification", "Classify the difference as a book error or bank error.");
      }
      if (classification === "BOOK_ERROR") {
        const offsetId = draft.offsetAccountId == null || draft.offsetAccountId === "" ? null : Number(draft.offsetAccountId);
        if (offsetId === null || !Number.isSafeInteger(offsetId) || offsetId <= 0) {
          throw fieldError("offsetAccountId", "Choose an offset account for the book error.");
        }
        const account = await lookupAccount(offsetId, signal);
        if (!account || !usableAccount(account, period)) {
          throw fieldError("offsetAccountId", "Choose a Pending or Approved offset account different from this bank's Cash in Bank account.");
        }
        offset = offsetId;
      }
    }
    const created = await persistCandidates(period, [{
      bank: bank.ids,
      ledger: ledger.ids,
      difference,
      classification,
      offset
    }], actorId, signal);
    try {
      await clearCompletedDeposits(period, created, ledgerRows, bankRows, actorId, signal);
      await clearCompletedChecks(created, ledgerRows, bankRows, originContext, signal);
      // Best-effort and never throws: a failed cash-only lookup/clear must
      // not roll back an otherwise correct match (see its comment above).
      await clearCashOnlyDepositedSlips(period, created, ledgerRows, bankRows, actorId, signal);
    } catch (error) {
      await rollbackCreatedMatches(periodId, created, actorId, signal);
      if (error instanceof BankReconciliationRequestError) throw error;
      throw new BankReconciliationRequestError(503, "The match was rolled back because its deposit or check could not be cleared.");
    }
    await directusCreate("bank_reconciliation_audit_events", {
      period_id: periodId,
      bank_id: period.bankId,
      actor_id: actorId,
      action: "MATCHED",
      occurred_at: manilaNow(),
      before_data: null,
      after_data: {
        match: created[0],
        bank: await auditLines(bank.rows),
        ledger: await auditLines(ledger.rows)
      }
    }, { signal });
    return { ...(await result(periodId, signal)), matches: created };
  });
}

export async function autoMatchPeriod(
  periodId: number,
  draft: MatchVersionDraft,
  actorId: number,
  signal?: AbortSignal,
  originContext?: MatchOriginContext
) {
  const requestId = commandId("AUTO_MATCH", periodId, draft?.version);
  return withCommandLease({ periodId, requestId, action: "AUTO_MATCH", payload: draft }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, draft?.version);
    const bankRows = await loadTransactionRows(period, "BANK", true, signal);
    const ledgerRows = await loadTransactionRows(period, "LEDGER", period.ledgerBalance !== null, signal);
    const items = (rows: RawRow[]): AutoItem[] => rows
      .filter(matchable)
      .map(row => ({
        id: numberValue(row.id),
        date: text(row.transaction_date),
        reference: text(row.reference),
        cents: Math.round(amount(row.amount) * 100)
      }));
    const found = autoMatch(items(bankRows), items(ledgerRows));
    const created = await persistCandidates(
      period,
      found.groups.map(group => ({
        bank: group.bank,
        ledger: group.ledger,
        difference: 0,
        classification: null,
        offset: null
      })),
      actorId,
      signal
    );
    // Pass-1 write-backs (unique reference+amount matches only; provenance
    // is in-memory: persistCandidates preserves found.groups order, so
    // created[i] came from found.groups[i].pass): invoke the same
    // deposit/check/cash-only write-backs as manual matchPeriod, one match
    // at a time. A write-back failure rolls back THAT match via release()
    // and is surfaced after the loop; the remaining pass-1 matches are
    // still attempted, and pass-2/3 matches stand untouched — matches are
    // separable because each write-back is scoped to its own match's lines.
    // Passes 2-3 get no write-back (unchanged). Note persistCandidates
    // itself stays all-or-nothing across all groups; only write-back
    // failures are per-match. clearCashOnlyDepositedSlips is best-effort
    // and never throws, so it cannot trigger a rollback here.
    const pass1Created = created.filter((_, index) => found.groups[index]?.pass === 1);
    let writeBackError: BankReconciliationRequestError | null = null;
    const rolledBackIds = new Set<number>();
    for (const match of pass1Created) {
      try {
        await clearCompletedDeposits(period, [match], ledgerRows, bankRows, actorId, signal);
        await clearCompletedChecks([match], ledgerRows, bankRows, originContext, signal);
        await clearCashOnlyDepositedSlips(period, [match], ledgerRows, bankRows, actorId, signal);
      } catch (error) {
        const matchId = positiveId(match.id);
        if (matchId !== null) rolledBackIds.add(matchId);
        await rollbackCreatedMatches(periodId, [match], actorId, signal);
        if (writeBackError === null) {
          writeBackError = error instanceof BankReconciliationRequestError
            ? error
            : new BankReconciliationRequestError(503, "The auto-matched line was rolled back because its deposit or check could not be cleared.");
        }
      }
    }
    // Audit surviving matches before surfacing the first write-back
    // failure: rolled-back pass-1 matches are excluded, surviving pass-1
    // matches had successful write-backs (the manual path audits only
    // after write-backs succeed), and pass-2/3 matches were never rolled
    // back, so they persist either way and must not go unaudited just
    // because an earlier pass-1 write-back failed. Index alignment with
    // found.groups is the same provenance pass1Created relies on. An
    // audit failure propagates untouched, mirroring matchPeriod (its
    // audit write sits outside the write-back try/catch; survivors are
    // not rolled back for an audit failure).
    const survivorIndexes = created
      .map((match, index) => ({ match, index }))
      .filter(({ match }) => {
        const id = positiveId(match.id);
        return id === null || !rolledBackIds.has(id);
      });
    const passes = { pass1: 0, pass2: 0, bankToLedger: 0, ledgerToBank: 0 };
    for (const { index } of survivorIndexes) {
      const group = found.groups[index];
      if (!group) continue;
      if (group.pass === 1) passes.pass1 += 1;
      else if (group.pass === 2) passes.pass2 += 1;
      else if (group.bankToLedger) passes.bankToLedger += 1;
      else passes.ledgerToBank += 1;
    }
    const report = {
      groups: survivorIndexes.length,
      passes,
      bankLines: survivorIndexes.reduce((sum, { index }) => sum + (found.groups[index]?.bank.length ?? 0), 0),
      ledgerLines: survivorIndexes.reduce((sum, { index }) => sum + (found.groups[index]?.ledger.length ?? 0), 0),
      ambiguousLines: found.ambiguousLines,
      deferredLines: found.deferredLines
    };
    if (survivorIndexes.length > 0) {
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: periodId,
        bank_id: period.bankId,
        actor_id: actorId,
        action: "AUTO_MATCHED",
        occurred_at: manilaNow(),
        before_data: null,
        after_data: { report, matchIds: survivorIndexes.map(({ match }) => match.id) }
      }, { signal });
    }
    if (writeBackError !== null) throw writeBackError;
    return { ...(await result(periodId, signal)), autoMatch: report };
  });
}

async function matchMemberships(periodId: number, matchIds: number[], signal?: AbortSignal) {
  if (matchIds.length === 0) return { bank: [] as MembershipRow[], ledger: [] as MembershipRow[] };
  const [bank, ledger] = await Promise.all([
    directusItems<MembershipRow>("bank_reconciliation_match_bank_lines", {
      "filter[match_id][_in]": matchIds.join(","),
      fields: "id,match_id,line_id",
      limit: "-1"
    }, { signal }),
    directusItems<MembershipRow>("bank_reconciliation_match_ledger_lines", {
      "filter[match_id][_in]": matchIds.join(","),
      fields: "id,match_id,line_id",
      limit: "-1"
    }, { signal })
  ]);
  return { bank, ledger };
}

async function matchPosted(periodId: number, matchId: number, signal?: AbortSignal) {
  const [links, journals] = await Promise.all([
    directusItems<LinkRow>("bank_reconciliation_gl_links", {
      "filter[period_id][_eq]": String(periodId),
      fields: "adjusting_entry_id,source_type,source_id,workbench_journal_id",
      limit: "-1"
    }, { signal }),
    directusItems<JournalRow>("bank_reconciliation_journals", {
      "filter[period_id][_eq]": String(periodId),
      fields: "id,kind,lifecycle,gl_status,source_type,source_id",
      limit: "-1"
    }, { signal })
  ]);
  const matchLinks = links.filter(link => text(link.source_type) === "MATCH" && numberValue(link.source_id) === matchId);
  const adjustingIds = [...new Set(matchLinks.map(link => positiveId(link.adjusting_entry_id)).filter((value): value is number => value !== null))];
  const adjustingRows = adjustingIds.length > 0
    ? await directusItems<{ id?: unknown; status?: unknown }>("adjusting_entries", {
      "filter[id][_in]": adjustingIds.join(","),
      fields: "id,status",
      limit: "-1"
    }, { signal })
    : [];
  const statuses = new Map(adjustingRows.map(row => [Number(row.id), text(row.status)]));
  const journalMap = new Map(journals.map(journal => [numberValue(journal.id), journal]));
  const posted = matchLinks.some(link => {
    if (statuses.get(Number(link.adjusting_entry_id)) !== "Posted") return false;
    if (link.workbench_journal_id == null) return true;
    const journal = journalMap.get(Number(link.workbench_journal_id));
    return Boolean(journal && text(journal.kind) === "ADJUSTMENT" && text(journal.lifecycle) === "ACTIVE" && text(journal.gl_status) === "POSTED");
  });
  const reserved = journals.some(journal =>
    text(journal.kind) === "ADJUSTMENT"
    && text(journal.lifecycle) === "ACTIVE"
    && ["PENDING", "EXPORTED"].includes(text(journal.gl_status))
    && text(journal.source_type) === "MATCH"
    && numberValue(journal.source_id) === matchId
  );
  return posted || reserved;
}

async function activeMatches(periodId: number, signal?: AbortSignal): Promise<MatchRow[]> {
  const matches = await directusItems<MatchRow>("bank_reconciliation_matches", {
    "filter[period_id][_eq]": String(periodId),
    "filter[unmatched_at][_null]": "true",
    fields: MATCH_FIELDS,
    sort: "id",
    limit: "-1"
  }, { signal });
  const ids = matches.map(match => positiveId(match.id)).filter((value): value is number => value !== null);
  const memberships = await matchMemberships(periodId, ids, signal);
  for (const match of matches) {
    const id = numberValue(match.id);
    match.bankLineIds = memberships.bank.filter(row => numberValue(row.match_id) === id).map(row => numberValue(row.line_id));
    match.ledgerLineIds = memberships.ledger.filter(row => numberValue(row.match_id) === id).map(row => numberValue(row.line_id));
    match.posted = await matchPosted(periodId, id, signal);
  }
  return matches;
}

async function lineRows(period: ReconciliationPeriod, side: TransactionSide, signal?: AbortSignal) {
  return loadTransactionRows(period, side, period.ledgerBalance !== null, signal);
}

async function history(period: ReconciliationPeriod, match: MatchRow, signal?: AbortSignal) {
  const bankRows = await lineRows(period, "BANK", signal);
  const ledgerRows = await lineRows(period, "LEDGER", signal);
  const bank = bankRows.filter(row => match.bankLineIds?.includes(numberValue(row.id)));
  const ledger = ledgerRows.filter(row => match.ledgerLineIds?.includes(numberValue(row.id)));
  return {
    id: match.id,
    label: match.label,
    difference: money(match.difference) ?? "0.00",
    classification: match.difference_kind ?? null,
    offsetAccountId: match.offset_account_id ?? null,
    bank: await auditLines(bank),
    ledger: await auditLines(ledger)
  };
}

// Deposit unmatch mirror-revert, BEST-EFFORT, called by release() after the
// BR unmatch itself has committed. For slips this BR cleared — identified by
// bank_deposit.cleared_by == acting actor AND (deposit_reference_no equal
// to a matched bank line's reference in the released match, or starting
// with "BR-MATCH-<matchId>", the fallback reference
// clearCompletedDeposits sends — OR, when that reference evidence fails,
// cleared_at within [released match created_at, unmatch time] for an
// attributed match), with status still CLEARED — the Directus mirror is
// reverted:
// header back to DEPOSITED with cleared_at/cleared_by nulled under a
// status+actor CAS, and CLEARED detail lines back to the values
// bank-management-v2 markDepositSlipDeposited writes (cash DEPOSITED,
// checks FOR_CLEARING per payment_method 4 = CHECK). The DEPOSITED mirror
// clear above now stamps deposit_reference_no with the derived clear
// reference (the matched bank line reference, else BR-MATCH-<matchId>), so
// the reference-evidence check above identifies mirror-cleared slips; the
// empty-reference case is retained for grandfathered already-mirrored slips
// (cleared before that stamp existed: their reference is not backfilled, so
// a slip created with its own reference — e.g. BRQA-P2WRITEBACK-1 — fails
// the reference-evidence check and its revert is skipped unless the
// cleared_at time-window evidence below identifies it; acceptable and
// documented). Slips are ALSO seeded from the
// released matches' GL BANK_JOURNAL lines (the cash-only clear path above
// has no lifecycle line to seed from): each such line's source_journal_no
// is resolved preferably by its persisted journal_reference (normalized
// deposit_no/deposit_reference_no match), falling back to
// resolveSlipsByJournalNos (feed E07 journal_reference -> this period
// bank's slip), and attributed to the match(es) the GL line belonged to,
// then held to the same CLEARED + cleared_by == actor + evidence checks
// and reverted through
// mirrorRevertClearedDepositedSlip. Only slips whose lifecycle or GL lines
// are in a match being released are considered, and release() always
// releases whole matches. Failures are swallowed per slip (and a failed
// GL seeding leaves the lifecycle seeding untouched): reverting must never
// block the unmatch. Residuals: a slip can stay CLEARED upstream while its
// BR lines are unmatched again (refresh then suppresses its lifecycle
// lines until it is cleared/reverted manually), and a Directus-cleared slip
// is reverted in Directus only while its GL clearing posting stands (no
// unclear endpoint exists). Checks are deliberately NOT reverted here: a
// check cleared by clearCompletedChecks stays CLEARED upstream.
async function revertClearedDepositsOnRelease(
  period: ReconciliationPeriod,
  matches: MatchRow[],
  memberships: { bank: MembershipRow[]; ledger: MembershipRow[] },
  actorId: number,
  signal?: AbortSignal
) {
  try {
    const fetchByIds = async (collection: string, ids: number[], fields: string): Promise<RawRow[]> => {
      const rows: RawRow[] = [];
      for (let offset = 0; offset < ids.length; offset += 500) {
        rows.push(...await directusItems<RawRow>(collection, {
          "filter[id][_in]": ids.slice(offset, offset + 500).join(","),
          fields,
          limit: "-1"
        }, { signal }));
      }
      return rows;
    };
    const ledgerLineIds = [...new Set(memberships.ledger.map(row => positiveId(row.line_id)).filter((value): value is number => value !== null))];
    if (ledgerLineIds.length === 0) return;
    // journal_reference is preferred for GL seeding; pre-migration
    // Directus rejects it as unexposed (403), so retry without it (the feed
    // fallback then seeds every GL slip, as before).
    let ledgerRows: RawRow[];
    try {
      ledgerRows = await fetchByIds("bank_reconciliation_ledger_lines", ledgerLineIds, "id,source_key,origin,source_type,source_journal_no,journal_reference");
    } catch (error) {
      if (!(error instanceof BankReconciliationDirectusError && error.status === 403)) throw error;
      ledgerRows = await fetchByIds("bank_reconciliation_ledger_lines", ledgerLineIds, "id,source_key,origin,source_type,source_journal_no");
    }
    const ledgerById = new Map(ledgerRows.map(row => [numberValue(row.id), row]));
    const slipMatchIds = new Map<number, Set<number>>();
    for (const membership of memberships.ledger) {
      const row = ledgerById.get(numberValue(membership.line_id));
      if (!row || text(row.origin) !== "LIFECYCLE") continue;
      const slipId = depositSlipId(text(row.source_key));
      const matchId = positiveId(membership.match_id);
      if (slipId === null || matchId === null) continue;
      if (!slipMatchIds.has(slipId)) slipMatchIds.set(slipId, new Set());
      slipMatchIds.get(slipId)?.add(matchId);
    }
    // GL seeding (see comment above): resolve slips from the released GL
    // BANK_JOURNAL lines the same way the cash-only clear does. Best-effort:
    // a failed lookup must not lose the lifecycle-seeded reverts below.
    const resolvedSlips = new Map<number, RawRow>();
    try {
      const journalMatchIds = new Map<string, Set<number>>();
      const journalRefByJournalNo = new Map<string, string>();
      for (const membership of memberships.ledger) {
        const row = ledgerById.get(numberValue(membership.line_id));
        if (!row || text(row.origin) !== "GL" || text(row.source_type) !== "BANK_JOURNAL") continue;
        const journalNo = text(row.source_journal_no);
        const matchId = positiveId(membership.match_id);
        if (!journalNo || matchId === null) continue;
        if (!journalMatchIds.has(journalNo)) journalMatchIds.set(journalNo, new Set());
        journalMatchIds.get(journalNo)?.add(matchId);
        const journalReference = text(row.journal_reference);
        if (journalReference && !journalRefByJournalNo.has(journalNo)) {
          journalRefByJournalNo.set(journalNo, journalReference);
        }
      }
      if (journalMatchIds.size > 0) {
        const attribute = (journalNo: string, slip: RawRow) => {
          const slipId = positiveId(slip.id);
          if (slipId === null) return;
          resolvedSlips.set(slipId, slip);
          if (!slipMatchIds.has(slipId)) slipMatchIds.set(slipId, new Set());
          for (const matchId of journalMatchIds.get(journalNo) ?? []) {
            slipMatchIds.get(slipId)?.add(matchId);
          }
        };
        // Preferred: persisted journal_reference (normalized); feed lookup
        // only for journal numbers it does not resolve.
        const unresolved = new Set<string>();
        try {
          const slipsByReferenceKey = await resolveSlipsByJournalReferences(period, journalRefByJournalNo.values(), signal);
          for (const journalNo of journalMatchIds.keys()) {
            const journalReference = journalRefByJournalNo.get(journalNo) ?? "";
            const slip = journalReference ? slipsByReferenceKey.get(journalReferenceKey(journalReference)) : undefined;
            if (slip) attribute(journalNo, slip);
            else unresolved.add(journalNo);
          }
        } catch {
          for (const journalNo of journalMatchIds.keys()) unresolved.add(journalNo);
        }
        if (unresolved.size > 0) {
          const slipByJournalNo = await resolveSlipsByJournalNos(period, unresolved, signal);
          for (const [journalNo, slip] of slipByJournalNo) attribute(journalNo, slip);
        }
      }
    } catch {
      // Best-effort GL seeding (see comment above): lifecycle slips still revert.
    }
    if (slipMatchIds.size === 0) return;
    const bankLineIds = [...new Set(memberships.bank.map(row => positiveId(row.line_id)).filter((value): value is number => value !== null))];
    const bankRows = bankLineIds.length > 0
      ? await fetchByIds("bank_reconciliation_bank_lines", bankLineIds, "id,reference")
      : [];
    const bankById = new Map(bankRows.map(row => [numberValue(row.id), row]));
    const referencesByMatch = new Map<number, Set<string>>();
    for (const membership of memberships.bank) {
      const matchId = positiveId(membership.match_id);
      const row = bankById.get(numberValue(membership.line_id));
      const reference = row ? text(row.reference) : "";
      if (matchId === null || !reference) continue;
      if (!referencesByMatch.has(matchId)) referencesByMatch.set(matchId, new Set());
      referencesByMatch.get(matchId)?.add(reference);
    }
    const releasedMatchIds = new Set(matches.map(match => positiveId(match.id)).filter((value): value is number => value !== null));
    // Time-window evidence bounds (see comment above): released-match
    // created_at..unmatched_at per match. Fetched rows win; in-memory match
    // rows (activeMatches now selects created_at) fill gaps; the unmatch
    // bound falls back to now (release() committed moments ago). Best-
    // effort: a failed fetch simply disables the time path.
    const matchTimes = new Map<number, { createdAt: number; unmatchedAt: number }>();
    try {
      const fetched = releasedMatchIds.size > 0
        ? await fetchByIds("bank_reconciliation_matches", [...releasedMatchIds], "id,created_at,unmatched_at")
        : [];
      const fetchedById = new Map(fetched.map(row => [numberValue(row.id), row]));
      const nowMs = parseManilaTimestamp(manilaNow());
      for (const matchId of releasedMatchIds) {
        const fetchedRow = fetchedById.get(matchId);
        const inMemory = matches.find(match => positiveId(match.id) === matchId);
        const createdAt = parseManilaTimestamp(text(fetchedRow?.created_at ?? inMemory?.created_at ?? ""));
        const unmatchedAt = parseManilaTimestamp(text(fetchedRow?.unmatched_at ?? inMemory?.unmatched_at ?? ""));
        if (!Number.isNaN(createdAt)) {
          matchTimes.set(matchId, {
            createdAt,
            unmatchedAt: Number.isNaN(unmatchedAt) ? nowMs : unmatchedAt
          });
        }
      }
    } catch {
      // Best-effort (see comment above): reference evidence still applies.
    }
    for (const [slipId, matchIds] of slipMatchIds) {
      try {
        const slip = resolvedSlips.get(slipId) ?? await directusItem<RawRow>("bank_deposit", slipId, {
          fields: "id,status,cleared_by,cleared_at,deposit_reference_no",
          signal
        });
        if (!slip || text(slip.status).toUpperCase() !== "CLEARED") continue;
        const clearedByRaw = slip.cleared_by;
        const clearedBy = clearedByRaw && typeof clearedByRaw === "object" && !Array.isArray(clearedByRaw)
          ? positiveId((clearedByRaw as RawRow).id ?? (clearedByRaw as RawRow).user_id)
          : positiveId(clearedByRaw);
        if (clearedBy !== actorId) continue;
        const reference = text(slip.deposit_reference_no);
        const referenceIdentified = reference === "" || [...matchIds].some(matchId =>
          releasedMatchIds.has(matchId)
          && (referencesByMatch.get(matchId)?.has(reference) || reference.startsWith(`BR-MATCH-${matchId}`))
        );
        // Additional evidence path (reference evidence above stays
        // primary): cleared_by == actor (checked above) AND cleared_at
        // within [released match created_at, unmatch time] for an
        // attributed match. Still requires status CLEARED (checked above).
        const clearedAt = parseManilaTimestamp(text(slip.cleared_at));
        const timeIdentified = !Number.isNaN(clearedAt) && [...matchIds].some(matchId => {
          if (!releasedMatchIds.has(matchId)) return false;
          const times = matchTimes.get(matchId);
          return times !== undefined && clearedAt >= times.createdAt && clearedAt <= times.unmatchedAt;
        });
        if (!referenceIdentified && !timeIdentified) continue;
        await mirrorRevertClearedDepositedSlip(slipId, actorId, signal);
      } catch {
        // Best-effort per slip (see comment above): the unmatch stands.
      }
    }
  } catch {
    // Best-effort by design: reverting must never block the unmatch.
  }
}

async function release(
  period: ReconciliationPeriod,
  matches: MatchRow[],
  actorId: number,
  signal?: AbortSignal
) {
  if (matches.length === 0) return;
  const matchIds = matches.map(match => numberValue(match.id));
  const memberships = await matchMemberships(period.id, matchIds, signal);
  const bankIds = memberships.bank.map(row => numberValue(row.line_id));
  const ledgerIds = memberships.ledger.map(row => numberValue(row.line_id));
  const snapshots = {
    bank: await Promise.all(bankIds.map(id => directusItem<RawRow>("bank_reconciliation_bank_lines", id, {
      fields: "id,treatment,offset_account_id,queued_for_posting",
      signal
    }))),
    ledger: await Promise.all(ledgerIds.map(id => directusItem<RawRow>("bank_reconciliation_ledger_lines", id, {
      fields: "id,ledger_treatment,offset_account_id,queued_for_posting",
      signal
    })))
  };
  const now = manilaNow();
  try {
    for (const [side, ids] of [["bank", bankIds], ["ledger", ledgerIds]] as const) {
      if (ids.length > 0) {
        await directusUpdate(
          side === "bank" ? "bank_reconciliation_bank_lines" : "bank_reconciliation_ledger_lines",
          { id: { _in: ids.join(",") }, period_id: { _eq: period.id } },
          side === "bank"
            ? { treatment: null, offset_account_id: null, queued_for_posting: false }
            : { ledger_treatment: null, offset_account_id: null, queued_for_posting: false },
          { signal }
        );
      }
    }
    for (const side of ["bank", "ledger"] as const) {
      for (const row of side === "bank" ? memberships.bank : memberships.ledger) {
        await directusDelete(`bank_reconciliation_match_${side}_lines`, numberValue(row.id), { signal });
      }
    }
    await directusUpdate(
      "bank_reconciliation_matches",
      { id: { _in: matchIds.join(",") }, period_id: { _eq: period.id } },
      { unmatched_at: now, unmatched_by: actorId },
      { signal }
    );
    const touched = await directusUpdate(
      "bank_reconciliation_periods",
      { id: { _eq: period.id }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
      { version: period.version + 1, updated_by: actorId, updated_at: now },
      { signal }
    );
    if (touched.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
  } catch (error) {
    for (const row of snapshots.bank) {
      if (!row) continue;
      await directusUpdate(
        "bank_reconciliation_bank_lines",
        { id: { _eq: numberValue(row.id) } },
        { treatment: row.treatment ?? null, offset_account_id: row.offset_account_id ?? null, queued_for_posting: row.queued_for_posting ?? false },
        { signal }
      ).catch(() => undefined);
    }
    for (const row of snapshots.ledger) {
      if (!row) continue;
      await directusUpdate(
        "bank_reconciliation_ledger_lines",
        { id: { _eq: numberValue(row.id) } },
        { ledger_treatment: row.ledger_treatment ?? null, offset_account_id: row.offset_account_id ?? null, queued_for_posting: row.queued_for_posting ?? false },
        { signal }
      ).catch(() => undefined);
    }
    for (const row of memberships.bank) {
      await directusCreate("bank_reconciliation_match_bank_lines", { id: row.id, match_id: row.match_id, line_id: row.line_id }, { signal }).catch(() => undefined);
    }
    for (const row of memberships.ledger) {
      await directusCreate("bank_reconciliation_match_ledger_lines", { id: row.id, match_id: row.match_id, line_id: row.line_id }, { signal }).catch(() => undefined);
    }
    for (const match of matches) {
      await directusUpdate(
        "bank_reconciliation_matches",
        { id: { _eq: numberValue(match.id) } },
        { unmatched_at: match.unmatched_at ?? null, unmatched_by: match.unmatched_by ?? null },
        { signal }
      ).catch(() => undefined);
    }
    await directusUpdate(
      "bank_reconciliation_periods",
      { id: { _eq: period.id } },
      { version: period.version },
      { signal }
    ).catch(() => undefined);
    throw error;
  }
  // The BR unmatch committed above; now mirror-revert deposit slips this BR
  // cleared (best-effort — failures are swallowed inside and must not block
  // the unmatch). Checks cleared by a manual match stay CLEARED upstream.
  await revertClearedDepositsOnRelease(period, matches, memberships, actorId, signal).catch(() => undefined);
}

export async function unmatchPeriod(
  periodId: number,
  matchId: number,
  draft: MatchVersionDraft,
  actorId: number,
  signal?: AbortSignal
) {
  const requestId = commandId("UNMATCH", periodId, matchId, draft?.version);
  return withCommandLease({ periodId, requestId, action: "UNMATCH", payload: draft }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, draft?.version);
    const matches = await activeMatches(periodId, signal);
    const match = matches.find(item => numberValue(item.id) === matchId);
    if (!match) throw new BankReconciliationRequestError(404, "Active match not found.");
    if (match.posted) throw new BankReconciliationRequestError(409, "This match has a posted or GL-reserved source. Reverse the entry before unmatching.");
    const before = await history(period, match, signal);
    await release(period, [match], actorId, signal);
    await directusCreate("bank_reconciliation_audit_events", {
      period_id: periodId,
      bank_id: period.bankId,
      actor_id: actorId,
      action: "UNMATCHED",
      occurred_at: manilaNow(),
      before_data: before,
      after_data: null
    }, { signal });
    return result(periodId, signal);
  });
}

export async function undoMatches(
  periodId: number,
  draft: MatchVersionDraft,
  actorId: number,
  signal?: AbortSignal
) {
  const requestId = commandId("UNMATCH_ALL", periodId, draft?.version);
  return withCommandLease({ periodId, requestId, action: "UNMATCH_ALL", payload: draft }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, draft?.version);
    const matches = await activeMatches(periodId, signal);
    const removable = matches.filter(match => !match.posted);
    const before = await Promise.all(removable.map(match => history(period, match, signal)));
    await release(period, removable, actorId, signal);
    if (removable.length > 0) {
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: periodId,
        bank_id: period.bankId,
        actor_id: actorId,
        action: "MATCHES_UNDONE",
        occurred_at: manilaNow(),
        before_data: { matches: before },
        after_data: { undone: removable.length, locked: matches.length - removable.length }
      }, { signal });
    }
    return { ...(await result(periodId, signal)), undone: removable.length, locked: matches.length - removable.length };
  });
}

export async function changeMatchAccount(
  periodId: number,
  matchId: number,
  draft: MatchAccountDraft,
  actorId: number,
  signal?: AbortSignal
) {
  const requestId = commandId("MATCH_ACCOUNT", periodId, matchId, draft?.version, draft?.offsetAccountId);
  return withCommandLease({ periodId, requestId, action: "MATCH_ACCOUNT", payload: draft }, async () => {
    const period = await getPeriod(periodId, null, signal);
    editable(period, draft?.version);
    const matches = await activeMatches(periodId, signal);
    const match = matches.find(item => numberValue(item.id) === matchId);
    if (!match) throw new BankReconciliationRequestError(404, "Active match not found.");
    if (match.posted) throw new BankReconciliationRequestError(409, "This match has a posted or GL-reserved source. Reverse the entry before changing its account.");
    if (text(match.difference_kind) !== "BOOK_ERROR") {
      throw fieldError("offsetAccountId", "Only book-error matches use an offset account.");
    }
    const offset = draft.offsetAccountId == null || draft.offsetAccountId === "" ? null : Number(draft.offsetAccountId);
    if (offset === null || !Number.isSafeInteger(offset) || offset <= 0) {
      throw fieldError("offsetAccountId", "Choose a Pending or Approved offset account different from this bank's Cash in Bank account.");
    }
    const account = await lookupAccount(offset, signal);
    if (!account || !usableAccount(account, period)) {
      throw fieldError("offsetAccountId", "Choose a Pending or Approved offset account different from this bank's Cash in Bank account.");
    }
    const before = { sourceId: matchId, offsetAccountId: match.offset_account_id ?? null };
    await directusUpdate(
      "bank_reconciliation_matches",
      { id: { _eq: matchId }, period_id: { _eq: periodId } },
      { offset_account_id: offset },
      { signal }
    );
    const touched = await directusUpdate(
      "bank_reconciliation_periods",
      { id: { _eq: periodId }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
      { version: period.version + 1, updated_by: actorId, updated_at: manilaNow() },
      { signal }
    );
    if (touched.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
    await directusCreate("bank_reconciliation_audit_events", {
      period_id: periodId,
      bank_id: period.bankId,
      actor_id: actorId,
      action: "OFFSET_ACCOUNT_CHANGED",
      occurred_at: manilaNow(),
      before_data: before,
      after_data: { sourceId: matchId, sourceType: "MATCH", offsetAccountId: offset }
    }, { signal });
    return result(periodId, signal);
  });
}
