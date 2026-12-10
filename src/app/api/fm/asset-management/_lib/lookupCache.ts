/**
 * Lightweight in-memory TTL cache for rarely changing Directus lookup tables
 * (departments, asset_classes, depreciation_methods, conventions, items, etc.).
 * Keeps navigation between Asset Management submodules fast without stale writes.
 */

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const lookupCache = new Map<string, CacheEntry<unknown>>();
const DEFAULT_TTL_MS = 120_000; // 2 minutes

export async function cachedDirectusList<T>(
  apiBaseUrl: string,
  authHeaders: Record<string, string>,
  path: string,
  ttlMs: number = DEFAULT_TTL_MS
): Promise<T[]> {
  const now = Date.now();
  const cached = lookupCache.get(path);
  if (cached && cached.expiresAt > now) {
    return cached.data as T[];
  }

  try {
    const res = await fetch(`${apiBaseUrl}${path}`, {
      headers: authHeaders,
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: T[] };
    const data = Array.isArray(json.data) ? json.data : [];
    lookupCache.set(path, { data, expiresAt: now + ttlMs });
    return data;
  } catch {
    return [];
  }
}

export function invalidateDirectusCache(pathPrefix?: string) {
  if (!pathPrefix) {
    lookupCache.clear();
    return;
  }
  for (const key of lookupCache.keys()) {
    if (key.startsWith(pathPrefix)) {
      lookupCache.delete(key);
    }
  }
}
