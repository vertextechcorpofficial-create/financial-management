import { createHash } from "node:crypto";
import { autoMatch, type AutoItem } from "./auto-matcher";
import type { ReconciliationPeriod } from "../setup-types";
import type { TransactionSide } from "../transaction-types";
import { withCommandLease } from "./commands";
import { directusCreate, directusDelete, directusItem, directusItems, directusUpdate } from "./directus";
import { BankReconciliationRequestError } from "./errors";
import { getPeriod } from "./periods";
import {
  amount,
  matchable,
  money,
  numberValue,
  positiveId,
  reconciliationSummary,
  text,
  usableAccount
} from "./state";
import { manilaNow } from "./time";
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

const MATCH_FIELDS = "id,label,difference,difference_kind,offset_account_id,unmatched_at,unmatched_by";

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

export async function matchPeriod(
  periodId: number,
  draft: MatchDraft,
  actorId: number,
  signal?: AbortSignal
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
  signal?: AbortSignal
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
    const report = {
      groups: created.length,
      passes: found.counts,
      bankLines: found.groups.reduce((sum, group) => sum + group.bank.length, 0),
      ledgerLines: found.groups.reduce((sum, group) => sum + group.ledger.length, 0),
      ambiguousLines: found.ambiguousLines,
      deferredLines: found.deferredLines
    };
    if (created.length > 0) {
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: periodId,
        bank_id: period.bankId,
        actor_id: actorId,
        action: "AUTO_MATCHED",
        occurred_at: manilaNow(),
        before_data: null,
        after_data: { report, matchIds: created.map(match => match.id) }
      }, { signal });
    }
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
