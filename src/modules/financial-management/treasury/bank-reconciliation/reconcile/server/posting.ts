import { createHash } from "node:crypto";
import type { ReconciliationPeriod } from "../setup-types";
import type { AccountReference } from "../../reference-types";
import { actorDepartmentId } from "./actor-department";
import { directusItem, directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import {
  amount,
  bankMemoOffsetMatches,
  bankMemoOffsetPrompt,
  dateOnly,
  flag,
  ledgerBookError,
  memoOffsetMatches,
  memoOffsetSide,
  money,
  numberValue,
  offsetAccountReference,
  positiveId,
  queued,
  reconciliationSummary,
  standaloneAdjustment,
  text,
  usableAccount
} from "./state";
import { loadTransactionRows } from "./transactions";

type RawRow = Record<string, unknown>;

interface DateState {
  override: string | null;
  effective: string | null;
  min: string | null;
  max: string | null;
  valid: boolean;
  message: string;
}

interface PostingEntry extends RawRow {
  key: string;
  sourceType: string;
  sourceId: number;
  sourceLabel: string;
  sourceDate: string | null;
  lines: RawRow[];
  status: string;
  issues: string[];
}

interface JournalRow {
  id?: unknown;
  je_number?: unknown;
  snapshot?: unknown;
  lifecycle?: unknown;
  kind?: unknown;
  reverses_id?: unknown;
  reversed_by_id?: unknown;
  source_type?: unknown;
  source_id?: unknown;
  source_hash?: unknown;
  gl_status?: unknown;
  posting_date?: unknown;
  last_error?: unknown;
  company_id?: unknown;
}

interface LinkRow {
  adjusting_entry_id?: unknown;
  source_type?: unknown;
  source_id?: unknown;
  workbench_journal_id?: unknown;
}

interface AdjustingRow {
  id?: unknown;
  je_no?: unknown;
  transaction_date?: unknown;
  description?: unknown;
  posted_by?: unknown;
  date_posted?: unknown;
  status?: unknown;
}

interface DetailRow {
  aje_id?: unknown;
  debit?: unknown;
  credit?: unknown;
  coa_id?: unknown;
}

const JOURNAL_FIELDS = [
  "id", "je_number", "snapshot", "lifecycle", "kind", "reverses_id", "reversed_by_id",
  "source_type", "source_id", "source_hash", "gl_status", "posting_date", "last_error", "company_id"
].join(",");

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, item]) => [key, canonical(item)])
    );
  }
  return value;
}

function hash(value: unknown): string {
  return sha256(JSON.stringify(canonical(value)));
}

function objectValue(value: unknown): RawRow | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as RawRow;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as RawRow : null;
  } catch {
    return null;
  }
}

function cents(value: unknown): number {
  return Math.round(numberValue(value) * 100);
}

function centsMoney(value: number | null): string | null {
  return value === null ? null : (value / 100).toFixed(2);
}

function postedTimestamp(value: unknown): string | null {
  const raw = text(value);
  return raw ? raw.replace("T", " ").replace(/\.\d+/, "").replace(/Z$/, "") : null;
}

function dateState(periodEnd: string | null, stored: string | null): DateState {
  const effective = stored ?? periodEnd;
  const min = periodEnd ? `${periodEnd.slice(0, 7)}-01` : null;
  const valid = periodEnd !== null
    && effective !== null
    && effective >= min!
    && effective <= periodEnd;
  return {
    override: stored,
    effective,
    min,
    max: periodEnd,
    valid,
    message: valid
      ? ""
      : periodEnd === null
        ? "Set the period end date in Reconcile."
        : `Posting date must be between ${min} and ${periodEnd}. The saved date has been retained; choose a valid date.`
  };
}

function cashReady(period: ReconciliationPeriod): boolean {
  const account = period.bank.account;
  return Boolean(account
    && ["pending", "approved"].includes(text(account.status).toLowerCase())
    && account.classification === "BS / CURRENT ASSETS");
}

function source(type: string, id: number, label: string, sourceDate: string | null): RawRow {
  return { key: `${type}:${id}`, sourceType: type, sourceId: id, sourceLabel: label, sourceDate };
}

