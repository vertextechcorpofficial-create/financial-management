import "server-only";
import { cookies } from "next/headers";
import { COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";

export const PAGE_SIZE = 1000;
export const CHUNK_SIZE = 400;
export const PAGE_CONCURRENCY = 6;
export const CHUNK_CONCURRENCY = 8;
export const DAY_MS = 86_400_000;

export class CustomerMasterlistHttpError extends Error {
  status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "CustomerMasterlistHttpError";
    this.status = status;
    this.code = code;
  }
}

export interface DirectusConfig {
  baseUrl: string;
  token: string;
}

export interface AuthenticatedActor {
  userId: number;
  userName: string;
  email: string;
  companyId: number | null;
  isAdmin: boolean;
  businessDate: string;
}

interface DirectusListEnvelope<T> {
  data?: T[];
  meta?: {
    filter_count?: number | string | null;
  } | null;
  errors?: Array<{
    message?: string;
    extensions?: { code?: string };
  }>;
}

export function getDirectusConfig(): DirectusConfig {
  const rawUrl = (
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.DIRECTUS_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const token = (
    process.env.DIRECTUS_STATIC_TOKEN ||
    process.env.DIRECTUS_TOKEN ||
    ""
  ).trim();

  if (!rawUrl || !token) {
    throw new CustomerMasterlistHttpError(
      "Directus connection is not configured (NEXT_PUBLIC_API_BASE_URL / DIRECTUS_STATIC_TOKEN).",
      503,
    );
  }
  const baseUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
  return { baseUrl, token };
}

export function getManilaBusinessDate(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Manila",
  }).format(new Date());
}

export function parseFlag(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val === 1;
  if (typeof val === "string") {
    const t = val.trim().toLowerCase();
    return t === "1" || t === "true";
  }
  if (typeof val === "object") {
    const rec = val as { type?: unknown; data?: unknown };
    if (rec.type === "Buffer" && Array.isArray(rec.data)) {
      return rec.data.some((b) => Number(b) !== 0);
    }
    if (Array.isArray(val)) {
      return val.some((b) => Number(b) !== 0);
    }
  }
  return false;
}

export function toCents(val: unknown): number {
  if (val === null || val === undefined || val === "") return 0;
  const num =
    typeof val === "number"
      ? val
      : Number(String(val).trim().replace(/,/g, ""));
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function extractIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila" }).format(
    parsed,
  );
}

