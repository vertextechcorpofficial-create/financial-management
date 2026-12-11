import type { BankCheck, CheckEvent, CheckbookSeries, CheckStatus } from "../types";

export type CheckCounts = Record<CheckStatus, number>;

export type CheckRegister = {
  checks: BankCheck[];
  counts: CheckCounts;
  accounts: { bankId: number; label: string; bankName: string; accountNumber: string | null }[];
  /** Rows matching the filters before paging. */
  total: number;
  page: number;
  pageSize: number;
  notice?: string;
};

export type CheckMutationResult = {
  check: BankCheck;
};

async function unwrap<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as {
    success?: boolean;
    data?: T;
    error?: string;
    fieldErrors?: Record<string, string[]>;
    missingMappingKeys?: string[];
  };

  if (!response.ok || body.success === false) {
    const error = new Error(body.error || "Request failed.") as Error & {
      fieldErrors?: Record<string, string[]>;
      missingMappingKeys?: string[];
    };
    error.fieldErrors = body.fieldErrors;
    error.missingMappingKeys = body.missingMappingKeys;
    throw error;
  }
  return body.data as T;
}

function buildQuery(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "" || value === "ALL") continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

export type RegisterFilters = {
  direction?: string;
  status?: string;
  accountId?: number;
  bank?: string;
  /** One payee or customer name; matches the payee and payor columns. */
  payee?: string;
  flag?: string;
  from?: string;
  to?: string;
  q?: string;
  page?: number;
  pageSize?: number;
};

export async function fetchRegister(filters: RegisterFilters): Promise<CheckRegister> {
  return unwrap<CheckRegister>(
    await fetch(`/api/fm/treasury/bank-management-v2/check-clearing-management/register${buildQuery(filters)}`, { cache: "no-store" }),
  );
}

export async function fetchCheckDetail(checkId: number): Promise<{ check: BankCheck; events: CheckEvent[] }> {
  return unwrap(await fetch(`/api/fm/treasury/bank-management-v2/check-clearing-management/${checkId}`, { cache: "no-store" }));
}

export type IssueCheckPayload = {
  bankAccountId: number;
  checkDate: string;
  amount: number;
  payee: string;
  remarks: string | null;
  /** P44: AP-CTL or NTP-CTL. */
  controlKey: "AP_CONTROL" | "NTP_CONTROL";
  /** Prefilled from the series and editable; absent lets the server allocate. */
  checkNo?: string | null;
};

export type NextCheckNo = { checkNo: string; series: string | null };

/** The leaf the issue form should show, read without consuming it. Null when no series has a free number. */
export async function fetchNextCheckNo(accountId: number): Promise<NextCheckNo | null> {
  const response = await fetch(
    `/api/fm/treasury/bank-management-v2/check-clearing-management/next-check-no?bankAccountId=${accountId}`,
    { cache: "no-store" },
  );
  return unwrap<NextCheckNo | null>(response);
}

export type ReceiveCheckPayload = {
  bankAccountId: number;
  checkNo: string;
  checkDate: string;
  amount: number;
  draweeBank: string | null;
  payor: string | null;
  remarks: string | null;
};

export type CheckActionPayload = {
  action: "RELEASE" | "DEPOSIT" | "CLEAR" | "RETURN" | "CANCEL" | "REPLACE";
  returnReason?: string;
  cancelReason?: string;
  note?: string;
  releaseDate?: string;
  depositDate?: string;
  clearedDate?: string;
  replacement?: {
    checkDate: string;
    amount: number;
    checkNo: string;
    draweeBank?: string;
    checkType: "PDC" | "DATED" | "MANAGERS_CHECK";
  };
};

export type DraweeBank = { id: number; name: string };

/** The shared bank registry, so a received check picks one spelling of its drawee bank. */
export async function fetchDraweeBanks(): Promise<DraweeBank[]> {
  const response = await fetch(
    "/api/fm/treasury/bank-management-v2/check-clearing-management/banks",
    { cache: "no-store" },
  );
  const payload = await unwrap<{ banks: DraweeBank[] }>(response);
  return payload.banks;
}

