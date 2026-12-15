import { headers } from "next/headers";
import { JournalEntry, JournalEntryListSchema, PostedAdjustmentTotals } from "../types";

/**
 * Absolute URL + cookie header for calling this app's own FM BFF from server
 * code. The BFF authenticates via the session cookie (requireAjeAccess), so
 * the caller's cookie header is forwarded. Falls back to FM_APP_BASE_URL when
 * there is no request scope.
 */
async function bffPostedTotalsTarget(): Promise<{ url: string; cookie: string }> {
  const path = "/api/fm/financial-statements/adjusting-journal-entries/posted-totals";
  try {
    const requestHeaders = await headers();
    const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
    if (host) {
      const proto = (requestHeaders.get("x-forwarded-proto") ?? "http").split(",")[0].trim() || "http";
      return { url: `${proto}://${host}${path}`, cookie: requestHeaders.get("cookie") ?? "" };
    }
  } catch {
    // No request scope (e.g. a script); fall through to the configured base URL.
  }
  const base = (process.env.FM_APP_BASE_URL || "").replace(/\/+$/, "");
  if (!base) throw new Error("Failed to fetch posted adjusting entry totals: app origin unavailable");
  return { url: `${base}${path}`, cookie: "" };
}

/**
 * Server-side service for fetching general ledger entries from the master database.
 * This service directly communicates with the external backend API.
 */
export async function getJournalEntries(
  startDate: string,
  endDate: string,
  token?: string,
  accountNumber?: string
): Promise<JournalEntry[]> {
  const API_BASE = `${process.env.SPRING_API_BASE_URL}/api/view-general-ledger-master/filter`;
  let url = `${API_BASE}?startDate=${startDate}&endDate=${endDate}`;

  if (accountNumber) {
    url += `&accountNumber=${accountNumber}`;
  }

  try {
    const headers: Record<string, string> = {
      'cache-no-store': 'true'
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      method: "GET",
      headers,
      cache: 'no-store'
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch journal entries: ${response.statusText}`);
    }

    const data = await response.json();

    // Validate the response data using Zod
    const validated = JournalEntryListSchema.safeParse(data);

    if (!validated.success) {
      console.error("Data validation failed:", validated.error);
      // Fallback to returning raw data if validation fails in a non-breaking way, 
      // but log the schema mismatch for maintenance.
      return data as JournalEntry[];
    }

    return validated.data;
  } catch (error) {
    console.error("Journal Entry Service Error:", error);
    throw error;
  }
}

export async function getGroupedJournalEntries(
  searchParams: URLSearchParams,
  token?: string
): Promise<unknown> {
  const API_BASE = `${process.env.SPRING_API_BASE_URL}/api/view-general-ledger-master/grouped`;
  const url = `${API_BASE}?${searchParams.toString()}`;

  try {
    const headers: Record<string, string> = {
      "cache-no-store": "true",
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      method: "GET",
      headers,
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch grouped journal entries: ${response.statusText}`);
    }

    return response.json();
  } catch (error) {
    console.error("Grouped Journal Entry Service Error:", error);
    throw error;
  }
}

export async function getPostedAdjustmentTotals(
  sourceJeNos: string[],
  // Retained for signature compatibility; the FM BFF authenticates via the
  // forwarded session cookie instead of a bearer token.
  _token?: string
): Promise<PostedAdjustmentTotals[]> {
  void _token;
  const uniqueSourceJeNos = Array.from(new Set(sourceJeNos.map((jeNo) => jeNo.trim()).filter(Boolean)));
  if (uniqueSourceJeNos.length === 0) return [];

  try {
    const { url, cookie } = await bffPostedTotalsTarget();
    const requestHeaders: Record<string, string> = {
      "cache-no-store": "true",
      "Content-Type": "application/json",
    };
    if (cookie) requestHeaders.Cookie = cookie;

    const response = await fetch(url, {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify(uniqueSourceJeNos),
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch posted adjusting entry totals: ${response.statusText}`);
    }

    const data = await response.json();
    if (!Array.isArray(data)) return [];

    return data.map((row: Partial<PostedAdjustmentTotals>) => ({
      sourceJeNo: String(row.sourceJeNo ?? ""),
      totalDebit: Number(row.totalDebit ?? 0),
      totalCredit: Number(row.totalCredit ?? 0),
      variance: Number(row.variance ?? 0),
    })).filter((row) => row.sourceJeNo);
  } catch (error) {
    console.error("Posted Adjustment Totals Service Error:", error);
    throw error;
  }
}

export async function getJournalEntryDrillDown(
  jeNo: string,
  token?: string
): Promise<unknown> {
  const API_BASE = `${process.env.SPRING_API_BASE_URL}/api/journal-entry/drill-down`;
  const url = `${API_BASE}?jeNo=${jeNo}`;

  try {
    const headers: Record<string, string> = {
      'cache-no-store': 'true'
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      method: "GET",
      headers,
      cache: 'no-store'
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch drill down data: ${response.statusText}`);
    }

    const data = await response.json();
    return data;
  } catch (error) {
    console.error("Journal Entry Drill Down Service Error:", error);
    throw error;
  }
}