export function isoDateToUtcMs(isoDate: string): number | null {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function addDaysIso(isoDate: string, days: number): string {
  const ms = isoDateToUtcMs(isoDate);
  if (ms === null || !Number.isFinite(days) || days === 0) return isoDate;
  const d = new Date(ms + Math.round(days) * DAY_MS);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function diffDaysIso(laterIso: string, earlierIso: string): number {
  const a = isoDateToUtcMs(laterIso);
  const b = isoDateToUtcMs(earlierIso);
  if (a === null || b === null) return 0;
  return Math.floor((a - b) / DAY_MS);
}

export async function runBatched<T, R>(
  items: T[],
  worker: (item: T) => Promise<R>,
  concurrency: number,
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const slice = items.slice(i, i + concurrency);
    const batch = await Promise.all(slice.map(worker));
    results.push(...batch);
  }
  return results;
}

export async function directusRequest<T>(
  config: DirectusConfig,
  resourcePath: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<{ data: T; meta?: DirectusListEnvelope<unknown>["meta"] }> {
  const url = resourcePath.startsWith("http")
    ? resourcePath
    : `${config.baseUrl}/${resourcePath.replace(/^\/+/, "")}`;

  const res = await fetch(url, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.token}`,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(options.timeoutMs ?? 25_000),
  });

  if (res.status === 204) {
    return { data: null as unknown as T };
  }

  const text = await res.text().catch(() => "");
  let json: DirectusListEnvelope<unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as DirectusListEnvelope<unknown>) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const code = json?.errors?.[0]?.extensions?.code;
    const errMsg = json?.errors?.[0]?.message || text.slice(0, 220) || res.statusText;
    if (code === "RECORD_NOT_UNIQUE" || code === "VALUE_NOT_UNIQUE") {
      throw new CustomerMasterlistHttpError(
        "A record with this unique identifier or TIN already exists.",
        409,
      );
    }
    const err = new Error(
      `Directus request failed (${res.status}): ${errMsg}`,
    ) as Error & { status?: number; directusCode?: string };
    err.status = res.status;
    err.directusCode = code;
    throw err;
  }

  return {
    data: (json && "data" in json ? json.data : json) as T,
    meta: json?.meta,
  };
}

export async function fetchDirectusRows<T>(
  config: DirectusConfig,
  resourcePath: string,
): Promise<T[]> {
  const env = await directusRequest<T[]>(config, resourcePath);
  return Array.isArray(env.data) ? env.data : [];
}

export async function fetchPaginatedFast<T>(
  config: DirectusConfig,
  collection: string,
  fields: string,
  filterQuery = "",
  pageSize = PAGE_SIZE,
): Promise<T[]> {
  const sep = filterQuery ? `&${filterQuery}` : "";
  const firstPath = `items/${collection}?fields=${encodeURIComponent(
    fields,
  )}${sep}&limit=${pageSize}&offset=0&meta=filter_count`;

  const firstEnvelope = await directusRequest<T[]>(config, firstPath);
  const firstPage = Array.isArray(firstEnvelope.data) ? firstEnvelope.data : [];
  if (firstPage.length < pageSize) {
    return firstPage;
  }

  const totalCount = Number(firstEnvelope.meta?.filter_count);
  if (Number.isFinite(totalCount) && totalCount > firstPage.length) {
    const offsets: number[] = [];
    for (let offset = pageSize; offset < totalCount; offset += pageSize) {
      offsets.push(offset);
    }

    const restPages = await runBatched(
      offsets,
      (offset) =>
        fetchDirectusRows<T>(
          config,
          `items/${collection}?fields=${encodeURIComponent(
            fields,
          )}${sep}&limit=${pageSize}&offset=${offset}`,
        ),
      PAGE_CONCURRENCY,
    );

    return [firstPage, ...restPages].flat();
  }

  const all = [...firstPage];
  let offset = pageSize;
  while (true) {
    const page = await fetchDirectusRows<T>(
      config,
      `items/${collection}?fields=${encodeURIComponent(
        fields,
      )}${sep}&limit=${pageSize}&offset=${offset}`,
    );
    all.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

export async function fetchByIdsChunked<T>(
  config: DirectusConfig,
  collection: string,
  fields: string,
  idField: string,
  ids: Array<number | string>,
  extraFilter = "",
): Promise<T[]> {
  if (ids.length === 0) return [];
  const uniqueIds = Array.from(new Set(ids));
  const chunks: Array<Array<number | string>> = [];
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    chunks.push(uniqueIds.slice(i, i + CHUNK_SIZE));
  }

  const batches = await runBatched(
    chunks,
    async (chunk) => {
      const encodedList = chunk
        .map((v) => encodeURIComponent(String(v)))
        .join(",");
      const extra = extraFilter ? `&${extraFilter}` : "";
      const path = `items/${collection}?fields=${encodeURIComponent(
        fields,
      )}&filter[${idField}][_in]=${encodedList}${extra}&limit=-1`;
      return fetchDirectusRows<T>(config, path);
    },
    CHUNK_CONCURRENCY,
  );

  return batches.flat();
}

export async function authenticateCustomerMasterlistActor(): Promise<{
  config: DirectusConfig;
  actor: AuthenticatedActor;
}> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;

  if (!token) {
    throw new CustomerMasterlistHttpError(
      "Unauthorized: Missing access token.",
      401,
    );
  }

  const payload = decodeJwtPayload(token);
  if (!payload) {
    throw new CustomerMasterlistHttpError(
      "Unauthorized: Invalid access token.",
      401,
    );
  }

  if (payload.exp && payload.exp * 1000 <= Date.now()) {
    throw new CustomerMasterlistHttpError(
      "Session expired. Please sign in again.",
      401,
    );
  }

  const config = getDirectusConfig();
  const businessDate = getManilaBusinessDate();

  const rawId = payload.id ?? payload.user_id ?? payload.sub;
  const candidateId = Number(rawId);
  const email = typeof payload.email === "string" ? payload.email.trim() : "";

  interface DirectusErpUser {
    user_id: number;
    user_fname?: string | null;
    user_lname?: string | null;
    user_email?: string | null;
    role?: string | null;
    isAdmin?: unknown;
    is_deleted?: unknown;
    is_blocked?: unknown;
    company_id?: number | string | null;
  }

  let erpUser: DirectusErpUser | null = null;
  if (Number.isInteger(candidateId) && candidateId > 0) {
    const rows = await fetchDirectusRows<DirectusErpUser>(
      config,
      `items/user?fields=user_id,user_fname,user_lname,user_email,role,isAdmin,is_deleted,is_blocked,company_id&filter[user_id][_eq]=${candidateId}&limit=1`,
    ).catch(() => []);
    erpUser = rows[0] ?? null;
  }

  if (!erpUser && email) {
    const rows = await fetchDirectusRows<DirectusErpUser>(
      config,
      `items/user?fields=user_id,user_fname,user_lname,user_email,role,isAdmin,is_deleted,is_blocked,company_id&filter[user_email][_eq]=${encodeURIComponent(
        email,
      )}&limit=1`,
    ).catch(() => []);
    erpUser = rows[0] ?? null;
  }

  if (erpUser && (parseFlag(erpUser.is_deleted) || parseFlag(erpUser.is_blocked))) {
    throw new CustomerMasterlistHttpError("Account is inactive or blocked.", 403);
  }

  const isAdmin =
    payload.role === "ADMIN" ||
    erpUser?.role === "ADMIN" ||
    parseFlag(erpUser?.isAdmin);

  const userId =
    erpUser?.user_id ?? (Number.isInteger(candidateId) && candidateId > 0 ? candidateId : 0);

  // Module-level RBAC check (ISO 27001) when module row exists in Directus
  if (!isAdmin && userId > 0) {
    try {
      const modules = await fetchDirectusRows<{
        id: number;
        base_path: string | null;
      }>(
        config,
        `items/modules?fields=id,base_path&filter[base_path][_eq]=${encodeURIComponent(
          "/fm/collection-and-receivables/customer-masterlist",
        )}&filter[status][_eq]=active&limit=1`,
      );
      const leaf = modules[0];
      if (leaf) {
        const access = await fetchDirectusRows<{ module_id: number }>(
          config,
          `items/user_access_modules?fields=module_id&filter[module_id][_eq]=${leaf.id}&filter[user_id][_eq]=${userId}&limit=1`,
        );
        if (access.length === 0) {
          throw new CustomerMasterlistHttpError(
            "Forbidden: Customer Masterlist module access is required.",
            403,
          );
        }
      }
    } catch (err) {
      if (err instanceof CustomerMasterlistHttpError) throw err;
    }
  }

  const first =
    erpUser?.user_fname ||
    (typeof payload.FirstName === "string" ? payload.FirstName : "") ||
    "";
  const last =
    erpUser?.user_lname ||
    (typeof payload.LastName === "string" ? payload.LastName : "") ||
    "";
  const userName =
    [first.trim(), last.trim()].filter(Boolean).join(" ") ||
    email ||
    `User #${userId || 1}`;

  const companyId =
    erpUser?.company_id != null && Number.isFinite(Number(erpUser.company_id))
      ? Number(erpUser.company_id)
      : null;

  return {
    config,
    actor: {
      userId,
      userName,
      email,
      companyId,
      isAdmin,
      businessDate,
    },
  };
}