function journalLine(account: AccountReference | null, debit: number, credit: number, role: string | null, departmentId: number | null = null): RawRow {
  return { account, debit: centsMoney(debit), credit: centsMoney(credit), role, departmentId };
}

function entryDate(raw: RawRow): string | null {
  return dateOnly(raw.transaction_date);
}

async function accountMap(coaIds: number[], signal?: AbortSignal) {
  const unique = [...new Set(coaIds.filter(id => Number.isSafeInteger(id) && id > 0))];
  if (unique.length === 0) return new Map<number, RawRow>();
  const [accounts, bsis, types] = await Promise.all([
    directusItems<RawRow>("chart_of_accounts", {
      "filter[coa_id][_in]": unique.join(","),
      fields: "coa_id,gl_code,account_title,status,bsis_code,account_type",
      limit: "-1"
    }, { signal }),
    directusItems<RawRow>("bsis_types", { fields: "id,bsis_code", limit: "-1" }, { signal }),
    directusItems<RawRow>("account_types", { fields: "id,account_name", limit: "-1" }, { signal })
  ]);
  const bsisMap = new Map(bsis.map(row => [numberValue(row.id), text(row.bsis_code)]));
  const typeMap = new Map(types.map(row => [numberValue(row.id), text(row.account_name)]));
  return new Map(accounts.map(account => [
    numberValue(account.coa_id),
    {
      coa_id: account.coa_id,
      gl_code: account.gl_code,
      account_title: account.account_title,
      coa_status: account.status,
      classification: `${bsisMap.get(numberValue(account.bsis_code)) ?? ""} / ${typeMap.get(numberValue(account.account_type)) ?? ""}`
    }
  ]));
}

function postingAccount(row: RawRow): AccountReference | null {
  const id = positiveId(row.coa_id);
  if (!id) return null;
  return {
    id,
    code: text(row.gl_code),
    name: text(row.account_title),
    status: text(row.coa_status),
    classification: text(row.classification)
  };
}

function draft(
  type: string,
  id: number,
  label: string,
  sourceDate: string | null,
  signedCents: number,
  explanation: string,
  row: RawRow,
  period: ReconciliationPeriod,
  postingDate: string | null,
  effectiveDepartmentId: number | null
): PostingEntry {
  const result = source(type, id, label, sourceDate) as PostingEntry;
  const cash = period.bank.account;
  const offset = offsetAccountReference(row);
  const up = signedCents > 0;
  const absolute = Math.abs(signedCents);
  const issues: string[] = [];
  if (!cashReady(period)) issues.push("Configure a Pending or Approved Current Assets Cash in Bank account in Reconcile.");
  if (!usableAccount(row, period)) {
    issues.push("Choose a Pending or Approved offset account different from Cash in Bank in Reconcile.");
  } else if (type === "BANK_LINE" && !bankMemoOffsetMatches(row, signedCents / 100)) {
    issues.push(bankMemoOffsetPrompt(signedCents / 100));
  } else if (type === "LEDGER_LINE" && !memoOffsetMatches(row, signedCents / 100)) {
    issues.push(`Choose an offset account with a ${memoOffsetSide(signedCents / 100).toLowerCase()} normal balance in Reconcile.`);
  }
  const departmentId = effectiveDepartmentId;
  if (departmentId === null && [cash, offset].some(account => text(account?.classification).toUpperCase().startsWith("IS"))) {
    issues.push("No posting department is configured for this period.");
  }
  Object.assign(result, {
    status: issues.length === 0 ? "READY" : "NEEDS_ACCOUNT",
    journalId: null,
    journalNumber: null,
    departmentId,
    date: postingDate,
    explanation,
    issues,
    postedBy: null,
    postedAt: null,
    lines: [
      journalLine(up ? cash : offset, absolute, 0, up ? "CASH" : "OFFSET", departmentId),
      journalLine(up ? offset : cash, 0, absolute, up ? "OFFSET" : "CASH", departmentId)
    ]
  });
  return result;
}

function totalCents(rows: RawRow[]): number {
  return rows.reduce((sum, row) => sum + cents(row.amount), 0);
}

