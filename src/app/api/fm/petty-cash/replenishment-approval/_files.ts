import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { voucherFileError, VOUCHER_FILE_LIMIT } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/utils/voucherFiles";
import type { VoucherAttachment } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/voucher-types";

export function fileError(message: string, status: number) { return NextResponse.json({ code: "INVALID_REQUEST", message, requestId: crypto.randomUUID() }, { status, headers: { "Cache-Control": "no-store" } }); }
function directus() {
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const token = process.env.DIRECTUS_STATIC_TOKEN || process.env.DIRECTUS_SERVICE_TOKEN;
  if (!base || !token) throw new Error("Supporting file storage is not configured.");
  return { base, headers: { Authorization: `Bearer ${token}` } };
}

const attachmentFolder = "7e821a76-313c-4f4b-82ed-458aae43f54d";
const ruleObject = z.record(z.string(), z.unknown());
const folderId = z.uuid().transform(value => value.toLowerCase());

function excludesAttachments(rule: unknown): boolean {
  const parsed = ruleObject.safeParse(rule);
  if (!parsed.success) return false;
  const { _and, _or, folder } = parsed.data;
  if (Array.isArray(_or)) return _or.length > 0 && _or.every(excludesAttachments);
  if (Array.isArray(_and) && _and.some(excludesAttachments)) return true;
  const filter = ruleObject.safeParse(folder);
  if (!filter.success) return false;
  const { _null, _neq, _eq, _in, _nin } = filter.data;
  const equal = folderId.safeParse(_eq);
  const include = folderId.array().safeParse(_in);
  const exclude = folderId.array().safeParse(_nin);
  return _null === true || folderId.safeParse(_neq).data === attachmentFolder ||
    (equal.success && equal.data !== attachmentFolder) ||
    (include.success && !include.data.includes(attachmentFolder)) ||
    (exclude.success && exclude.data.includes(attachmentFolder));
}

