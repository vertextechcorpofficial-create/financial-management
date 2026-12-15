import { directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import { money, numberValue, positiveId, text } from "./state";

type RawRow = Record<string, unknown>;

const ACTIONS: Record<string, string> = {
  BANK_CREATED: "Bank account created", BANK_CONFIGURED: "Bank setup changed", COMPANY_CREATED: "Company created", ACCOUNT_CREATED: "Account created",
  PERIOD_CREATED: "Period created", SETUP_CHANGED: "Setup changed", LEDGER_REFRESHED: "Ledger loaded", GL_SOURCE_ATTACHED: "Ledger source linked",
  LINE_ADDED: "Transaction added", LINE_DELETED: "Transaction deleted", IMPORTED: "Transactions imported", MATCHED: "Transactions matched", AUTO_MATCHED: "Auto-match completed",
  UNMATCHED: "Match removed", MATCHES_UNDONE: "Matches undone", TREATMENT_CHANGED: "Treatment changed", OFFSET_ACCOUNT_CHANGED: "Offset account changed", POSTING_DATE_CHANGED: "Posting date changed",
  ADJUSTMENT_QUEUED: "Adjustment queued", ADJUSTMENT_UNQUEUED: "Adjustment unqueued",
  JOURNALS_PREPARED: "Journal attempt prepared", JOURNAL_POSTED: "Journal posted", JOURNAL_REVERSED: "Journal reversed", JOURNAL_POSTING_FAILED: "Posting failed",
  JOURNAL_EXPORTED: "GL import workbook generated", JOURNAL_IMPORT_VERIFIED: "Imported journal verified", JOURNAL_WITHDRAWN: "Journal attempt withdrawn", WORKBENCH_GL_EXCLUDED: "Duplicate ledger copy excluded",
  CLOSE_REVIEW_REQUIRED: "Closure requires review", PERIOD_CLOSED: "Period closed", PERIOD_REOPENED: "Period reopened", NEXT_PERIOD_STARTED: "Next period started", CARRIED_FORWARD: "Outstanding items carried forward", EXPORTED: "Report generated",
  POSTING_DEPARTMENT_CHANGED: "Posting department changed"
};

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

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function idValue(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function title(value: string): string {
  const words = value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : "Activity";
}

function actionLabel(action: string): string {
  return ACTIONS[action] ?? title(action);
}

function field(values: RawRow, ...keys: string[]) {
  for (const key of keys) if (key in values) return values[key];
  return null;
}

function display(value: unknown, type: string, labels: Map<string, Map<number, string>>): string | null {
  if (value == null) return null;
  if (type === "money") return Number.isFinite(Number(value)) ? String(value) : "Unavailable";
  if (type === "account" || type === "company") return named(type, value, labels);
  if (typeof value === "object") return null;
  switch (text(value)) {
    case "BANK": return "Bank statement";
    case "LEDGER": return "Ledger";
    case "RECORD_IN_BOOKS": return "Record in books";
    case "BANK_ERROR": return "Bank error";
    case "BOOK_ERROR": return "Book error";
    case "POST": return "Post";
    case "EXPORT": return "GL import export";
    case "REVERSE": return "Reverse";
    default: return text(value);
  }
}

function named(kind: string, value: unknown, labels: Map<string, Map<number, string>>): string {
  if (value == null) return "Not set";
  const id = idValue(value);
  if (id === null) return "Reference unavailable";
  return labels.get(kind)?.get(id) ?? `${title(kind)} #${id} (name unavailable)`;
}

function recorded(value: unknown, type: string, context: RawRow, labels: Map<string, Map<number, string>>): string | null {
  if (type === "account" || type === "company") {
    const saved = objectValue(value) ?? objectValue(context[type]);
    if ((objectValue(value) || idValue(saved?.id) === idValue(value)) && typeof saved?.name === "string" && saved.name.trim()) {
      return `${text(saved.code)} · ${saved.name}`.replace(/^ · /, "");
    }
  }
  return display(value, type, labels);
}

function change(
  changes: RawRow[],
  label: string,
  type: string,
  before: RawRow,
  after: RawRow,
  labels: Map<string, Map<number, string>>,
  ...keys: string[]
) {
  const oldValue = recorded(field(before, ...keys), type, before, labels);
  const newValue = recorded(field(after, ...keys), type, after, labels);
  if (oldValue === newValue) return;
  changes.push({ label, type: type === "money" ? "money" : "text", before: oldValue, after: newValue });
}

function fact(facts: RawRow[], label: string, value: unknown) {
  if (value != null && typeof value !== "object" && text(value).trim()) facts.push({ label, value: text(value) });
}

function references(rows: unknown, labels: Map<string, Map<number, string>>): string {
  return arrayValue(rows).map(value => {
    const row = objectValue(value) ?? {};
    const reference = field(row, "reference", "ref");
    const amount = display(row.amount, "money", labels);
    return typeof reference === "string" && reference.trim() ? `${reference}${amount == null ? "" : ` (${amount})`}` : null;
  }).filter((value): value is string => value !== null).join(", ");
}

function names(kind: string, ids: unknown, labels: Map<string, Map<number, string>>): string {
  return arrayValue(ids).map(value => named(kind, value, labels)).join(", ");
}

function collect(value: unknown, want: (kind: string, value: unknown) => void) {
  if (Array.isArray(value)) {
    for (const item of value) collect(item, want);
    return;
  }
  const row = objectValue(value);
  if (!row) return;
  for (const [key, item] of Object.entries(row)) {
    if (["offsetAccountId", "glCoaId", "coa_id"].includes(key)) want("account", item);
    if (["companyId", "company_id", "company"].includes(key) && !objectValue(item)) want("company", item);
    if (key === "glJournalId") want("gl", item);
    if (["journals", "journalIds"].includes(key)) for (const entry of arrayValue(item)) want("journal", entry);
    if (key === "matchIds") for (const entry of arrayValue(item)) want("match", entry);
    if (key === "lineId") want("bankLine", item);
    if (["ledgerLineId", "fromLineId"].includes(key)) want("ledgerLine", item);
    collect(item, want);
  }
}

async function loadLabels(events: RawRow[], signal?: AbortSignal): Promise<Map<string, Map<number, string>>> {
  const wanted = new Map<string, Set<number>>();
  const want = (kind: string, value: unknown) => {
    const id = idValue(value);
    if (id === null) return;
    if (!wanted.has(kind)) wanted.set(kind, new Set());
    wanted.get(kind)?.add(id);
  };
  for (const event of events) {
    collect(objectValue(event.before_data), want);
    collect(objectValue(event.after_data), want);
    const after = objectValue(event.after_data) ?? {};
    const type = text(after.sourceType);
    if (type === "MATCH") want("match", after.sourceId);
    else if (type === "BANK_LINE") want("bankLine", after.sourceId);
    else if (type === "LEDGER_LINE") want("ledgerLine", after.sourceId);
  }
  const labels = new Map<string, Map<number, string>>();
  const query = async (kind: string, collection: string, key: string, fields: string, label: (row: RawRow) => string) => {
    const ids = [...(wanted.get(kind) ?? [])];
    if (ids.length === 0) return;
    const rows = await directusItems<RawRow>(collection, {
      [`filter[${key}][_in]`]: ids.join(","),
      fields,
      limit: "-1"
    }, { signal }).catch(() => []);
    labels.set(kind, new Map(rows.map(row => [numberValue(row[key]), label(row)])));
  };
  await Promise.all([
    query("account", "chart_of_accounts", "coa_id", "coa_id,gl_code,account_title", row => `${text(row.gl_code)} · ${text(row.account_title)}`),
    query("company", "company_list", "company_id", "company_id,company_code,company_name", row => `${text(row.company_code)} · ${text(row.company_name)}`),
    query("journal", "bank_reconciliation_journals", "id", "id,je_number", row => text(row.je_number)),
    query("gl", "adjusting_entries", "id", "id,je_no", row => text(row.je_no)),
    query("match", "bank_reconciliation_matches", "id", "id,label", row => text(row.label)),
    query("bankLine", "bank_reconciliation_bank_lines", "id", "id,reference", row => text(row.reference)),
    query("ledgerLine", "bank_reconciliation_ledger_lines", "id", "id,reference", row => text(row.reference))
  ]);
  return labels;
}

async function journalLinks(events: RawRow[], signal?: AbortSignal): Promise<Map<string, string>> {
  const periods = new Set<number>();
  const numbers = new Set<string>();
  for (const event of events) {
    const period = idValue(event.period_id);
    if (period !== null) periods.add(period);
    for (const side of ["before_data", "after_data"]) {
      const reference = objectValue(event[side])?.journal;
      if (typeof reference === "string" && reference.trim()) numbers.add(reference);
    }
  }
  if (periods.size === 0 || numbers.size === 0) return new Map();
  const journals = await directusItems<RawRow>("bank_reconciliation_journals", {
    "filter[period_id][_in]": [...periods].join(","),
    "filter[je_number][_in]": [...numbers].join(","),
    fields: "period_id,je_number,reverses_id",
    limit: "-1"
  }, { signal });
  const originalIds = [...new Set(journals.map(row => positiveId(row.reverses_id)).filter((value): value is number => value !== null))];
  const originals = originalIds.length > 0
    ? await directusItems<RawRow>("bank_reconciliation_journals", {
      "filter[id][_in]": originalIds.join(","),
      fields: "id,je_number",
      limit: "-1"
    }, { signal })
    : [];
  const originalMap = new Map(originals.map(row => [numberValue(row.id), text(row.je_number)]));
  const result = new Map<string, string>();
  for (const row of journals) {
    const original = positiveId(row.reverses_id);
    if (original !== null) result.set(`${numberValue(row.period_id)}:${text(row.je_number)}`, originalMap.get(original) ?? "");
  }
  return result;
}

function renderEvent(
  event: RawRow,
  labels: Map<string, Map<number, string>>,
  links: Map<string, string>,
  actorName: string
): RawRow {
  const before = objectValue(event.before_data) ?? {};
  const after = objectValue(event.after_data) ?? {};
  const action = text(event.action);
  const changes: RawRow[] = [];
  const facts: RawRow[] = [];
  let label = actionLabel(action);
  let summary = label;
  let notice: string | null = null;

  switch (action) {
    case "SETUP_CHANGED":
    case "PERIOD_CREATED":
      change(changes, "Entity", "company", before, after, labels, "company_id", "companyId", "company");
      change(changes, "Period end", "text", before, after, labels, "period_end", "periodEnd", "end");
      change(changes, "Currency", "text", before, after, labels, "currency");
      change(changes, "Statement opening balance", "money", before, after, labels, "statement_opening", "statementOpening", "opening");
      change(changes, "Statement ending balance", "money", before, after, labels, "statement_ending", "statementEnding", "ending");
      break;
    case "BANK_CREATED":
    case "BANK_CONFIGURED":
      change(changes, "Entity", "company", before, after, labels, "companyId");
      change(changes, "Cash in Bank account", "account", before, after, labels, "glCoaId");
      fact(facts, "Bank", after.bankName);
      fact(facts, "Branch", after.branch);
      fact(facts, "Account number", after.accountNumber ?? after.maskedAccountNumber);
      break;
    case "POSTING_DATE_CHANGED":
      change(changes, "Posting date", "text", before, after, labels, "postingDate");
      break;
    case "POSTING_DEPARTMENT_CHANGED":
      change(changes, "Posting department", "text", before, after, labels, "departmentId");
      break;
    case "TREATMENT_CHANGED":
      change(changes, "Treatment", "text", before, after, labels, "treatment");
      change(changes, "Offset account", "account", before, after, labels, "offsetAccountId");
      fact(facts, "Bank transaction", named("bankLine", after.lineId, labels));
      break;
    case "LEDGER_TREATMENT_CHANGED":
      fact(facts, "Ledger line", named("ledgerLine", after.sourceId, labels));
      change(changes, "Treatment", "text", before, after, labels, "treatment");
      change(changes, "Offset account", "account", before, after, labels, "offsetAccountId");
      break;
    case "ADJUSTMENT_QUEUED":
    case "ADJUSTMENT_UNQUEUED":
      fact(facts, "Transaction", named(text(after.sourceType) === "LEDGER_LINE" ? "ledgerLine" : "bankLine", after.sourceId, labels));
      fact(facts, "Reference", after.reference);
      break;
    case "OFFSET_ACCOUNT_CHANGED":
      change(changes, "Offset account", "account", before, after, labels, "offsetAccountId");
      fact(facts, "Source", named(text(after.sourceType) === "MATCH" ? "match" : text(after.sourceType) === "LEDGER_LINE" ? "ledgerLine" : "bankLine", after.sourceId, labels));
      break;
    case "LINE_ADDED":
    case "LINE_DELETED": {
      const line = action === "LINE_DELETED" ? objectValue(before.line) ?? {} : after;
      fact(facts, "Side", display(field(after, "side") == null ? before.side : after.side, "text", labels));
      fact(facts, "Reference", line.reference);
      fact(facts, "Description", line.description);
      const saved: RawRow = { date: field(line, "date", "transaction_date"), amount: line.amount };
      change(changes, "Date", "text", action === "LINE_DELETED" ? saved : {}, action === "LINE_ADDED" ? saved : {}, labels, "date");
      change(changes, "Amount", "money", action === "LINE_DELETED" ? saved : {}, action === "LINE_ADDED" ? saved : {}, labels, "amount");
      break;
    }
    case "IMPORTED":
      fact(facts, "Side", display(after.side, "text", labels));
      fact(facts, "File", after.fileName);
      fact(facts, "Rows imported", after.imported);
      fact(facts, "Invalid rows", after.invalid);
      fact(facts, "Duplicate rows", after.duplicates);
      break;
    case "MATCHED":
    case "UNMATCHED": {
      const match = action === "MATCHED" ? objectValue(after.match) ?? {} : before;
      fact(facts, "Match", match.label);
      fact(facts, "Bank transactions", references(action === "MATCHED" ? after.bank : before.bank, labels));
      fact(facts, "Ledger transactions", references(action === "MATCHED" ? after.ledger : before.ledger, labels));
      fact(facts, "Classification", display(match.classification, "text", labels));
      fact(facts, "Difference", display(match.difference, "money", labels));
      if (match.offsetAccountId != null) fact(facts, "Offset account", named("account", match.offsetAccountId, labels));
      break;
    }
    case "AUTO_MATCHED": {
      const report = objectValue(after.report) ?? {};
      fact(facts, "Matches", names("match", after.matchIds, labels));
      for (const key of ["groups", "ambiguousLines", "deferredLines"]) fact(facts, title(key), report[key]);
      const passes = objectValue(report.passes) ?? {};
      for (const pass of ["pass1", "pass2", "pass3"]) fact(facts, `Pass ${pass.slice(4)}`, passes[pass]);
      break;
    }
    case "MATCHES_UNDONE":
      fact(facts, "Matches", arrayValue(before.matches).map(value => text(objectValue(value)?.label)).join(", "));
      fact(facts, "Undone", after.undone);
      fact(facts, "Locked matches retained", after.locked);
      break;
    case "LEDGER_REFRESHED":
      fact(facts, "Rows loaded", after.rows);
      fact(facts, "Changed sources", after.changedSources);
      fact(facts, "Rows restored", after.restoredSources);
      fact(facts, "From", after.from);
      fact(facts, "Through", after.through);
      change(changes, "Opening GL balance", "money", before, after, labels, "openingGlBalance");
      change(changes, "Ledger balance", "money", before, after, labels, "balance");
      break;
    case "GL_SOURCE_ATTACHED":
      fact(facts, "Ledger transaction", objectValue(event.before_data)?.reference);
      summary = "Existing ledger transaction linked to its GL source";
      break;
    case "JOURNALS_PREPARED":
      fact(facts, "Operation", display(after.action, "text", labels));
      fact(facts, "Journal attempts", names("journal", after.journals, labels));
      break;
    case "JOURNAL_POSTED":
    case "JOURNAL_REVERSED":
    case "JOURNAL_IMPORT_VERIFIED":
      fact(facts, "Workbench journal", after.journal);
      if (after.glJournalId != null) fact(facts, "ERP GL journal", named("gl", after.glJournalId, labels));
      fact(facts, "Source", named(text(after.sourceType) === "MATCH" ? "match" : text(after.sourceType) === "LEDGER_LINE" ? "ledgerLine" : "bankLine", after.sourceId, labels));
      break;
    case "JOURNAL_POSTING_FAILED": {
      fact(facts, "Journal attempts", names("journal", after.journalIds, labels));
      summary = "Posting attempt failed; the attempted GL batch was rolled back";
      const reason = field(after, "error", "reason");
      if (typeof reason === "string") fact(facts, "Failure reason", reason);
      else notice = "This event does not record a failure reason.";
      break;
    }
    case "JOURNAL_WITHDRAWN":
      fact(facts, "Journal attempt", before.journal);
      fact(facts, "Import file", "Must not be imported after withdrawal");
      break;
    case "JOURNAL_EXPORTED":
      fact(facts, "File", after.filename);
      fact(facts, "Journal attempts", names("journal", field(after, "journals", "journalIds"), labels));
      summary = "GL import workbook generated; this does not confirm GL posting";
      break;
    case "WORKBENCH_GL_EXCLUDED":
      fact(facts, "Workbench journal", after.journal);
      fact(facts, "Ledger transaction", named("ledgerLine", before.ledgerLineId, labels));
      break;
    case "PERIOD_CLOSED":
      fact(facts, "Closure", after.closureId);
      fact(facts, "Revision", after.revision);
      break;
    case "PERIOD_REOPENED":
      fact(facts, "Previous closure", before.closureId);
      fact(facts, "Reason", after.reason);
      break;
    case "NEXT_PERIOD_STARTED":
      fact(facts, "Next period", after.periodId);
      fact(facts, "Carried items", after.carriedCount);
      break;
    case "CARRIED_FORWARD":
      fact(facts, "Previous period", after.previousPeriodId);
      if (Array.isArray(after.lines)) fact(facts, "Carried items", after.lines.length);
      break;
    case "CLOSE_REVIEW_REQUIRED": {
      const oldValue: RawRow = { balance: after.beforeBalance };
      const newValue: RawRow = { balance: after.afterBalance };
      change(changes, "Ledger balance", "money", oldValue, newValue, labels, "balance");
      fact(facts, "Review", after.message);
      fact(facts, "Requirements", arrayValue(after.blockers).map(value => text(value)).join("; "));
      break;
    }
    case "EXPORTED": {
      const moduleName = text(after.module) || "Reconcile";
      summary = `${moduleName} ${text(after.format).toUpperCase()} report generated`;
      fact(facts, "File", after.filename);
      fact(facts, "Closure revision", after.closureId);
      fact(facts, "Generation", after.snapshotGeneratedAt);
      const report = ({ statement: "Reconciliation statement", aging: "Outstanding items aging", journal: "Adjusting entries journal", audit: "Audit trail", closedPeriods: "Closed periods" } as Record<string, string>)[text(after.report)];
      if (report) {
        fact(facts, "Report", report);
        const filters = objectValue(after.filters) ?? {};
        fact(facts, "Item type", ({ DIT: "Deposit in transit", OC: "Outstanding check" } as Record<string, string>)[text(filters.itemType)]);
        fact(facts, "Aging bucket", ({ "0": "0-30 days", "1": "31-90 days", "2": "91-180 days", "3": "Over 180 days" } as Record<string, string>)[text(filters.bucket)]);
        fact(facts, "Search", filters.search);
        fact(facts, "Status", filters.status);
        fact(facts, "Action", filters.action);
        fact(facts, "User ID", filters.actorId);
        fact(facts, "From date", filters.fromDate);
        fact(facts, "To date", filters.toDate);
        fact(facts, "Period-end month", filters.periodMonth);
        fact(facts, "Through event", after.throughEventId);
        fact(facts, "Through closure", after.throughClosureId);
      }
      break;
    }
    case "ACCOUNT_CREATED":
    case "COMPANY_CREATED":
      fact(facts, "Code", after.code);
      fact(facts, "Name", after.name);
      break;
    default:
      notice = "This historical action has no supported readable details.";
  }

  const linked = links.get(`${numberValue(event.period_id)}:${text(after.journal)}`);
  if (linked) {
    fact(facts, "Reverses", linked);
    if (action === "JOURNAL_IMPORT_VERIFIED") {
      label = "Imported reversal verified";
      summary = label;
    }
  }
  if (changes.length > 0) summary += ` · ${changes.map(row => text(row.label)).join(", ")}`;
  else if (facts.length > 0) summary += ` · ${facts.slice(0, 2).map(row => `${text(row.label)}: ${text(row.value)}`).join(" · ")}`;
  if (changes.length === 0 && facts.length === 0 && notice === null) notice = "Further details were not recorded for this event.";

  return {
    id: numberValue(event.id),
    occurredAt: text(event.occurred_at).replace(" ", "T"),
    actor: { id: numberValue(event.actor_id), name: actorName || `User #${numberValue(event.actor_id)}` },
    actionCode: action,
    actionLabel: label,
    scope: event.period_id == null ? "Bank setup" : "Period",
    summary,
    changes,
    facts,
    notice
  };
}

function validDate(value: string | null, fieldName: string): string | null {
  if (value === null || !value.trim()) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    throw new BankReconciliationRequestError(400, "Use a valid date in YYYY-MM-DD format.", { [fieldName]: "Use a valid date in YYYY-MM-DD format." });
  }
  return value.trim();
}

export async function getClosedPeriods(
  periodId: number,
  page: number,
  pageSize: number,
  throughClosureId: number | null,
  periodMonth: string | null,
  signal?: AbortSignal,
  all = false
): Promise<RawRow> {
  if (all ? pageSize !== 0 : (page < 1 || pageSize < 1 || pageSize > 100) || (throughClosureId !== null && throughClosureId < 0)) {
    throw new BankReconciliationRequestError(400, "Use a positive page, 1–100 rows, and a valid history boundary.", { page: "Use a positive page, 1–100 rows, and a valid history boundary." });
  }
  let month: string | null = null;
  if (periodMonth !== null && periodMonth.trim()) {
    if (!/^\d{4}-\d{2}$/.test(periodMonth.trim()) || Number(periodMonth.slice(0, 4)) < 1) {
      throw new BankReconciliationRequestError(400, "Use a valid period-end month in YYYY-MM format.", { periodMonth: "Use a valid period-end month in YYYY-MM format." });
    }
    month = periodMonth.trim();
  }
  const period = await getPeriod(periodId, null, signal);
  const periods = await directusItems<RawRow>("bank_reconciliation_periods", {
    "filter[bank_id][_eq]": String(period.bankId),
    fields: "id",
    limit: "-1"
  }, { signal });
  const periodIds = periods.map(row => positiveId(row.id)).filter((value): value is number => value !== null);
  const closures = periodIds.length > 0
    ? await directusItems<RawRow>("bank_reconciliation_closures", {
      "filter[period_id][_in]": periodIds.join(","),
      fields: "id,period_id,revision,schema_version,closed_by,closed_by_name,closed_at,snapshot",
      limit: "-1"
    }, { signal })
    : [];
  const maxId = closures.reduce((max, row) => Math.max(max, numberValue(row.id)), 0);
  const bound = throughClosureId ?? maxId;
  const filtered = closures.filter(row => {
    if (numberValue(row.id) > bound) return false;
    if (month === null) return true;
    const snapshot = objectValue(row.snapshot);
    return text(objectValue(snapshot?.period)?.periodEnd).startsWith(`${month}-`);
  });
  filtered.sort((left, right) => text(right.closed_at).localeCompare(text(left.closed_at)) || numberValue(right.id) - numberValue(left.id));
  const items = all ? filtered : filtered.slice((page - 1) * pageSize, page * pageSize).map(closureRow);
  return { items: all ? filtered.map(closureRow) : items, total: filtered.length, page, pageSize, throughClosureId: bound };
}

function closureRow(row: RawRow): RawRow {
  const result: RawRow = {
    periodId: numberValue(row.period_id),
    closureId: numberValue(row.id),
    revision: numberValue(row.revision),
    closedAt: text(row.closed_at).replace(" ", "T"),
    closedBy: { id: numberValue(row.closed_by), name: text(row.closed_by_name) },
    periodEnd: null,
    currency: null,
    adjustedBankBalance: null,
    adjustedBookBalance: null,
    entryCount: null,
    journals: [],
    available: false,
    notice: "This closure snapshot is unavailable or unsupported."
  };
  const snapshot = objectValue(row.snapshot);
  const saved = objectValue(snapshot?.period);
  result.periodEnd = saved?.periodEnd ?? null;
  result.currency = saved?.currency ?? null;
  if (numberValue(row.schema_version) !== 1) return result;
  const reconcile = objectValue(snapshot?.reconcile);
  const posting = objectValue(snapshot?.posting);
  if (!reconcile || !posting || !Array.isArray(posting.entries)) return result;
  const proof = objectValue(reconcile.reconciliation);
  if (!proof || !("adjustedBankBalance" in proof) || !("adjustedBookBalance" in proof)) return result;
  const journals = new Map<number, RawRow>();
  for (const value of posting.entries as unknown[]) {
    const entry = objectValue(value) ?? {};
    const glId = positiveId(entry.journalId);
    if (glId === null) continue;
    if (!(text(entry.glStatus) === "POSTED" || ["POSTED", "REVERSED", "REVERSAL"].includes(text(entry.status)))) continue;
    if (!journals.has(glId)) journals.set(glId, { glId, workbenchNumber: entry.workbenchNumber ?? null, glNumber: entry.journalNumber ?? null });
  }
  const bank = money(proof.adjustedBankBalance);
  const book = money(proof.adjustedBookBalance);
  if (bank === null || book === null) return result;
  result.adjustedBankBalance = bank;
  result.adjustedBookBalance = book;
  result.entryCount = journals.size;
  result.journals = [...journals.values()];
  result.available = true;
  result.notice = null;
  return result;
}

export async function getAuditHistory(
  periodId: number,
  page: number,
  pageSize: number,
  throughEventId: number | null,
  filters: { search?: string | null; action?: string | null; actorId?: string | null; fromDate?: string | null; toDate?: string | null },
  signal?: AbortSignal,
  all = false
): Promise<RawRow> {
  if (all ? pageSize !== 0 : (page < 1 || pageSize < 1 || pageSize > 100) || (throughEventId !== null && throughEventId < 0)) {
    throw new BankReconciliationRequestError(400, "Use a positive page, 1–100 rows, and a valid history boundary.", { page: "Use a positive page, 1–100 rows, and a valid history boundary." });
  }
  const search = (filters.search ?? "").trim();
  const action = (filters.action ?? "").trim();
  if (search.length > 200) throw new BankReconciliationRequestError(400, "Use at most 200 characters.", { search: "Use at most 200 characters." });
  if (action.length > 60) throw new BankReconciliationRequestError(400, "Use a valid audit action (at most 60 characters).", { action: "Use a valid audit action (at most 60 characters)." });
  const actorRaw = (filters.actorId ?? "").trim();
  const actorId = actorRaw ? Number(actorRaw) : null;
  if (actorRaw && (!Number.isSafeInteger(actorId) || (actorId ?? 0) < 1)) {
    throw new BankReconciliationRequestError(400, "Choose a valid audit user.", { actorId: "Choose a valid audit user." });
  }
  const fromDate = validDate(filters.fromDate ?? null, "fromDate");
  const toDate = validDate(filters.toDate ?? null, "toDate");
  if (fromDate && toDate && fromDate > toDate) {
    throw new BankReconciliationRequestError(400, "From date must be on or before To date.", { fromDate: "From date must be on or before To date." });
  }

  const period = await getPeriod(periodId, null, signal);
  const [periodEvents, bankEvents] = await Promise.all([
    directusItems<RawRow>("bank_reconciliation_audit_events", {
      "filter[period_id][_eq]": String(periodId),
      fields: "id,period_id,bank_id,actor_id,action,occurred_at,before_data,after_data",
      limit: "-1"
    }, { signal }),
    directusItems<RawRow>("bank_reconciliation_audit_events", {
      "filter[period_id][_null]": "true",
      "filter[bank_id][_eq]": String(period.bankId),
      "filter[action][_in]": "BANK_CREATED,BANK_CONFIGURED",
      fields: "id,period_id,bank_id,actor_id,action,occurred_at,before_data,after_data",
      limit: "-1"
    }, { signal })
  ]);
  const seen = new Set<number>();
  const events = [...periodEvents, ...bankEvents].filter(event => {
    const id = numberValue(event.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const maxId = events.reduce((max, event) => Math.max(max, numberValue(event.id)), 0);
  const bound = throughEventId ?? maxId;
  const scoped = events.filter(event => numberValue(event.id) <= bound);
  const actorIds = [...new Set(scoped.map(event => positiveId(event.actor_id)).filter((value): value is number => value !== null))];
  const users = actorIds.length > 0
    ? await directusItems<RawRow>("user", {
      "filter[user_id][_in]": actorIds.join(","),
      fields: "user_id,user_fname,user_mname,user_lname",
      limit: "-1"
    }, { signal })
    : [];
  const actorNames = new Map(users.map(row => [
    numberValue(row.user_id),
    [row.user_fname, row.user_mname, row.user_lname].map(value => text(value)).filter(Boolean).join(" ")
  ]));
  const labels = await loadLabels(scoped, signal);
  const links = await journalLinks(scoped, signal);
  const rendered = scoped.map(event => renderEvent(
    event,
    labels,
    links,
    actorNames.get(numberValue(event.actor_id)) ?? ""
  ));
  const filtered = rendered.filter(event => {
    const actor = event.actor as { id?: unknown; name?: unknown } | undefined;
    if (action && text(event.actionCode) !== action) return false;
    if (actorId !== null && numberValue(actor?.id) !== actorId) return false;
    const occurred = text(event.occurredAt).slice(0, 10);
    if (fromDate && occurred < fromDate) return false;
    if (toDate && occurred > toDate) return false;
    if (search) {
      const haystack = [
        text(event.actionLabel),
        text(event.summary),
        text(actor?.name),
        JSON.stringify(event.changes),
        JSON.stringify(event.facts),
        JSON.stringify(scoped.find(row => numberValue(row.id) === numberValue(event.id))?.before_data ?? ""),
        JSON.stringify(scoped.find(row => numberValue(row.id) === numberValue(event.id))?.after_data ?? "")
      ].join(" ").toLowerCase();
      if (!search.toLowerCase().split(/\s+/).filter(Boolean).every(word => haystack.includes(word))) return false;
    }
    return true;
  });
  filtered.sort((left, right) => text(right.occurredAt).localeCompare(text(left.occurredAt)) || numberValue(right.id) - numberValue(left.id));
  const total = filtered.length;
  const items = all ? filtered : filtered.slice((page - 1) * pageSize, page * pageSize);
  const actionOptions = [...new Map(scoped.map(event => [text(event.action), actionLabel(text(event.action))])).entries()]
    .map(([code, label]) => ({ code, label }))
    .sort((left, right) => left.label.localeCompare(right.label, undefined, { sensitivity: "base" }));
  const actorOptions = [...new Map(scoped.map(event => {
    const id = numberValue(event.actor_id);
    return [id, actorNames.get(id) || `User #${id}`];
  })).entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
  return {
    items,
    total,
    page,
    pageSize,
    throughEventId: bound,
    scopeTotal: scoped.length,
    filterOptions: { actions: actionOptions, actors: actorOptions }
  };
}