function journalSnapshot(journal: JournalRow): RawRow {
  return objectValue(journal.snapshot) ?? {};
}

async function closedPosting(
  periodId: number,
  closureId: number | null,
  signal?: AbortSignal
): Promise<RawRow> {
  const period = await getPeriod(periodId, closureId, signal);
  const raw = await directusItem<RawRow>("bank_reconciliation_periods", periodId, {
    fields: "id,status,current_closure_id",
    signal
  });
  const chosen = closureId ?? positiveId(raw?.current_closure_id);
  if (chosen === null) {
    throw new BankReconciliationRequestError(409, "This closed period has no preserved snapshot. Its history cannot be reconstructed from current GL data.");
  }
  const closure = await directusItem<RawRow>("bank_reconciliation_closures", chosen, {
    fields: "id,period_id,schema_version,snapshot",
    signal
  });
  if (!closure || numberValue(closure.period_id) !== periodId) {
    throw new BankReconciliationRequestError(404, "Closure revision not found.");
  }
  if (Number(closure.schema_version) !== 1) {
    throw new BankReconciliationRequestError(409, "This closure snapshot version is not supported.");
  }
  const snapshot = objectValue(closure.snapshot);
  const posting = objectValue(snapshot?.posting);
  if (!posting) throw new BankReconciliationRequestError(503, "This closure snapshot is invalid.");
  posting.period = period;
  if (!("department" in posting)) posting.department = null;
  posting.closureEligibility = { canClose: false, blockers: ["This is a closed reconciliation snapshot."] };
  const entries = Array.isArray(posting.entries) ? posting.entries as RawRow[] : [];
  for (const entry of entries) {
    for (const key of ["canPost", "canReverse", "canRetry", "canExport", "canVerify", "canWithdraw"]) {
      entry[key] = false;
    }
  }
  return posting;
}

