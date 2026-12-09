import { createHash } from "node:crypto";
import type { ReconciliationPeriod } from "../setup-types";
import { withCommandLease } from "./commands";
import { getBankConfiguration } from "./configuration";
import { directusCreate, directusDelete, directusItem, directusItems, directusUpdate } from "./directus";
import { BankReconciliationRequestError } from "./errors";
import { getPeriod } from "./periods";
import {
  dateOnly,
  flag,
  getPeriodBlockers,
  ledgerBookError,
  money,
  numberValue,
  positiveId,
  text
} from "./state";
import { manilaNow } from "./time";

type RawRow = Record<string, unknown>;

export interface LedgerFeed {
  start?: unknown;
  end?: unknown;
  coaId?: unknown;
  rows?: unknown;
}

interface FeedRow {
  source_key: string;
  source_type: string;
  source_id: string;
  source_line_id: string;
  source_leg: string;
  transaction_date: string;
  reference: string;
  description: string;
  coa_id: number;
  debit: string;
  credit: string;
  adjusting_entry_id: number | null;
  journal_no: string | null;
  journal_module: string | null;
  journal_event: string | null;
  journal_reference: string | null;
  reverses_je_no: string | null;
  cents: number;
  voidReview: number;
}

interface Snapshot {
  opening: number;
  closing: number;
  all: FeedRow[];
  current: FeedRow[];
}

interface Copies {
  existing: Map<string, RawRow>;
  attach: Map<string, RawRow>;
  rows: RawRow[];
}

const LEDGER_FIELDS = [
  "id", "period_id", "source_key", "source_type", "source_id", "source_line_id", "source_leg",
  "transaction_date", "reference", "description", "amount", "source_fingerprint", "is_current",
  "carried_from_period_id", "origin", "normalized_reference", "import_batch_id", "excel_row",
  "created_by", "created_at", "deleted_by", "deleted_at", "carried_from_line_id", "ledger_treatment",
  "offset_account_id", "source_journal_no", "source_void_review", "queued_for_posting"
].join(",");

const PERIOD_FIELDS = [
  "id", "version", "ledger_before_adjustments", "ledger_feed_opening", "ledger_feed_expected_lines",
  "ledger_signature", "cash_coa_id", "bank_config_version", "ledger_as_of", "updated_by", "updated_at"
].join(",");

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function referenceKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