async function verifyPrivateAttachmentFolder(service: ReturnType<typeof directus>) {
  const options = { headers: service.headers, cache: "no-store" as const, signal: AbortSignal.timeout(10_000) };
  const folder = await fetch(`${service.base}/folders/${attachmentFolder}?fields=id,name,parent`, options);
  if (!folder.ok || !z.object({ data: z.object({
    id: z.literal(attachmentFolder), name: z.literal("Petty Cash Documents"), parent: z.null(),
  }) }).safeParse(await folder.json()).success) throw new Error("Missing private Petty Cash folder.");
  const query = new URLSearchParams({ fields: "permissions", sort: "id", limit: "100",
    "filter[collection][_in]": "directus_files,*", "filter[action][_in]": "read,update,delete,share",
  });
  for (let offset = 0; ; offset += 100) {
    query.set("offset", String(offset));
    const permissions = await fetch(`${service.base}/permissions?${query}`, options);
    if (!permissions.ok) throw new Error("Unable to verify private Petty Cash storage.");
    const { data } = z.object({ data: z.array(z.object({ permissions: z.unknown() })) }).parse(await permissions.json());
    if (!data.every(rule => excludesAttachments(rule.permissions))) throw new Error("Petty Cash folder is accessible outside the service.");
    if (data.length < 100) return;
  }
}
export function signature(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((value, i) => bytes[i] === value)) return "image/png";
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString("ascii") === "%PDF-") return "application/pdf";
  return null;
}
const checksum = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const commandKey = (requestId: string) => { const value = createHash("sha256").update(`PCV_COMPLETE:${requestId}`).digest("hex"); return `${value.slice(0,8)}-${value.slice(8,12)}-4${value.slice(13,16)}-8${value.slice(17,20)}-${value.slice(20,32)}`; };
function cookiesFrom(from: Response, to: Response) { for (const cookie of from.headers.getSetCookie()) to.headers.append("Set-Cookie", cookie); return to; }
async function storedBytes(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader(); if (!reader) throw new Error("File data is unavailable.");
  const chunks: Uint8Array[] = []; let size = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > VOUCHER_FILE_LIMIT) throw new Error("Stored file exceeds the 5 MB limit."); chunks.push(value); } }
  finally { await reader.cancel().catch(() => undefined); }
  return Buffer.concat(chunks, size);
}
type FileOwner = "disbursement/vouchers" | "replenishment/requests";
type FileBackend = (path: string, init?: RequestInit) => Promise<Response>;
export async function uploadVoucherFile(voucherId: string, form: FormData, owner: FileOwner, backend: FileBackend) {
  const file = form.get("file"), requestId = String(form.get("requestId") || ""), version = Number(form.get("version")), lineId = Number(form.get("lineId"));
  if (!(file instanceof File)) return fileError("Choose a supporting file.", 400);
  const invalid = voucherFileError(file); if (invalid) return fileError(invalid.message, invalid.status);
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId) || !Number.isSafeInteger(version) || version < 0 || owner === "disbursement/vouchers" && (!Number.isSafeInteger(lineId) || lineId <= 0)) return fileError("Send the document version, receipt line when applicable, and a stable request UUID.", 400);
  const bytes = new Uint8Array(await file.arrayBuffer()), mimeType = signature(bytes);
  const extensionMime = /\.png$/i.test(file.name) ? "image/png" : /\.pdf$/i.test(file.name) ? "application/pdf" : "image/jpeg";
  if (!mimeType || mimeType !== extensionMime || file.type && file.type !== mimeType) return fileError("The file contents do not match a supported JPG, PNG, or PDF format.", 415);
  let service;
  try {
    service = directus();
    await verifyPrivateAttachmentFolder(service);
  } catch {
    return fileError("Private Petty Cash file storage is unavailable. Retry after storage access is restored.", 503);
  }
  const path = `${owner}/${voucherId}/attachments`;
  const reserve = await backend(`${path}/reserve`, { method: "POST", body: JSON.stringify({ requestId, version, ...(owner === "disbursement/vouchers" ? { lineId } : {}), filename: file.name, mimeType, fileSize: bytes.length, sha256: checksum(bytes) }) });
  if (!reserve.ok) return reserve;
  const reserved = await reserve.json() as VoucherAttachment;
  try {
    // Resolve retries against server metadata before uploading or completing again.
    const current = await backend(`${path}/${reserved.id}`);
    if (!current.ok) return cookiesFrom(reserve, current);
    const metadata = await current.json() as VoucherAttachment;
    if (metadata.state === "READY") return cookiesFrom(reserve, NextResponse.json(metadata, { headers: { "Cache-Control": "no-store" } }));
    const asset = `${service.base}/assets/${encodeURIComponent(metadata.fileId)}`;
    if (!metadata.stored) {
      const data = new FormData();
      data.append("id", metadata.fileId);
      data.append("folder", attachmentFolder);
      data.append("file", new File([bytes], file.name, { type: mimeType }));
      const uploaded = await fetch(`${service.base}/files`, { method: "POST", headers: service.headers, body: data, cache: "no-store", signal: AbortSignal.timeout(60_000) });
      const storedFile = uploaded.ok ? (await uploaded.json())?.data : null;
      if (storedFile?.id !== metadata.fileId || storedFile.folder !== attachmentFolder) throw new Error("The supporting file could not be uploaded to private storage.");
    }
    const stored = await fetch(asset, { headers: service.headers, cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (!stored.ok) throw new Error("The supporting file could not be verified. Retry this file.");
    const actual = await storedBytes(stored);
    if (actual.length !== metadata.fileSize || signature(actual) !== metadata.mimeType || checksum(actual) !== metadata.sha256) throw new Error("Stored file validation failed. Remove this upload and attach the original file again.");
    const completed = await backend(`${path}/${metadata.id}/complete`, { method: "POST", body: JSON.stringify({ requestId: commandKey(requestId), version: metadata.voucherVersion }) });
    return cookiesFrom(reserve, completed);
  } catch {
    // Keep the reservation for an explicit retry; an uncertain completion must never delete a READY file.
    return cookiesFrom(reserve, fileError("The draft is saved, but this file has not finished uploading. Retry it or remove the pending upload after reopening the draft.", 503));
  }
}
export async function readPrivatePettyCashFile(file: Pick<VoucherAttachment, "fileId" | "mimeType" | "fileSize" | "sha256" | "filename">, preview: boolean) {
  try {
    const service = directus(); const response = await fetch(`${service.base}/assets/${encodeURIComponent(file.fileId)}`, { headers: service.headers, cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error("Unavailable");
    const bytes = await storedBytes(response);
    if (signature(bytes) !== file.mimeType || bytes.length !== file.fileSize || checksum(bytes) !== file.sha256) throw new Error("Invalid stored content");
    return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": file.mimeType, "Content-Disposition": `${preview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.filename)}`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" } });
  } catch { return fileError("The supporting file is unavailable or failed content validation. Retry the download.", 503); }
}
export async function removeVoucherFile(voucherId: string, fileId: string, body: object, owner: FileOwner, backend: FileBackend) {
  const result = await backend(`${owner}/${voucherId}/attachments/${fileId}/remove`, { method: "POST", body: JSON.stringify(body) });
  if (!result.ok) return result;
  const metadata = await result.clone().json() as VoucherAttachment;
  if (metadata.state === "REMOVED") try { const service = directus(); await fetch(`${service.base}/files/${encodeURIComponent(metadata.fileId)}`, { method: "DELETE", headers: service.headers, signal: AbortSignal.timeout(15_000) }); } catch { /* Ownership metadata remains removed; retryable cleanup never restores access. */ }
  return result;
}