function postJson<T>(url: string, payload: unknown): Promise<T> {
  // A wedged write used to leave the dialog spinning for minutes with no way out, so the
  // request is bounded and says so. The banking instance answers a check write in seconds.
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60_000),
  })
    .then((response) => unwrap<T>(response))
    .catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new Error("The banking instance did not answer within a minute. Nothing was reported as saved — check the register before trying again.");
      }
      throw error;
    });
}

export function issueCheck(payload: IssueCheckPayload): Promise<CheckMutationResult> {
  return postJson("/api/fm/treasury/bank-management-v2/check-clearing-management/issue", payload);
}

export function receiveCheck(payload: ReceiveCheckPayload): Promise<CheckMutationResult> {
  return postJson("/api/fm/treasury/bank-management-v2/check-clearing-management/receive", payload);
}

export function actOnCheck(checkId: number, payload: CheckActionPayload): Promise<CheckMutationResult> {
  return postJson(`/api/fm/treasury/bank-management-v2/check-clearing-management/${checkId}/action`, payload);
}

export type ClearChecksResult = {
  cleared: BankCheck[];
  failures: { checkId: number; message: string }[];
};

/** One row per check: the bank statement clears them on different days. */
export function clearChecks(entries: { checkId: number; clearedDate: string }[]): Promise<ClearChecksResult> {
  return postJson("/api/fm/treasury/bank-management-v2/check-clearing-management/bulk/clear", { entries });
}

export type BatchActionResult = {
  checks: BankCheck[];
  failures: { checkId: number; message: string }[];
};

/** Batch release: one date per check, no journal entry (E09 was posted at issue). */
export async function releaseChecks(entries: { checkId: number; date: string }[]): Promise<BatchActionResult> {
  const result = await postJson<{ released: BankCheck[]; failures: { checkId: number; message: string }[] }>(
    "/api/fm/treasury/bank-management-v2/check-clearing-management/bulk/release",
    { entries },
  );
  return { checks: result.released, failures: result.failures };
}

/** Batch deposit: one date per check, no journal entry (E12 was posted at receive). */
export async function depositChecks(entries: { checkId: number; date: string }[]): Promise<BatchActionResult> {
  const result = await postJson<{ deposited: BankCheck[]; failures: { checkId: number; message: string }[] }>(
    "/api/fm/treasury/bank-management-v2/check-clearing-management/bulk/deposit",
    { entries },
  );
  return { checks: result.deposited, failures: result.failures };
}

export async function listCheckbooks(accountId?: number): Promise<{ series: CheckbookSeries[]; notice?: string }> {
  return unwrap(
    await fetch(`/api/fm/treasury/bank-management-v2/check-clearing-management/checkbooks${buildQuery({ accountId })}`, {
      cache: "no-store",
    }),
  );
}

export async function createCheckbook(payload: {
  bankAccountId: number;
  seriesStart: string;
  seriesEnd: string;
}): Promise<{ series: CheckbookSeries }> {
  return postJson("/api/fm/treasury/bank-management-v2/check-clearing-management/checkbooks", payload);
}
export type PartyOption = { id: number; label: string; description: string | null };

/** Supplier (payee) or customer (payor) options, narrowed by what the operator types. */
export async function fetchParties(kind: "supplier" | "customer", query: string): Promise<PartyOption[]> {
  const data = await unwrap<{ parties: PartyOption[] }>(
    await fetch(
      `/api/fm/treasury/bank-management-v2/check-clearing-management/parties?kind=${kind}${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ""}`,
      { cache: "no-store" },
    ),
  );
  return data.parties;
}

export async function createParty(payload: {
  kind: "supplier" | "customer";
  name: string;
  code?: string;
  storeName?: string;
}): Promise<PartyOption> {
  const data = await unwrap<{ party: PartyOption }>(
    await fetch("/api/fm/treasury/bank-management-v2/check-clearing-management/parties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  return data.party;
}
