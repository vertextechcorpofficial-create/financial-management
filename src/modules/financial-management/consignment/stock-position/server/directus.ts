import "server-only";
import { z } from "zod";

export class StockPositionFailure extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function directusRequest(path: string) {
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "");
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  if (!base || !token) throw new Error("Directus configuration unavailable");
  return fetch(base + "/" + path, {
    cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { Authorization: "Bearer " + token },
  });
}

export async function query<T extends z.ZodRawShape>(
  collection: string, shape: T, filter: object, options: { sort?: string; page?: number; pageSize?: number; fields?: string } = {},
) {
  const params = new URLSearchParams({
    fields: options.fields ?? Object.keys(shape).join(","),
    filter: JSON.stringify(filter), limit: String(options.pageSize ?? 100),
  });
  if (options.sort) params.set("sort", options.sort);
  if (options.page) {
    params.set("page", String(options.page));
    params.set("meta", "filter_count");
  }
  const response = await directusRequest("items/" + collection + "?" + params);
  if (!response.ok) throw new Error("Stock position data unavailable");
  const body = await response.json();
  const items = z.array(z.object(shape)).parse(body.data);
  const total = options.page ? z.number().int().nonnegative().parse(body.meta?.filter_count) : items.length;
  return { items, total };
}

export async function queryAll<T extends z.ZodRawShape>(
  collection: string, shape: T, filter: object, options: { sort?: string; fields?: string; pageSize?: number } = {},
) {
  const pageSize = Math.min(options.pageSize ?? 100, 100);
  const all: z.infer<z.ZodObject<T>>[] = [];
  for (let page = 1; page <= 1000; page += 1) {
    const { items, total } = await query(collection, shape, filter, { ...options, page, pageSize });
    all.push(...items);
    if (!items.length || all.length >= total) return all;
  }
  throw new Error("Stock position data query limit exceeded");
}
