import type { ReconciliationPeriod } from "../setup-types";
import { directusItem } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { buildReconcileModel } from "./lifecycle";
import { getPeriod } from "./periods";
import { getPosting } from "./posting";
import { amount, money, numberValue, text, timingItem, timingTreatment } from "./state";

type RawRow = Record<string, unknown>;

const REPORTS = ["statement", "aging", "journal", "audit", "closedPeriods"] as const;
const BUCKETS = ["0–30 days", "31–90 days", "91–180 days", "Over 180"];

function ledgerReportTreatment(line: RawRow, value: number, closed: boolean): string {
  const treatment = text(line.treatment);
  return closed && !treatment ? timingTreatment(value) : treatment;
}

function item(line: RawRow, value: number) {
  return { reference: text(line.reference), description: text(line.description), amount: money(value) };
}

function group(label: string, items: RawRow[]) {
  return {
    label,
    items,
    total: money(items.reduce((sum, row) => sum + amount(row.amount), 0))
  };
}

function section(
  part: string,
  title: string,
  openingLabel: string,
  opening: unknown,
  adjustedLabel: string,
  adjusted: unknown,
  groups: RawRow[]
) {
  return {
    part,
    title,
    openingLabel,
    openingBalance: opening == null ? null : String(opening),
    groups,
    adjustedLabel,
    adjustedBalance: adjusted == null ? null : String(adjusted)
  };
}

function statement(data: RawRow) {
  const period = data.period as ReconciliationPeriod;
  const proof = data.reconciliation as RawRow;
  const closed = period.status === "CLOSED";
  const bank = (data.bank as { items?: RawRow[] } | undefined)?.items ?? [];
  const ledger = (data.ledger as { items?: RawRow[] } | undefined)?.items ?? [];
  const matches = Array.isArray(data.matches) ? data.matches as RawRow[] : [];
  const deposits: RawRow[] = [];
  const checks: RawRow[] = [];
  const bankErrors: RawRow[] = [];
  const credits: RawRow[] = [];
  const debits: RawRow[] = [];
  const bookErrors: RawRow[] = [];

  for (const line of ledger) {
    const value = amount(line.amount);
    if (line.matchId != null || value === 0 || text(line.lineState) === "UNMATCHED") continue;
    switch (ledgerReportTreatment(line, value, closed)) {
      case "DEPOSIT_IN_TRANSIT": deposits.push(item(line, value)); break;
      case "OUTSTANDING_CHECK": checks.push(item(line, value)); break;
      case "BOOK_ERROR": bookErrors.push(item(line, value)); break;
    }
  }
  for (const line of bank) {
    if (line.matchId != null || text(line.lineState) === "UNMATCHED") continue;
    const value = amount(line.amount);
    if (text(line.treatment) === "BANK_ERROR") bankErrors.push(item(line, -value));
    else if (text(line.treatment) === "RECORD_IN_BOOKS" || (closed && line.treatment == null)) {
      (value > 0 ? credits : debits).push(item(line, value));
    }
  }
  for (const match of matches) {
    const bankError = text(match.treatment) === "Bank error";
    if (!bankError && text(match.treatment) !== "Book error") continue;
    const value = amount(match.difference);
    if (value === 0) continue;
    const references = Array.isArray(match.ledgerReferences) ? match.ledgerReferences.map(value => text(value)) : [];
    const descriptions = ledger
      .filter(line => line.matchId != null && Number(line.matchId) === numberValue(match.id))
      .map(line => text(line.description))
      .filter(Boolean)
      .join("; ");
    const description = `${text(match.label)}${descriptions ? ` · ${descriptions}` : ""}: books ${text(match.ledgerAmount)}, bank ${text(match.bankAmount)}`;
    const row = { reference: references.join(", "), description, amount: money(bankError ? -value : value) };
    (bankError ? bankErrors : bookErrors).push(row);
  }

  return [
    section("Part I", "Balance per bank", "Statement ending balance", period.statementEnding, "Adjusted bank balance", proof.adjustedBankBalance, [
      group("Add: Deposits in transit", deposits),
      group("Less: Outstanding checks", checks),
      group("Add/(less): Bank errors", bankErrors)
    ]),
    section("Part II", "Balance per books", "Ledger balance before adjustments", period.ledgerBalance, "Adjusted book balance", proof.adjustedBookBalance, [
      group("Add: Credit memos not yet recorded", credits),
      group("Less: Debit memos not yet recorded", debits),
      group("Add/(less): Book errors", bookErrors)
    ])
  ];
}

