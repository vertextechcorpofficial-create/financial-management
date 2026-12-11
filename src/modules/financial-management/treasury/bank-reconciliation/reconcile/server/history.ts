import { directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { dateOnly, numberValue, positiveId, text } from "./state";

export interface PeriodHistoryRow {
  id: number;
  bankId: number;
  periodEnd: string | null;
  status: "OPEN" | "CLOSED";
  version: number;
  closureId: number | null;
  revision: number | null;
  bankName: string | null;
  branch: string | null;
  accountNumber: string | null;
  companyName: string | null;
}

export interface PeriodHistoryPage {
  items: PeriodHistoryRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PeriodHistoryQuery {
  bankId?: string | null;
  search?: string | null;
  page?: string | null;
  pageSize?: string | null;
}

interface PeriodRow {
  id?: unknown;
  bank_id?: unknown;
  company_id?: unknown;
  period_end?: unknown;
  status?: unknown;
  version?: unknown;
  current_closure_id?: unknown;
}

interface ClosureRow {
  id?: unknown;
  period_id?: unknown;
  revision?: unknown;
  snapshot?: unknown;
}

interface BankRow {
  bank_id?: unknown;
  bank_name?: unknown;
  branch?: unknown;
  account_number?: unknown;
}

interface CompanyRow {
  company_id?: unknown;
  company_code?: unknown;
  company_name?: unknown;
}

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

function snapshotPeriod(snapshot: unknown): Record<string, unknown> | null {
  return objectValue(objectValue(snapshot)?.period);
}

function snapshotBank(snapshot: unknown): Record<string, unknown> | null {
  return objectValue(snapshotPeriod(snapshot)?.bank);
}

function snapshotEntity(snapshot: unknown): Record<string, unknown> | null {
  return objectValue(objectValue(objectValue(snapshot)?.reconcile)?.entity);
}

function coalesceText(...values: unknown[]): string | null {
  for (const value of values) {
    if (value !== null && value !== undefined) return String(value);
  }
  return null;
}

function fullAccountNumber(accountNumber: unknown): string | null {
  const raw = accountNumber === null || accountNumber === undefined ? "" : String(accountNumber).trim();
  return raw || null;
}

function integerParam(value: string | null | undefined, fallback: number): number {
  if (value === null || value === undefined) return fallback;
  if (!/^-?\d+$/.test(value)) throw new BankReconciliationRequestError(400, "Invalid history pagination.");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new BankReconciliationRequestError(400, "Invalid history pagination.");
  return parsed;
}

function compareNullableTextDesc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b.localeCompare(a);
}

export async function getPeriodHistory(
  query: PeriodHistoryQuery,
  signal?: AbortSignal
): Promise<PeriodHistoryPage> {
  const page = integerParam(query.page, 1);
  const pageSize = integerParam(query.pageSize, 25);
  const bankId = query.bankId === null || query.bankId === undefined
    ? null
    : integerParam(query.bankId, 0);
  if (page < 1 || pageSize < 1 || pageSize > 100 || (bankId !== null && bankId < 1)) {
    throw new BankReconciliationRequestError(400, "Invalid history pagination.");
  }

  const [periods, closures, banks, companies] = await Promise.all([
    directusItems<PeriodRow>("bank_reconciliation_periods", {
      fields: "id,bank_id,company_id,period_end,status,version,current_closure_id",
      limit: "-1"
    }, { signal }),
    directusItems<ClosureRow>("bank_reconciliation_closures", {
      fields: "id,period_id,revision,snapshot",
      limit: "-1"
    }, { signal }),
    directusItems<BankRow>("bank_accounts", {
      fields: "bank_id,bank_name,branch,account_number",
      limit: "-1"
    }, { signal }),
    directusItems<CompanyRow>("company_list", {
      fields: "company_id,company_code,company_name",
      limit: "-1"
    }, { signal })
  ]);

  const bankMap = new Map<number, BankRow>();
  for (const bank of banks) {
    const id = positiveId(bank.bank_id);
    if (id) bankMap.set(id, bank);
  }
  const companyMap = new Map<number, CompanyRow>();
  for (const company of companies) {
    const id = positiveId(company.company_id);
    if (id) companyMap.set(id, company);
  }
  const closureMap = new Map<number, ClosureRow>();
  for (const closure of closures) {
    const id = positiveId(closure.id);
    if (id) closureMap.set(id, closure);
  }
  const periodMap = new Map<number, PeriodRow>();
  for (const period of periods) {
    const id = positiveId(period.id);
    if (id) periodMap.set(id, period);
  }

  const items: PeriodHistoryRow[] = [];
  for (const period of periods) {
    const id = positiveId(period.id);
    const periodBankId = positiveId(period.bank_id);
    if (!id || !periodBankId) continue;
    const companyId = positiveId(period.company_id);
    const closureId = period.current_closure_id == null ? null : Number(period.current_closure_id);
    const closure = closureId === null ? undefined : closureMap.get(closureId);
    const snapshot = closure?.snapshot;
    const savedBank = snapshotBank(snapshot);
    const liveBank = bankMap.get(periodBankId);
    const liveCompany = companyId === null ? undefined : companyMap.get(companyId);

    items.push({
      id,
      bankId: periodBankId,
      periodEnd: dateOnly(period.period_end),
      status: text(period.status) === "CLOSED" ? "CLOSED" : "OPEN",
      version: numberValue(period.version),
      closureId,
      revision: closure ? numberValue(closure.revision) : null,
      bankName: coalesceText(savedBank?.bankName, liveBank?.bank_name),
      branch: coalesceText(savedBank?.branch, liveBank?.branch),
      accountNumber: coalesceText(savedBank?.accountNumber, fullAccountNumber(liveBank?.account_number), savedBank?.maskedAccountNumber),
      companyName: coalesceText(snapshotEntity(snapshot)?.name, liveCompany?.company_name)
    });
  }

  for (const closure of closures) {
    const closureId = positiveId(closure.id);
    const periodId = positiveId(closure.period_id);
    if (!closureId || !periodId) continue;
    const period = periodMap.get(periodId);
    if (!period) continue;
    const currentClosureId = period.current_closure_id == null ? null : Number(period.current_closure_id);
    if (closureId === currentClosureId) continue;
    const savedBank = snapshotBank(closure.snapshot);
    items.push({
      id: periodId,
      bankId: positiveId(period.bank_id) ?? 0,
      periodEnd: coalesceText(snapshotPeriod(closure.snapshot)?.periodEnd),
      status: "CLOSED",
      version: numberValue(period.version),
      closureId,
      revision: numberValue(closure.revision),
      bankName: coalesceText(savedBank?.bankName),
      branch: coalesceText(savedBank?.branch),
      accountNumber: coalesceText(savedBank?.accountNumber, savedBank?.maskedAccountNumber),
      companyName: coalesceText(snapshotEntity(closure.snapshot)?.name)
    });
  }

  const search = text(query.search).toLowerCase();
  const filtered = items.filter(item => {
    if (bankId !== null && item.bankId !== bankId) return false;
    if (!search) return true;
    const haystack = [
      item.bankName,
      item.branch,
      item.companyName,
      item.periodEnd,
      item.status
    ].filter(value => value !== null && value !== undefined).join(" ").toLowerCase();
    return haystack.includes(search);
  });

  filtered.sort((a, b) => {
    const aOpen = a.status === "OPEN";
    const bOpen = b.status === "OPEN";
    if (aOpen !== bOpen) return aOpen ? -1 : 1;
    const byDate = compareNullableTextDesc(a.periodEnd, b.periodEnd);
    if (byDate !== 0) return byDate;
    if (a.id !== b.id) return b.id - a.id;
    return (b.revision ?? -1) - (a.revision ?? -1);
  });

  const start = (page - 1) * pageSize;
  return {
    items: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize
  };
}
