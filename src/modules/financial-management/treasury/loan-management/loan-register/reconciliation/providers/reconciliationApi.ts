import type {
  LoanOption,
  ReconciliationRow,
  RollForward,
  StatementRow,
  StatementVariance,
} from "../types";

const REQUEST_TIMEOUT_MS = 20000;

// A dropped connection must not leave the screen on skeletons forever.
function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}


const BASE = "/api/fm/treasury/loan-management/loan-register/reconciliation";

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: string;
      fieldErrors?: Record<string, string[]>;
    };
    const firstField = body.fieldErrors ? Object.values(body.fieldErrors)[0]?.[0] : undefined;
    if (firstField) return firstField;
    if (body.error) return body.error;
  } catch {
    // fall through to the status sentence
  }
  return `The request failed (${response.status}).`;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetchWithTimeout(path, { cache: "no-store" });
  if (!response.ok) throw new Error(await readError(response));
  const body = (await response.json()) as { success: boolean; data: T };
  return body.data;
}

async function sendJson<T>(path: string, method: "POST", payload: unknown): Promise<T> {
  const response = await fetchWithTimeout(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(await readError(response));
  const body = (await response.json()) as { success: boolean; data: T };
  return body.data;
}

export type ReconciliationContext = {
  loans: LoanOption[];
  lockedThrough: string | null;
  lockNote: string | null;
  today: string;
  lockedPeriodStart: string | null;
  lastReconciliationEnd: string | null;
  defaultPeriod: { periodStart: string; periodEnd: string };
};

export function fetchContext(): Promise<ReconciliationContext> {
  return getJson<ReconciliationContext>(`${BASE}/context`);
}

export function fetchRollForward(input: { periodStart: string; periodEnd: string }): Promise<RollForward> {
  const query = new URLSearchParams({
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
  });
  return getJson<RollForward>(`${BASE}/build?${query.toString()}`);
}

export type ReconciliationPage = {
  rows: ReconciliationRow[];
  total: number;
  page: number;
  pageSize: number;
};

export function fetchReconciliations(input: {
  result?: string;
  page: number;
  pageSize: number;
}): Promise<ReconciliationPage> {
  const query = new URLSearchParams({ page: String(input.page), pageSize: String(input.pageSize) });
  if (input.result && input.result !== "ALL") query.set("result", input.result);
  return getJson<ReconciliationPage>(`${BASE}?${query.toString()}`);
}

export function saveRollForward(input: {
  periodStart: string;
  periodEnd: string;
  remarks?: string;
  closeBooks?: boolean;
}): Promise<ReconciliationRow> {
  return sendJson<ReconciliationRow>(BASE, "POST", input);
}

export function signOffReconciliation(
  id: number,
  remarks?: string,
  closeBooks = false,
): Promise<ReconciliationRow> {
  return sendJson<ReconciliationRow>(`${BASE}/${id}/sign-off`, "POST", {
    remarks: remarks ?? "",
    closeBooks,
  });
}

export type StatementPage = {
  rows: StatementRow[];
  total: number;
  page: number;
  pageSize: number;
};

export function fetchStatements(input: {
  result?: string;
  loanId?: number | null;
  page: number;
  pageSize: number;
}): Promise<StatementPage> {
  const query = new URLSearchParams({ page: String(input.page), pageSize: String(input.pageSize) });
  if (input.result && input.result !== "ALL") query.set("result", input.result);
  if (input.loanId) query.set("loanId", String(input.loanId));
  return getJson<StatementPage>(`${BASE}/statements?${query.toString()}`);
}

export type RecordedStatement = {
  row: StatementRow;
  variances: StatementVariance[];
  result: "AGREES" | "DIFFERS";
  sentence: string;
};

export function recordStatement(input: {
  loanId: number;
  statementDate: string;
  lenderPrincipal: number;
  lenderInterest: number;
  lenderPenalties: number;
  lenderAdvances: number;
  remarks?: string;
}): Promise<RecordedStatement> {
  return sendJson<RecordedStatement>(`${BASE}/statements`, "POST", input);
}
