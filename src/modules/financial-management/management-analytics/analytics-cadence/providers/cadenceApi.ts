import type { CadencePayload } from "../types";

export async function fetchCadence(period?: string, company?: string): Promise<CadencePayload> {
  const params = new URLSearchParams();
  if (period) params.set("period", period);
  if (company && company.toUpperCase() !== "ALL") params.set("company", company.toLowerCase());
  const query = params.toString();
  const response = await fetch(`/api/fm/management-analytics/cadence${query ? `?${query}` : ""}`, {
    cache: "no-store",
  });
  const body = (await response.json()) as
    | { success: true; data: CadencePayload }
    | { success: false; error?: string };
  if (!body.success) throw new Error(body.error ?? "Failed to load reporting cadence.");
  return body.data;
}
