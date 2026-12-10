"use client";

import type { CheckFilters, ChecksPage, DashboardSummary } from "../types";

/** Client side of the two read-only dashboard routes. */

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

async function read<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const body = (await response.json().catch(() => null)) as { success?: boolean; data?: T; error?: string } | null;
  if (!response.ok || !body?.success || body.data === undefined) {
    throw new Error(body?.error ?? `Request failed (${response.status}).`);
  }
  return body.data;
}

/** The charts and the table read this one filter shape, so they cannot disagree. */
export type DashboardQuery = {
  from: string;
  to: string;
  bankId?: number;
  status?: string;
};

export function fetchSummary(filters: DashboardQuery): Promise<DashboardSummary> {
  return read<DashboardSummary>(
    `/api/fm/treasury/bank-management-v2/check-dashboard/summary${query({
      from: filters.from,
      to: filters.to,
      bankId: filters.bankId,
      status: filters.status,
    })}`,
  );
}

export function fetchChecks(filters: CheckFilters & { page: number; pageSize: number }): Promise<ChecksPage> {
  return read<ChecksPage>(
    `/api/fm/treasury/bank-management-v2/check-dashboard/checks${query({
      from: filters.from,
      to: filters.to,
      status: filters.status,
      month: filters.month,
      bankId: filters.bankId,
      q: filters.q,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );
}
