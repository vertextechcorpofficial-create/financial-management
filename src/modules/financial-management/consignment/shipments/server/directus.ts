import "server-only";
import { z } from "zod";

export class ShipmentFailure extends Error {
  constructor(readonly status: number, message: string, readonly fieldErrors?: Record<string, string>, readonly preview?: unknown) { super(message); }
}

export function validId(id: string) {
  if (!/^[1-9]\d*$/.test(id)) throw new ShipmentFailure(400, "Invalid shipment ID.");
  return id;
}

export function directusRequest(path: string, patch?: object) {
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "");
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  if (!base || !token) throw new Error("Directus configuration unavailable");
  return fetch(base + "/" + path, {
    ...(patch ? { method: "PATCH", body: JSON.stringify(patch) } : {}),
    cache: "no-store", signal: AbortSignal.timeout(patch ? 30000 : 10000),
    headers: { Authorization: "Bearer " + token, ...(patch ? { "Content-Type": "application/json" } : {}) },
  });
}

export async function query<T extends z.ZodRawShape>(
  collection: string, shape: T, filter: object, options: { sort?: string; page?: number; pageSize?: number; fields?: string } = {},
) {
  const params = new URLSearchParams({
    fields: options.fields ?? Object.keys(shape).join(","),
    filter: JSON.stringify(filter), limit: String(options.pageSize ?? 2),
  });
  if (options.sort) params.set("sort", options.sort);
  if (options.page) {
    params.set("page", String(options.page));
    params.set("meta", "filter_count");
  }
  const response = await directusRequest("items/" + collection + "?" + params);
  if (!response.ok) throw new Error("Shipment data unavailable");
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
  for (let page = 1; page <= 200; page += 1) {
    const { items, total } = await query(collection, shape, filter, { ...options, page, pageSize });
    all.push(...items);
    if (!items.length || all.length >= total) return all;
  }
  throw new Error("Shipment data query limit exceeded");
}

export function pagination(params: URLSearchParams, message: string) {
  const page = Number(params.get("page") || 1);
  const pageSize = Number(params.get("pageSize") || 25);
  if (![params.get("page"), params.get("pageSize")].every(value => !value || /^\d+$/.test(value)) ||
      !Number.isInteger(page) || page < 1 || page > 2147483647 || pageSize < 1 || pageSize > 100) {
    throw new ShipmentFailure(400, message);
  }
  return { page, pageSize };
}