export async function getPosting(
  periodId: number,
  closureId: number | null = null,
  signal?: AbortSignal,
  includeReserved = false,
  actorId: number | null = null
): Promise<RawRow> {
  const raw = await directusItem<RawRow>("bank_reconciliation_periods", periodId, {
    fields: "id,status,current_closure_id,period_end,posting_date,department_id,cash_coa_id,company_id,currency",
    signal
  });
  if (!raw) throw new BankReconciliationRequestError(404, "Reconciliation period not found.");
  if (closureId !== null || text(raw.status) === "CLOSED") {
    return closedPosting(periodId, closureId, signal);
  }

  const period = await getPeriod(periodId, null, signal);
  const effectiveDepartmentId = period.departmentId ?? await actorDepartmentId(actorId, signal);
  const periodEnd = period.periodEnd;
  const dates = dateState(periodEnd, dateOnly(raw.posting_date));
  const bankRows = await loadTransactionRows(period, "BANK", true, signal);
  const ledgerRows = await loadTransactionRows(period, "LEDGER", period.ledgerBalance !== null, signal);
  const proof = reconciliationSummary(period, bankRows, ledgerRows);
  const sources = new Map<string, RawRow>();
  const entries: PostingEntry[] = [];
  const groups = new Map<number, RawRow>();
  const bankMembers = new Map<number, RawRow[]>();
  const ledgerMembers = new Map<number, RawRow[]>();

  for (const row of bankRows) {
    const lineId = numberValue(row.id);
    const ref = text(row.reference);
    const item = source("BANK_LINE", lineId, `Bank memo ${ref || `#${lineId}`}`, entryDate(row));
    sources.set(`BANK_LINE:${lineId}`, item);
    if (row.match_id != null) {
      const matchId = numberValue(row.match_id);
      if (!groups.has(matchId)) groups.set(matchId, row);
      if (!bankMembers.has(matchId)) bankMembers.set(matchId, []);
      bankMembers.get(matchId)?.push(row);
    } else if (standaloneAdjustment(row, false) && queued(row) && !flag(row.workbench_posted) && cents(row.amount) !== 0) {
      entries.push(draft(
        "BANK_LINE",
        lineId,
        text(item.sourceLabel),
        entryDate(row),
        cents(row.amount),
        `${ref ? `${ref} · ` : ""}${text(row.description)}`,
        row,
        period,
        dates.effective,
        effectiveDepartmentId
      ));
    }
  }
  for (const row of ledgerRows) {
    if (row.match_id != null) {
      const matchId = numberValue(row.match_id);
      if (!ledgerMembers.has(matchId)) ledgerMembers.set(matchId, []);
      ledgerMembers.get(matchId)?.push(row);
    }
  }
  for (const row of ledgerRows) {
    if (row.match_id != null || !ledgerBookError(row)) continue;
    const lineId = numberValue(row.id);
    const ref = text(row.reference);
    const sourceDate = entryDate(row);
    const label = `Ledger book error ${ref || `#${lineId}`}`;
    sources.set(`LEDGER_LINE:${lineId}`, source("LEDGER_LINE", lineId, label, sourceDate));
    if (queued(row) && !flag(row.workbench_posted)) {
      entries.push(draft("LEDGER_LINE", lineId, label, sourceDate, cents(row.amount), text(row.description), row, period, dates.effective, effectiveDepartmentId));
    }
  }
  for (const [matchId, row] of groups) {
    const books = ledgerMembers.get(matchId) ?? [];
    const sourceDate = books.length > 0 ? entryDate(books[0]) : entryDate(row);
    const label = `Book error ${text(row.match_label)}`;
    sources.set(`MATCH:${matchId}`, source("MATCH", matchId, label, sourceDate));
    if (text(row.match_kind) === "BOOK_ERROR" && !flag(row.workbench_posted) && cents(row.match_difference) !== 0) {
      const ref = books.length > 0 ? text(books[0].reference) : "";
      const explanation = `Correct ${ref || text(row.match_label)}: recorded ${money(totalCents(books) / 100)}, cleared ${money(totalCents(bankMembers.get(matchId) ?? []) / 100)}`;
      entries.push(draft("MATCH", matchId, label, sourceDate, cents(row.match_difference), explanation, row, period, dates.effective, effectiveDepartmentId));
    }
  }

  for (const entry of entries) {
    const fingerprint: RawRow = {
      company: period.companyId,
      currency: period.currency,
      sourceType: entry.sourceType,
      sourceId: entry.sourceId,
      date: entry.date,
      explanation: entry.explanation,
      lines: entry.lines.map(line => ({
        account: line.account,
        debit: line.debit,
        credit: line.credit,
        role: line.role
      }))
    };
    if (entry.sourceType === "MATCH") {
      const members: RawRow[] = [];
      for (const row of bankMembers.get(entry.sourceId) ?? []) {
        members.push({ side: "BANK", id: row.id, amount: money(amount(row.amount)) });
      }
      for (const row of ledgerMembers.get(entry.sourceId) ?? []) {
        members.push({ side: "LEDGER", id: row.id, amount: money(amount(row.amount)) });
      }
      fingerprint.members = members;
    }
    entry.sourceHash = hash(fingerprint);
    entry.canPost = period.status === "OPEN"
      && dates.valid
      && entry.status === "READY"
      && period.ledgerBlockers.length === 0;
  }

  const [links, journals, postingRequests] = await Promise.all([
    directusItems<LinkRow>("bank_reconciliation_gl_links", {
      "filter[period_id][_eq]": String(periodId),
      fields: "adjusting_entry_id,source_type,source_id,workbench_journal_id",
      limit: "-1"
    }, { signal }),
    directusItems<JournalRow>("bank_reconciliation_journals", {
      "filter[period_id][_eq]": String(periodId),
      fields: JOURNAL_FIELDS,
      limit: "-1"
    }, { signal }),
    directusItems<RawRow>("bank_reconciliation_posting_requests", {
      "filter[period_id][_eq]": String(periodId),
      "filter[action][_eq]": "EXPORT",
      "filter[state][_eq]": "PREPARED",
      fields: "journal_ids",
      limit: "-1"
    }, { signal })
  ]);
  const journalById = new Map<number, JournalRow>();
  for (const journal of journals) {
    const id = positiveId(journal.id);
    if (id) journalById.set(id, journal);
  }
  const activeReversals = new Set<number>();
  for (const journal of journals) {
    if (text(journal.lifecycle) === "ACTIVE" && journal.reverses_id != null) {
      activeReversals.add(numberValue(journal.reverses_id));
    }
  }
  const exporting = new Set<number>();
  for (const request of postingRequests) {
    const rawIds = request.journal_ids;
    const values = Array.isArray(rawIds)
      ? rawIds
      : typeof rawIds === "string"
        ? (() => {
          try {
            const parsed = JSON.parse(rawIds);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
        : [];
    for (const value of values) {
      const id = positiveId(value);
      if (id) exporting.add(id);
    }
  }

  const adjustingIds = [...new Set(links.map(link => positiveId(link.adjusting_entry_id)).filter((value): value is number => value !== null))];
  const adjustingRows = adjustingIds.length > 0
    ? await directusItems<AdjustingRow>("adjusting_entries", {
      "filter[id][_in]": adjustingIds.join(","),
      fields: "id,je_no,transaction_date,description,posted_by,date_posted,status",
      limit: "-1"
    }, { signal })
    : [];
  const adjusting = new Map(adjustingRows.map(row => [numberValue(row.id), row]));
  const postedAdjustingIds = adjustingRows.filter(row => text(row.status) === "Posted").map(row => numberValue(row.id));
  const details = postedAdjustingIds.length > 0
    ? await directusItems<DetailRow>("adjusting_entry_details", {
      "filter[aje_id][_in]": postedAdjustingIds.join(","),
      fields: "aje_id,debit,credit,coa_id,department_id",
      limit: "-1"
    }, { signal })
    : [];
  const detailCoaIds = details.map(row => positiveId(row.coa_id)).filter((value): value is number => value !== null);
  const accounts = await accountMap(detailCoaIds, signal);
  const detailsByAje = new Map<number, RawRow[]>();
  for (const detail of details) {
    const id = numberValue(detail.aje_id);
    if (!detailsByAje.has(id)) detailsByAje.set(id, []);
    detailsByAje.get(id)?.push({
      ...detail,
      ...(accounts.get(numberValue(detail.coa_id)) ?? {})
    });
  }
  const postedBy = [...new Set(adjustingRows.map(row => positiveId(row.posted_by)).filter((value): value is number => value !== null))];
  const users = postedBy.length > 0
    ? await directusItems<RawRow>("user", {
      "filter[user_id][_in]": postedBy.join(","),
      fields: "user_id,user_fname,user_mname,user_lname",
      limit: "-1"
    }, { signal })
    : [];
  const userNames = new Map(users.map(row => [
    numberValue(row.user_id),
    [row.user_fname, row.user_mname, row.user_lname].map(value => text(value)).filter(Boolean).join(" ")
  ]));

  const cash = raw.cash_coa_id == null ? period.bank.glCoaId : numberValue(raw.cash_coa_id);
  let cashEffect: number | null = 0;
  for (const detail of details) {
    if (cash !== null && numberValue(detail.coa_id) === cash) {
      cashEffect += cents(detail.debit) - cents(detail.credit);
    }
  }

  let postedCount = 0;
  for (const link of links) {
    const adjustingRow = adjusting.get(numberValue(link.adjusting_entry_id));
    if (!adjustingRow || text(adjustingRow.status) !== "Posted") continue;
    const journalId = numberValue(adjustingRow.id);
    const journal = link.workbench_journal_id == null ? undefined : journalById.get(numberValue(link.workbench_journal_id));
    const sourceKey = `${text(link.source_type)}:${numberValue(link.source_id)}`;
    const original = sources.get(sourceKey);
    const saved = journal ? journalSnapshot(journal) : {};
    const e: RawRow = {
      ...(original ?? source("JOURNAL", journalId, "Linked journal", dateOnly(adjustingRow.transaction_date))),
      ...saved,
      key: `JOURNAL:${journalId}`,
      canPost: false,
      status: "POSTED",
      journalId,
      journalNumber: adjustingRow.je_no,
      date: dateOnly(adjustingRow.transaction_date),
      explanation: text(adjustingRow.description),
      issues: [],
      postedBy: userNames.get(numberValue(adjustingRow.posted_by)) || (adjustingRow.posted_by == null ? null : `User #${adjustingRow.posted_by}`),
      postedAt: postedTimestamp(adjustingRow.date_posted),
      lines: (detailsByAje.get(journalId) ?? []).map(detail => journalLine(
        postingAccount(detail),
        cents(detail.debit),
        cents(detail.credit),
        null,
        detail.department_id == null ? null : numberValue(detail.department_id)
      ))
    };
    e.workbenchId = journal?.id ?? null;
    e.workbenchNumber = journal?.je_number ?? null;
    e.glStatus = "POSTED";
    e.importReference = journal == null ? null : `BR-${period.companyId}-${text(journal.je_number)}`;
    e.reversesNumber = journal?.reverses_id == null ? null : journalById.get(numberValue(journal.reverses_id))?.je_number ?? null;
    e.reversedByNumber = journal?.reversed_by_id == null ? null : journalById.get(numberValue(journal.reversed_by_id))?.je_number ?? null;
    if (text(journal?.lifecycle) === "REVERSED") e.status = "REVERSED";
    else if (text(journal?.kind) === "REVERSAL") e.status = "REVERSAL";
    e.canReverse = journal != null
      && e.status === "POSTED"
      && !activeReversals.has(numberValue(journal.id))
      && period.status === "OPEN"
      && dates.valid;
    entries.push(e as PostingEntry);
    postedCount += 1;
  }

  for (const journal of journals) {
    if (text(journal.gl_status) === "POSTED") continue;
    const saved = journalSnapshot(journal);
    const e: RawRow = { ...saved };
    const sourceKey = `${text(journal.source_type)}:${numberValue(journal.source_id)}`;
    const current = entries.find(entry => entry.key === sourceKey);
    const memoNeedsAccount = current != null
      && text(journal.source_type) === "BANK_LINE"
      && text(journal.kind) === "ADJUSTMENT"
      && current.status === "NEEDS_ACCOUNT";
    const active = text(journal.lifecycle) === "ACTIVE";
    const same = current != null && !memoNeedsAccount && text(journal.source_hash) === text(current.sourceHash);
    if (active && current && (same || ["PENDING", "EXPORTED"].includes(text(journal.gl_status)))) {
      if (!includeReserved) entries.splice(entries.indexOf(current), 1);
    }
    e.key = `WORKBENCH:${numberValue(journal.id)}`;
    e.workbenchId = journal.id;
    e.workbenchNumber = journal.je_number;
    e.glStatus = journal.gl_status;
    e.status = active ? journal.gl_status : journal.lifecycle;
    e.journalId = null;
    e.journalNumber = null;
    e.date = dateOnly(journal.posting_date);
    e.importReference = `BR-${period.companyId}-${text(journal.je_number)}`;
    e.reversesNumber = journal.reverses_id == null ? null : journalById.get(numberValue(journal.reverses_id))?.je_number ?? null;
    e.lastError = journal.last_error ?? null;
    e.canPost = false;
    if (active && memoNeedsAccount) e.issues = current?.issues ?? [];
    const reversal = text(journal.kind) === "REVERSAL";
    const retry = active
      && ["PENDING", "FAILED"].includes(text(journal.gl_status))
      && (same || (reversal && dates.valid && dates.effective === dateOnly(journal.posting_date)));
    e.canRetry = retry && !exporting.has(numberValue(journal.id)) && period.status === "OPEN";
    e.canVerify = active && text(journal.gl_status) === "EXPORTED" && period.status === "OPEN";
    e.canWithdraw = active && period.status === "OPEN";
    e.canExport = active
      && period.status === "OPEN"
      && ["PENDING", "FAILED", "EXPORTED"].includes(text(journal.gl_status))
      && (same || reversal || text(journal.gl_status) === "EXPORTED");
    e.stale = active && text(journal.gl_status) === "FAILED" && !same && !reversal;
    entries.push(e as PostingEntry);
  }

  if (postedCount > 0 && cash === null) cashEffect = null;
  entries.sort((left, right) => {
    const leftDate = text(left.sourceDate);
    const rightDate = text(right.sourceDate);
    if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
    return text(left.key) < text(right.key) ? -1 : text(left.key) > text(right.key) ? 1 : 0;
  });
  let debit = 0;
  let credit = 0;
  for (const entry of entries) {
    for (const line of entry.lines ?? []) {
      debit += cents(line.debit);
      credit += cents(line.credit);
    }
  }
  const before = period.ledgerBalance === null ? null : cents(period.ledgerBalance);
  const after = before === null || cashEffect === null ? null : before + cashEffect;
  const target = proof.adjustedBookBalance === null ? null : cents(proof.adjustedBookBalance);
  const stillToPost = after === null || target === null ? null : target - after;
  const totals = {
    ledgerBefore: centsMoney(before),
    postedCashEffect: centsMoney(cashEffect),
    ledgerAfter: centsMoney(after),
    adjustedBookBalance: centsMoney(target),
    stillToPost: centsMoney(stillToPost)
  };

  const blockers: string[] = [];
  if (period.status !== "OPEN") blockers.push("This period is closed.");
  const unmatched = proof.unmatchedCount ?? 0;
  const unqueued = proof.unqueuedAdjustmentCount ?? 0;
  if (unmatched > 0) blockers.push(`Match or classify ${unmatched} unmatched line(s) in Reconcile.`);
  else if (proof.status !== "RECONCILED") blockers.push("The reconciliation must read Reconciled.");
  if (unqueued > 0) blockers.push(`Queue ${unqueued} classified adjustment(s) in Reconcile.`);
  if (proof.unpostedCount > unqueued) blockers.push("Confirm every required adjusting entry in the GL.");
  if (stillToPost === null || stillToPost !== 0) blockers.push("Still to post must be 0.00.");
  if (journals.some(journal => text(journal.lifecycle) === "ACTIVE" && text(journal.gl_status) !== "POSTED")) {
    blockers.push("Resolve Pending, Exported or Failed posting and reversal attempts first.");
  }
  for (const journal of journals.filter(item => text(item.gl_status) === "POSTED")) {
    const link = links.find(item => numberValue(item.workbench_journal_id) === numberValue(journal.id));
    const adjustingRow = link == null ? null : adjusting.get(numberValue(link.adjusting_entry_id));
    if (!adjustingRow || text(adjustingRow.status) !== "Posted") {
      blockers.push("A confirmed workbench journal no longer has its Posted GL journal. Resolve the GL link before closing.");
      break;
    }
  }
  for (const link of links) {
    const adjustingRow = adjusting.get(numberValue(link.adjusting_entry_id));
    if (!adjustingRow || text(adjustingRow.status) !== "Posted") continue;
    const legs = detailsByAje.get(numberValue(adjustingRow.id)) ?? [];
    let journalDebit = 0;
    let journalCredit = 0;
    let hasCash = false;
    for (const leg of legs) {
      journalDebit += cents(leg.debit);
      journalCredit += cents(leg.credit);
      if (cash !== null && numberValue(leg.coa_id) === cash) hasCash = true;
    }
    if (legs.length < 2 || journalDebit !== journalCredit || !hasCash) {
      blockers.push(`Linked GL journal ${text(adjustingRow.je_no)} is incomplete or unbalanced. Resolve it before closing.`);
      break;
    }
  }
  blockers.push(...period.ledgerBlockers);

  const company = period.companyId === null ? null : await directusItem<RawRow>("company_list", period.companyId, {
    fields: "company_id,company_code,company_name",
    signal
  });
  const department = effectiveDepartmentId === null ? null : await directusItem<RawRow>("department", effectiveDepartmentId, {
    fields: "department_id,department_name,parent_division",
    signal
  });
  return {
    period,
    entity: company ? { id: company.company_id, code: company.company_code, name: company.company_name } : null,
    department: department ? {
      id: numberValue(department.department_id),
      code: String(numberValue(department.department_id)),
      name: text(department.department_name),
      divisionId: positiveId(department.parent_division)
    } : null,
    postingDate: dates,
    summary: totals,
    entries,
    totals: { debit: centsMoney(debit), credit: centsMoney(credit) },
    reconciliation: proof,
    closureEligibility: { canClose: blockers.length === 0, blockers }
  };
}
