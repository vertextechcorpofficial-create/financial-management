const DIRECTUS_URL = (process.env.NEXT_PUBLIC_API_BASE_URL || "").replace(/\/+$/, "");
const DIRECTUS_TOKEN = process.env.DIRECTUS_STATIC_TOKEN || "";

export class BankReconciliationDirectusError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly collection?: string
  ) {
    super(message);
    this.name = "BankReconciliationDirectusError";
  }
}

function ensureConfigured() {
  if (!DIRECTUS_URL || !DIRECTUS_TOKEN) {
    throw new BankReconciliationDirectusError("Directus is not configured for Bank Reconciliation.", 503);
  }
}

export async function directusItems<T>(
  collection: string,
  params: URLSearchParams | Record<string, string | number | boolean> = {},
  options: { signal?: AbortSignal; limit?: number } = {}
): Promise<T[]> {
  ensureConfigured();
  const query = params instanceof URLSearchParams ? params : new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)])
  );
  if (options.limit !== undefined && !query.has("limit")) query.set("limit", String(options.limit));
  query.set("cache", "no-store");

  let response: Response;
  try {
    response = await fetch(`${DIRECTUS_URL}/items/${collection}?${query.toString()}`, {
      headers: {
        Authorization: `Bearer ${DIRECTUS_TOKEN}`,
        Accept: "application/json"
      },
      cache: "no-store",
      signal: options.signal
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new BankReconciliationDirectusError("Directus is unavailable. Please retry.", 503, collection);
  }

  const body = await response.json().catch(() => null) as { data?: unknown; errors?: Array<{ message?: string }> } | null;
  if (!response.ok) {
    const message = body?.errors?.[0]?.message
      || (response.status === 403 ? `Directus access is not configured for ${collection}.` : "Directus request failed.");
    throw new BankReconciliationDirectusError(message, response.status >= 500 ? 503 : response.status, collection);
  }
  if (!Array.isArray(body?.data)) {
    throw new BankReconciliationDirectusError("Directus returned an invalid item response.", 503, collection);
  }
  return body.data as T[];
}

export async function directusItemsPage<T>(
  collection: string,
  params: URLSearchParams | Record<string, string | number | boolean> = {},
  options: { signal?: AbortSignal } = {}
): Promise<{ items: T[]; total: number }> {
  ensureConfigured();
  const query = params instanceof URLSearchParams ? new URLSearchParams(params) : new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)])
  );
  query.set("meta", "filter_count");
  query.set("cache", "no-store");

  let response: Response;
  try {
    response = await fetch(`${DIRECTUS_URL}/items/${collection}?${query.toString()}`, {
      headers: {
        Authorization: `Bearer ${DIRECTUS_TOKEN}`,
        Accept: "application/json"
      },
      cache: "no-store",
      signal: options.signal
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new BankReconciliationDirectusError("Directus is unavailable. Please retry.", 503, collection);
  }

  const body = await response.json().catch(() => null) as {
    data?: unknown;
    meta?: { filter_count?: unknown };
    errors?: Array<{ message?: string }>;
  } | null;
  if (!response.ok) {
    const message = body?.errors?.[0]?.message
      || (response.status === 403 ? `Directus access is not configured for ${collection}.` : "Directus request failed.");
    throw new BankReconciliationDirectusError(message, response.status >= 500 ? 503 : response.status, collection);
  }
  if (!Array.isArray(body?.data)) {
    throw new BankReconciliationDirectusError("Directus returned an invalid item response.", 503, collection);
  }
  const total = Number(body.meta?.filter_count);
  return {
    items: body.data as T[],
    total: Number.isFinite(total) ? total : body.data.length
  };
}

export async function directusCreate<T>(
  collection: string,
  payload: Record<string, unknown>,
  options: { signal?: AbortSignal } = {}
): Promise<T> {
  const created = await directusCreateMany<T>(collection, [payload], options);
  if (!created[0]) {
    throw new BankReconciliationDirectusError("Directus returned an invalid create response.", 503, collection);
  }
  return created[0];
}

export async function directusCreateMany<T>(
  collection: string,
  payloads: Record<string, unknown>[],
  options: { signal?: AbortSignal } = {}
): Promise<T[]> {
  if (payloads.length === 0) return [];
  ensureConfigured();
  let response: Response;
  try {
    response = await fetch(`${DIRECTUS_URL}/items/${collection}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${DIRECTUS_TOKEN}`,
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payloads),
      cache: "no-store",
      signal: options.signal
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new BankReconciliationDirectusError("Directus is unavailable. Please retry.", 503, collection);
  }
  const body = await response.json().catch(() => null) as { data?: unknown; errors?: Array<{ message?: string }> } | null;
  if (!response.ok || !Array.isArray(body?.data)) {
    const message = body?.errors?.[0]?.message || "Unable to create the Directus records.";
    throw new BankReconciliationDirectusError(message, response.status >= 500 ? 503 : response.status, collection);
  }
  return body.data as T[];
}

export async function directusUpdate(
  collection: string,
  filter: Record<string, unknown>,
  payload: Record<string, unknown>,
  options: { signal?: AbortSignal } = {}
): Promise<Record<string, unknown>[]> {
  ensureConfigured();
  let response: Response;
  try {
    response = await fetch(`${DIRECTUS_URL}/items/${collection}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${DIRECTUS_TOKEN}`,
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ query: { filter }, data: payload }),
      cache: "no-store",
      signal: options.signal
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new BankReconciliationDirectusError("Directus is unavailable. Please retry.", 503, collection);
  }
  const body = await response.json().catch(() => null) as { data?: unknown; errors?: Array<{ message?: string }> } | null;
  if (!response.ok) {
    const message = body?.errors?.[0]?.message || "Unable to update the Directus record.";
    throw new BankReconciliationDirectusError(message, response.status >= 500 ? 503 : response.status, collection);
  }
  return Array.isArray(body?.data) ? body.data as Record<string, unknown>[] : [];
}

