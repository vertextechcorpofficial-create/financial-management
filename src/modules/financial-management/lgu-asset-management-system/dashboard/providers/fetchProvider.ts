import type { LguDashboardData } from "../types";

const API = "/api/fm/lgu-asset-management-system/dashboard";

async function safeJson(res: Response): Promise<unknown> {
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) return res.json();
  return res.text();
}

function errMsg(data: unknown): string {
  if (!data) return "Request failed";
  if (typeof data === "string") return data;
  const d = data as Record<string, unknown>;
  const errors = d?.errors as Array<Record<string, unknown>> | undefined;
  return String(errors?.[0]?.message || d?.message || d?.error || "Request failed");
}

export async function fetchDashboard(): Promise<LguDashboardData> {
  const res = await fetch(API, { cache: "no-store" });
  const data = await safeJson(res);
  if (!res.ok) throw new Error(errMsg(data));
  return data as LguDashboardData;
}