function manilaDate(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw.slice(0, 10);
  return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function cents(value: unknown): number {
  return Math.round(numberValue(value) * 100);
}

function centsMoney(value: number): string {
  return (value / 100).toFixed(2);
}

function normalizeRow(row: RawRow): FeedRow {
  const debit = cents(row.debit);
  const credit = cents(row.credit);
  return {
    source_key: String(row.source_key ?? ""),
    source_type: String(row.source_type ?? ""),
    source_id: String(row.source_id ?? ""),
    source_line_id: String(row.source_line_id ?? ""),
    source_leg: String(row.source_leg ?? ""),
    transaction_date: manilaDate(row.transaction_date),
    reference: String(row.reference ?? ""),
    description: String(row.description ?? ""),
    coa_id: Number(row.coa_id),
    debit: centsMoney(debit),
    credit: centsMoney(credit),
    adjusting_entry_id: row.adjusting_entry_id == null ? null : Number(row.adjusting_entry_id),
    journal_no: row.journal_no == null ? null : String(row.journal_no),
    journal_module: row.journal_module == null ? null : String(row.journal_module),
    journal_event: row.journal_event == null ? null : String(row.journal_event),
    journal_reference: row.journal_reference == null ? null : String(row.journal_reference),
    reverses_je_no: row.reverses_je_no == null ? null : String(row.reverses_je_no),
    cents: debit - credit,
    voidReview: 0
  };
}

function signature(rows: FeedRow[]): string {
  const canonical = rows.map(row => {
    const value = {
      adjusting_entry_id: row.adjusting_entry_id,
      coa_id: row.coa_id,
      credit: row.credit,
      debit: row.debit,
      description: row.description,
      journal_event: row.journal_event,
      journal_module: row.journal_module,
      journal_no: row.journal_no,
      journal_reference: row.journal_reference,
      reference: row.reference,
      reverses_je_no: row.reverses_je_no,
      source_id: row.source_id,
      source_key: row.source_key,
      source_leg: row.source_leg,
      source_line_id: row.source_line_id,
      source_type: row.source_type,
      transaction_date: row.transaction_date
    };
    return Object.fromEntries(
      Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    );
  });
  return sha256(JSON.stringify(canonical));
}

function fingerprint(row: FeedRow): string {
  return sha256(`${row.source_key}|${row.transaction_date}|${row.reference}|${row.description}|${row.debit}|${row.credit}`);
}

function depositEvent(row: FeedRow, event: string): boolean {
  return row.journal_module === "deposit"
    && row.journal_event === event
    && Boolean(text(row.journal_reference));
}

function currentLines(all: FeedRow[], start: string): FeedRow[] {
  const journals = new Map<string, FeedRow[]>();
  for (const row of all) {
    if (row.source_type !== "BANK_JOURNAL") continue;
    const number = text(row.journal_no);
    if (!number) continue;
    if (!journals.has(number)) journals.set(number, []);
    journals.get(number)?.push(row);
  }
  const depositOriginals = new Map<string, string[]>();
  for (const [number, lines] of journals) {
    const header = lines[0];
    if (depositEvent(header, "E07")) {
      const reference = text(header.journal_reference);
      if (!depositOriginals.has(reference)) depositOriginals.set(reference, []);
      depositOriginals.get(reference)?.push(number);
    }
  }
  const reversals = new Map<string, string[]>();
  for (const [number, lines] of journals) {
    const header = lines[0];
    let original = text(header.reverses_je_no);
    if (!original && depositEvent(header, "E08")) {
      const candidates = depositOriginals.get(text(header.journal_reference)) ?? [];
      if (candidates.length === 1) original = candidates[0];
    }
    if (original && original !== number && journals.has(original)) {
      if (!reversals.has(original)) reversals.set(original, []);
      reversals.get(original)?.push(number);
    }
  }
  const reversalNumbers = new Set<string>();
  for (const values of reversals.values()) {
    for (const value of values) reversalNumbers.add(value);
  }
  const omitted = new Set<string>();
  const review = new Set<string>();
  for (const [original, candidates] of reversals) {
    if (candidates.length !== 1) continue;
    const reversal = candidates[0];
    if (reversals.has(reversal) || reversalNumbers.has(original)) continue;
    const originalLines = journals.get(original) ?? [];
    const reversalLines = journals.get(reversal) ?? [];
    const effect = originalLines.reduce((sum, row) => sum + row.cents, 0);
    if (effect === 0 || effect + reversalLines.reduce((sum, row) => sum + row.cents, 0) !== 0) continue;
    const originalInWindow = originalLines[0].transaction_date >= start;
    const reversalInWindow = reversalLines[0].transaction_date >= start;
    if (originalInWindow && reversalInWindow) {
      omitted.add(original);
      omitted.add(reversal);
    } else if (originalInWindow !== reversalInWindow) {
      review.add(originalInWindow ? original : reversal);
    }
  }
  return all
    .filter(row => row.transaction_date >= start && row.cents !== 0)
    .filter(row => {
      const journal = row.source_type === "BANK_JOURNAL" ? text(row.journal_no) : "";
      return !journal || !omitted.has(journal);
    })
    .map(row => {
      const journal = row.source_type === "BANK_JOURNAL" ? text(row.journal_no) : "";
      return { ...row, voidReview: journal && review.has(journal) ? 1 : 0 };
    });
}

function buildSnapshot(rows: FeedRow[], start: string): Snapshot {
  const keys = new Set<string>();
  for (const row of rows) {
    if (!row.transaction_date) {
      throw new BankReconciliationRequestError(400, "A posted cash line is missing its accounting date. Review the GL before refreshing.", { ledger: "A posted cash line is missing its accounting date. Review the GL before refreshing." });
    }
    if (keys.has(row.source_key)) {
      throw new BankReconciliationRequestError(400, "A GL source appears more than once. Review the ledger source before refreshing.", { ledger: "A GL source appears more than once. Review the ledger source before refreshing." });
    }
    keys.add(row.source_key);
  }
  const opening = rows.filter(row => row.transaction_date < start).reduce((sum, row) => sum + row.cents, 0);
  const closing = rows.reduce((sum, row) => sum + row.cents, 0);
  return { opening, closing, all: rows, current: currentLines(rows, start) };
}

function sourceKey(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function copyKey(row: RawRow, amount: number): string | null {
  const reference = referenceKey(text(row.reference));
  return reference ? `${dateOnly(row.transaction_date)}|${reference}|${money(amount / 100)}` : null;
}

function sourceCopyKey(row: FeedRow): string | null {
  const reference = referenceKey(row.reference);
  return reference ? `${row.transaction_date}|${reference}|${money(row.cents / 100)}` : null;
}

function sameCashMovement(existing: RawRow, source: FeedRow): boolean {
  return dateOnly(existing.transaction_date) === source.transaction_date
    && cents(existing.amount) === source.cents;
}

async function reconcileCopies(
  period: ReconciliationPeriod,
  snapshot: Snapshot,
  signal?: AbortSignal
): Promise<Copies> {
  const [rows, matches] = await Promise.all([
    directusItems<RawRow>("bank_reconciliation_ledger_lines", {
      "filter[period_id][_eq]": String(period.id),
      fields: LEDGER_FIELDS,
      sort: "id",
      limit: "-1"
    }, { signal }),
    directusItems<RawRow>("bank_reconciliation_matches", {
      "filter[period_id][_eq]": String(period.id),
      "filter[unmatched_at][_null]": "true",
      fields: "id,label",
      limit: "-1"
    }, { signal })
  ]);
  const matchIds = matches.map(match => positiveId(match.id)).filter((value): value is number => value !== null);
  const memberships = matchIds.length > 0
    ? await directusItems<RawRow>("bank_reconciliation_match_ledger_lines", {
      "filter[match_id][_in]": matchIds.join(","),
      fields: "match_id,line_id",
      limit: "-1"
    }, { signal })
    : [];
  const labels = new Map(matches.map(match => [numberValue(match.id), text(match.label)]));
  const labelByLine = new Map<number, string>();
  for (const membership of memberships) {
    const label = labels.get(numberValue(membership.match_id));
    if (label) labelByLine.set(numberValue(membership.line_id), label);
  }

  const history = new Map(snapshot.all.map(row => [row.source_key, row]));
  const incoming = new Map(snapshot.current.map(row => [row.source_key, row]));
  const bySource = new Map<string, RawRow>();
  const candidates = new Map<string, RawRow[]>();
  const affected = new Set<string>();
  for (const row of rows) {
    const key = sourceKey(row.source_key);
    if (key) {
      bySource.set(key, row);
      if (row.carried_from_period_id != null && flag(row.is_current) && row.deleted_at == null) {
        const original = history.get(key);
        if (!original || !sameCashMovement(row, original) || incoming.has(key)) {
          throw new BankReconciliationRequestError(400, "A carried GL source changed or disappeared after its closed snapshot. Review the source correction before refreshing.", { ledger: "A carried GL source changed or disappeared after its closed snapshot. Review the source correction before refreshing." });
        }
      } else {
        const label = labelByLine.get(numberValue(row.id));
        if (label) {
          const source = incoming.get(key);
          if (!source || !sameCashMovement(row, source)) affected.add(label);
        }
      }
    } else if (flag(row.is_current) && row.deleted_at == null && row.carried_from_period_id == null && !ledgerBookError(row)) {
      const candidate = copyKey(row, cents(row.amount));
      if (candidate) {
        if (!candidates.has(candidate)) candidates.set(candidate, []);
        candidates.get(candidate)?.push(row);
      }
    }
  }
  const byReference = new Map<string, string[]>();
  for (const [key, row] of incoming) {
    const candidate = sourceCopyKey(row);
    if (!candidate) continue;
    if (!byReference.has(candidate)) byReference.set(candidate, []);
    byReference.get(candidate)?.push(key);
  }
  const attach = new Map<string, RawRow>();
  for (const [candidate, keys] of byReference) {
    const copies = candidates.get(candidate) ?? [];
    if (keys.length !== 1 || copies.length !== 1 || bySource.has(keys[0])) continue;
    const key = keys[0];
    const copy = copies[0];
    const source = incoming.get(key);
    if (!source) continue;
    const label = labelByLine.get(numberValue(copy.id));
    if (label && (text(copy.reference) !== source.reference || text(copy.description) !== source.description)) {
      affected.add(label);
    } else {
      attach.set(key, copy);
    }
  }
  if (affected.size > 0) {
    throw new BankReconciliationRequestError(400, `Refresh stopped: matched ledger sources would change or disappear in ${[...affected].sort().join(", ")}. Unmatch affected groups before refreshing. Posted groups must be reversed first.`, { ledger: `Refresh stopped: matched ledger sources would change or disappear in ${[...affected].sort().join(", ")}. Unmatch affected groups before refreshing. Posted groups must be reversed first.` });
  }
  return { existing: bySource, attach, rows };
}

export function previewRefresh(feed: LedgerFeed) {
  const start = manilaDate(feed.start);
  const end = manilaDate(feed.end);
  const rows = Array.isArray(feed.rows) ? feed.rows as RawRow[] : [];
  const snapshot = buildSnapshot(rows.map(normalizeRow), start);
  return {
    start,
    end,
    opening: centsMoney(snapshot.opening),
    closing: centsMoney(snapshot.closing),
    current: snapshot.current.map(row => ({
      source_key: row.source_key,
      transaction_date: row.transaction_date,
      amount: centsMoney(row.cents),
      voidReview: row.voidReview
    }))
  };
}

async function restore(
  periodId: number,
  periodBefore: RawRow,
  rows: RawRow[],
  createdIds: number[],
  signal?: AbortSignal
) {
  for (const id of createdIds) {
    await directusDelete("bank_reconciliation_ledger_lines", id, { signal }).catch(() => undefined);
  }
  for (const row of rows) {
    const id = numberValue(row.id);
    if (!id) continue;
    const payload = { ...row };
    delete payload.id;
    await directusUpdate("bank_reconciliation_ledger_lines", { id: { _eq: id } }, payload, { signal }).catch(() => undefined);
  }
  await directusUpdate(
    "bank_reconciliation_periods",
    { id: { _eq: periodId } },
    {
      version: periodBefore.version,
      ledger_before_adjustments: periodBefore.ledger_before_adjustments ?? null,
      ledger_feed_opening: periodBefore.ledger_feed_opening ?? null,
      ledger_feed_expected_lines: periodBefore.ledger_feed_expected_lines ?? null,
      ledger_signature: periodBefore.ledger_signature ?? null,
      cash_coa_id: periodBefore.cash_coa_id ?? null,
      bank_config_version: periodBefore.bank_config_version ?? null,
      ledger_as_of: periodBefore.ledger_as_of ?? null,
      updated_by: periodBefore.updated_by ?? null,
      updated_at: periodBefore.updated_at ?? null
    },
    { signal }
  ).catch(() => undefined);
}

export async function refreshLedger(
  periodId: number,
  version: unknown,
  feed: LedgerFeed,
  actorId: number,
  signal?: AbortSignal
): Promise<ReconciliationPeriod & { changedSources: number }> {
  const requestId = createHash("sha256").update(`LEDGER_REFRESH|${periodId}|${version}`).digest("hex").slice(0, 36);
  return withCommandLease({ periodId, requestId, action: "LEDGER_REFRESH", payload: { version } }, async () => {
    const period = await getPeriod(periodId, null, signal);
    if (period.status !== "OPEN") throw new BankReconciliationRequestError(409, "This reconciliation period is closed.");
    if (version === null || version === undefined || Number(version) !== period.version) {
      throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
    }
    const bank = await getBankConfiguration(period.bankId, signal);
    const blockers = getPeriodBlockers({ ...period, id: period.id, bank_id: period.bankId, company_id: period.companyId, currency: period.currency, period_end: period.periodEnd, cash_coa_id: null, bank_config_version: null }, bank);
    if (blockers.length > 0) {
      throw new BankReconciliationRequestError(400, blockers.join(" "), { ledger: blockers.join(" ") });
    }
    const start = manilaDate(feed.start);
    const end = manilaDate(feed.end);
    const coaId = positiveId(feed.coaId);
    if (!start || !end || !coaId) throw new BankReconciliationRequestError(503, "The GL feed response is invalid.");
    if (coaId !== bank.glCoaId) throw new BankReconciliationRequestError(409, "The GL feed changed. Reload the period.");
    const rows = Array.isArray(feed.rows) ? feed.rows as RawRow[] : [];
    const normalized = rows.map(normalizeRow);
    const snapshot = buildSnapshot(normalized, start);
    const copies = await reconcileCopies(period, snapshot, signal);
    const periodBefore = await directusItem<RawRow>("bank_reconciliation_periods", periodId, {
      fields: PERIOD_FIELDS,
      signal
    });
    if (!periodBefore) throw new BankReconciliationRequestError(404, "Period not found.");

    const createdIds: number[] = [];
    const changedIds = copies.rows
      .filter(row => row.source_key != null && row.carried_from_period_id == null)
      .map(row => numberValue(row.id))
      .filter(id => id > 0);
    try {
      if (changedIds.length > 0) {
        await directusUpdate(
          "bank_reconciliation_ledger_lines",
          { id: { _in: changedIds.join(",") }, period_id: { _eq: periodId } },
          { is_current: 0 },
          { signal }
        );
      }
      let changed = 0;
      let restored = 0;
      const now = manilaNow();
      for (const row of snapshot.current) {
        const key = row.source_key;
        const existing = copies.existing.get(key);
        if (existing && existing.carried_from_period_id != null) continue;
        const hash = fingerprint(row);
        if (existing && hash !== text(existing.source_fingerprint)) changed += 1;
        if (existing && existing.deleted_at != null) restored += 1;
        const copy = copies.attach.get(key);
        let target = existing ?? copy;
        if (copy) {
          await directusUpdate(
            "bank_reconciliation_ledger_lines",
            { id: { _eq: numberValue(copy.id) } },
            {
              source_key: row.source_key,
              source_type: row.source_type,
              source_id: row.source_id,
              source_line_id: row.source_line_id,
              source_leg: row.source_leg,
              source_fingerprint: hash
            },
            { signal }
          );
          await directusCreate("bank_reconciliation_audit_events", {
            period_id: periodId,
            bank_id: period.bankId,
            actor_id: actorId,
            action: "GL_SOURCE_ATTACHED",
            occurred_at: now,
            before_data: copy,
            after_data: { lineId: copy.id, sourceKey: key }
          }, { signal });
          target = copy;
        }
        const payload: RawRow = {
          source_key: row.source_key,
          source_type: row.source_type,
          source_id: row.source_id,
          source_line_id: row.source_line_id,
          source_leg: row.source_leg,
          transaction_date: row.transaction_date,
          reference: row.reference,
          description: row.description,
          amount: centsMoney(row.cents),
          source_fingerprint: hash,
          is_current: 1,
          normalized_reference: referenceKey(row.reference),
          source_journal_no: row.journal_no,
          source_void_review: row.voidReview,
          deleted_at: null,
          deleted_by: null
        };
        if (target) {
          await directusUpdate(
            "bank_reconciliation_ledger_lines",
            { id: { _eq: numberValue(target.id) }, period_id: { _eq: periodId } },
            payload,
            { signal }
          );
        } else {
          const created = await directusCreate<RawRow>("bank_reconciliation_ledger_lines", {
            ...payload,
            period_id: periodId,
            origin: "GL",
            created_by: actorId,
            created_at: now
          }, { signal });
          const id = positiveId(created.id);
          if (!id) throw new BankReconciliationRequestError(503, "Directus did not return the created ledger line.");
          createdIds.push(id);
        }
      }
      const newSignature = signature(snapshot.all);
      const nextVersion = period.version + 1;
      const updated = await directusUpdate(
        "bank_reconciliation_periods",
        { id: { _eq: periodId }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
        {
          ledger_before_adjustments: centsMoney(snapshot.closing),
          ledger_feed_opening: centsMoney(snapshot.opening),
          ledger_feed_expected_lines: snapshot.current.length,
          ledger_signature: newSignature,
          cash_coa_id: bank.glCoaId,
          bank_config_version: bank.version,
          ledger_as_of: now,
          version: nextVersion,
          updated_by: actorId,
          updated_at: now
        },
        { signal }
      );
      if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: periodId,
        bank_id: period.bankId,
        actor_id: actorId,
        action: "LEDGER_REFRESHED",
        occurred_at: now,
        before_data: null,
        after_data: {
          rows: snapshot.current.length,
          changedSources: changed,
          restoredSources: restored,
          balance: centsMoney(snapshot.closing),
          openingGlBalance: centsMoney(snapshot.opening),
          from: start,
          through: end
        }
      }, { signal });
      const result = await getPeriod(periodId, null, signal);
      return Object.assign(result, { changedSources: changed });
    } catch (error) {
      await restore(periodId, periodBefore, copies.rows, createdIds, signal);
      throw error;
    }
  });
}