function aging(period: ReconciliationPeriod, ledger: RawRow[]) {
  const end = period.periodEnd ? Date.parse(`${period.periodEnd}T00:00:00Z`) : null;
  const closed = period.status === "CLOSED";
  const items: RawRow[] = [];
  const totals = [0, 0, 0, 0];
  let net = 0;

  for (const line of ledger) {
    const value = amount(line.amount);
    if (line.matchId != null || value === 0 || text(line.lineState) === "UNMATCHED" || !timingItem(ledgerReportTreatment(line, value, closed))) continue;
    const date = text(line.date);
    const days = end == null || !date ? null : Math.max(0, Math.round((end - Date.parse(`${date}T00:00:00Z`)) / 86_400_000));
    const bucket = days == null ? null : days <= 30 ? 0 : days <= 90 ? 1 : days <= 180 ? 2 : 3;
    items.push({
      id: numberValue(line.id),
      type: value > 0 ? "Deposit in transit" : "Outstanding check",
      date,
      reference: text(line.reference),
      description: text(line.description),
      amount: money(value),
      days,
      bucket,
      stale: end != null && Boolean(line.stale)
    });
    net += value;
    if (bucket !== null) totals[bucket] += value;
  }

  items.sort((left, right) => text(left.date).localeCompare(text(right.date)) || numberValue(left.id) - numberValue(right.id));
  return {
    available: end != null,
    items,
    count: items.length,
    net: money(net),
    buckets: BUCKETS,
    totals: totals.map(value => end == null ? null : money(value))
  };
}

async function reportContext(periodId: number, closureId: number | null, signal?: AbortSignal) {
  const period = await getPeriod(periodId, closureId, signal);
  const company = period.companyId === null ? null : await directusItem<RawRow>("company_list", period.companyId, {
    fields: "company_id,company_code,company_name",
    signal
  });
  return {
    period,
    entity: company ? { id: numberValue(company.company_id), code: text(company.company_code), name: text(company.company_name) } : null
  };
}

export async function getReports(
  periodId: number,
  closureId: number | null,
  report: string | null,
  actorId: number,
  actorName: string,
  signal?: AbortSignal
): Promise<RawRow> {
  if (report !== null && !REPORTS.includes(report as (typeof REPORTS)[number])) {
    throw new BankReconciliationRequestError(400, "Choose a valid report.", { report: "Choose a valid report." });
  }
  if (report === "journal") {
    const posting = await getPosting(periodId, closureId, signal, false, actorId);
    return {
      period: posting.period,
      entity: posting.entity,
      report,
      journal: {
        entries: posting.entries,
        totals: posting.totals,
        summary: posting.summary,
        postingDate: posting.postingDate
      }
    };
  }
  if (report === "audit" || report === "closedPeriods") {
    return { ...(await reportContext(periodId, closureId, signal)), report };
  }

  const period = await getPeriod(periodId, closureId, signal);
  const reconcile = await buildReconcileModel(period, actorId, actorName, signal) as RawRow;
  const result: RawRow = {
    period: reconcile.period,
    entity: reconcile.entity
  };
  if (report === null || report === "statement") {
    result.reconciliation = reconcile.reconciliation;
    result.statement = statement(reconcile);
  }
  if (report === null || report === "aging") {
    const ledger = (reconcile.ledger as { items?: RawRow[] } | undefined)?.items ?? [];
    result.aging = aging(reconcile.period as ReconciliationPeriod, ledger);
  }
  if (report === null) {
    const posting = await getPosting(periodId, closureId, signal, false, actorId);
    result.journal = {
      entries: posting.entries,
      totals: posting.totals,
      summary: posting.summary,
      postingDate: posting.postingDate
    };
  }
  if (report !== null) result.report = report;
  return result;
}
