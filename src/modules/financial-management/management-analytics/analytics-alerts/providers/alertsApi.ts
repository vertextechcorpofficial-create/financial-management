import type { AlertState, AlertsPayload, Policy } from "../types";

async function read<T>(response: Response, fallback: string): Promise<T> {
  const body = (await response.json()) as { success: true; data: T } | { success: false; error?: string };
  if (!body.success) throw new Error(body.error ?? fallback);
  return body.data;
}

export async function fetchAlerts(
  state?: string,
  type?: string,
  page = 1,
  size = 10,
  company?: string,
): Promise<AlertsPayload> {
  const params = new URLSearchParams();
  if (state) params.set("state", state);
  if (type) params.set("type", type);
  if (company && company.toUpperCase() !== "ALL") params.set("company", company.toLowerCase());
  params.set("page", String(page));
  params.set("size", String(size));
  const query = params.toString();
  const response = await fetch(`/api/fm/management-analytics/alerts${query ? `?${query}` : ""}`, {
    cache: "no-store",
  });
  return read<AlertsPayload>(response, "Failed to load alerts.");
}

export async function generateAlerts(): Promise<{ created: number; skipped: number; drafted: number }> {
  const response = await fetch("/api/fm/management-analytics/alerts/generate", { method: "POST" });
  return read(response, "Failed to run alert sweep.");
}

export async function setAlertState(id: number, state: AlertState): Promise<{ id: number; state: AlertState }> {
  const response = await fetch(`/api/fm/management-analytics/alerts/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state }),
  });
  return read(response, "Failed to update alert.");
}

export async function markAllAlertsRead(): Promise<{ updated: number }> {
  const response = await fetch("/api/fm/management-analytics/alerts/read-all", { method: "POST" });
  return read(response, "Failed to mark alerts as read.");
}

export async function setAlertPolicy(
  id: number,
  body: { isEnabled?: boolean; channel?: string; leadDays?: number; recipients?: string | null },
): Promise<{ id: number }> {
  const response = await fetch(`/api/fm/management-analytics/alerts/policy/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return read(response, "Failed to save delivery rule.");
}

export interface VariancePolicyResult {
  changed: Array<{ setting: string; label: string; from: string; to: string }>;
  missing: string[];
  changeRequestId: number | null;
  policy: Policy;
}

export async function saveVariancePolicy(policy: Policy): Promise<VariancePolicyResult> {
  const response = await fetch("/api/fm/management-analytics/alerts/policy", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(policy),
  });
  return read(response, "Failed to save variance policy.");
}
