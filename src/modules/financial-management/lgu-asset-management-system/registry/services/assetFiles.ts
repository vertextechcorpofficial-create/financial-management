/**
 * Asset photo storage. Server only: the Directus token must never reach the browser,
 * so every read and write of a file goes through here.
 */

const BASE = process.env.NEXT_PUBLIC_API_BASE_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;

/** Docx module 3: PNG, JPG or WebP, up to 2 MB. */
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const PHOTO_TYPES = ["image/png", "image/jpeg", "image/webp"];

const FILE_ID = /^[A-Za-z0-9-]{8,64}$/;

function base(): string {
  if (!BASE) throw new Error("NEXT_PUBLIC_API_BASE_URL is not set");
  return BASE.replace(/\/+$/, "");
}

export interface StoredImage {
  bytes: ArrayBuffer;
  contentType: string;
}

export async function readAssetImage(id: string): Promise<StoredImage | null> {
  if (!FILE_ID.test(id)) return null;
  const res = await fetch(base() + "/assets/" + id, {
    headers: { Authorization: "Bearer " + (TOKEN ?? "") },
    cache: "no-store",
  });
  if (!res.ok) return null;
  return {
    bytes: await res.arrayBuffer(),
    contentType: res.headers.get("content-type") || "application/octet-stream",
  };
}

export interface PhotoCheck {
  ok: boolean;
  message?: string;
}

export function checkPhoto(file: File): PhotoCheck {
  if (!PHOTO_TYPES.includes(file.type)) {
    return { ok: false, message: "The photo must be a PNG, JPG or WebP image." };
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return { ok: false, message: "The photo must be 2 MB or smaller." };
  }
  return { ok: true };
}

export async function storeAssetImage(file: File): Promise<string> {
  const body = new FormData();
  body.append("file", file, file.name || "asset-photo");

  const res = await fetch(base() + "/files", {
    method: "POST",
    headers: { Authorization: "Bearer " + (TOKEN ?? "") },
    body,
  });

  const json = (await res.json().catch(() => ({}))) as {
    data?: { id?: string };
    errors?: Array<{ message?: string }>;
  };

  if (!res.ok || !json.data?.id) {
    throw new Error(json.errors?.[0]?.message || "The photo could not be stored");
  }
  return json.data.id;
}