export async function directusDelete(
  collection: string,
  id: number | string,
  options: { signal?: AbortSignal } = {}
): Promise<void> {
  ensureConfigured();
  let response: Response;
  try {
    response = await fetch(`${DIRECTUS_URL}/items/${collection}/${id}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${DIRECTUS_TOKEN}`,
        Accept: "application/json"
      },
      cache: "no-store",
      signal: options.signal
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new BankReconciliationDirectusError("Directus is unavailable. Please retry.", 503, collection);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { errors?: Array<{ message?: string }> } | null;
    const message = body?.errors?.[0]?.message || "Unable to delete the Directus record.";
    throw new BankReconciliationDirectusError(message, response.status >= 500 ? 503 : response.status, collection);
  }
}

export async function directusItem<T>(
  collection: string,
  id: number | string,
  options: { fields?: string; signal?: AbortSignal } = {}
): Promise<T | null> {
  ensureConfigured();
  const query = new URLSearchParams();
  if (options.fields) query.set("fields", options.fields);

  let response: Response;
  try {
    response = await fetch(`${DIRECTUS_URL}/items/${collection}/${encodeURIComponent(String(id))}${query.size ? `?${query}` : ""}`, {
      headers: {
        Authorization: `Bearer ${DIRECTUS_TOKEN}`,
        Accept: "application/json"
      },
      cache: "no-store",
      signal: options.signal
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new BankReconciliationDirectusError("Directus is unavailable. Please retry.", 503, collection);
  }
  if (response.status === 404) return null;
  const body = await response.json().catch(() => null) as { data?: unknown; errors?: Array<{ message?: string }> } | null;
  if (!response.ok) {
    const message = body?.errors?.[0]?.message
      || (response.status === 403 ? `Directus access is not configured for ${collection}.` : "Directus request failed.");
    throw new BankReconciliationDirectusError(message, response.status >= 500 ? 503 : response.status, collection);
  }
  return (body?.data as T | undefined) ?? null;
}
