"use server";

import { z } from "zod";
import { ledgerAccess } from "./access";
import { allows, workspaceRole } from "./permissions";
import { ledgerConnectionBase } from "./connection-url.mjs";
import { MAX_PROOF_BYTES, validateProofUpload, validateStoredProof } from "./proof-validator.mjs";
import { readDonationDocuments } from "./donation-documents";
import { readDirectusLedger } from "./read-directus-ledger";
import { readReconciliations } from "./reconciliation-access";
import type { Entry } from "../ledger";

const uploaded = z.object({ data: z.object({ id: z.string().uuid(), filename_download: z.string().min(1),
  type: z.string(), filesize: z.coerce.number().int().positive().max(MAX_PROOF_BYTES), uploaded_by: z.string().uuid(),
  title: z.string(), description: z.string(), storage: z.string().min(1), filename_disk: z.string().min(1) }) });

export async function verifyPaymentEvidence(fileId: string, actor: number, purpose: "payment" | "filing" | "reconciliation" = "payment") {
  z.string().uuid().parse(fileId);
  const access = await ledgerAccess();
  const workspace = purpose === "reconciliation" ? "monthly-reconciliation-reconciliator" : "tax-compliance";
  const role = purpose === "payment" || purpose === "reconciliation" ? "prepare" : "approve";
  if (!access || access.id !== actor || !allows(workspaceRole(access, workspace), role)) throw new Error("Evidence requires the current authorized workspace user.");
  const base = ledgerConnectionBase(process.env.NEXT_PUBLIC_API_BASE_URL);
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  if (!token) throw new Error("File service is not configured.");
  const options = { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" as const, redirect: "error" as const, signal: AbortSignal.timeout(30000) };
  const identity = await fetch(`${base}/users/me?fields=id`, options);
  if (!identity.ok) throw new Error("File service identity could not be verified.");
  const service = z.object({ data: z.object({ id: z.string().uuid() }) }).parse(await identity.json()).data.id;
  const response = await fetch(`${base}/files/${fileId}`, options);
  if (!response.ok) throw new Error("Uploaded payment evidence could not be verified.");
  return validateStoredProof(uploaded.parse(await response.json()).data, actor, service, purpose);
}

export async function uploadFilingEvidence(form: FormData) {
  try {
    const access = await ledgerAccess();
    // In no-extension Directus mode, use the same local membership/admin role
    // fallback as the rest of the module. Do not let an unavailable remote role
    // endpoint turn an authorized workspace user into a false view-only user.
    const permission = access;
     const purpose = form.get("purpose") ?? "filing";
     if (purpose !== "filing" && purpose !== "payment" && purpose !== "reconciliation") return { ok: false as const, message: "Invalid evidence purpose." };
     const workspace = purpose === "reconciliation" ? "monthly-reconciliation-reconciliator" : "tax-compliance";
     const role = purpose === "payment" || purpose === "reconciliation" ? "prepare" : "approve";
     if (!permission || !allows(workspaceRole(permission, workspace), role)) return { ok: false as const, message: `${purpose === "reconciliation" ? "Monthly reconciliation" : "Tax-compliance"} permission is required to upload this evidence.` };
    const file = form.get("file");
     if (!(file instanceof File) || file.size <= 0 || file.size > MAX_PROOF_BYTES) return { ok: false as const, message: "Select a PDF, JPEG or PNG supporting file, no larger than 1 MB." };
    validateProofUpload(file.name, file.type, new Uint8Array(await file.arrayBuffer()));
    const base = ledgerConnectionBase(process.env.NEXT_PUBLIC_API_BASE_URL);
    const token = process.env.DIRECTUS_STATIC_TOKEN;
    if (!token) throw new Error("File upload service is not configured.");
    const options = { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" as const, redirect: "error" as const, signal: AbortSignal.timeout(30000) };
    const identity = await fetch(`${base}/users/me?fields=id`, options);
    if (!identity.ok) throw new Error("The Directus file-upload identity could not be verified.");
    const service = z.object({ data: z.object({ id: z.string().uuid() }) }).parse(await identity.json()).data.id;
    const body = new FormData();
    body.set("title", `CGL ${purpose} evidence`);
    body.set("description", JSON.stringify({ scope: `cgl-${purpose}-evidence`, actor: permission.id }));
    body.set("file", file, file.name);
    const response = await fetch(`${base}/files`, { ...options, method: "POST", body });
    if (!response.ok) return { ok: false as const, message: "Supporting file upload failed. The Directus service user needs file-upload permission; no filing was recorded." };
    const result = uploaded.parse(await response.json()).data;
    return { ok: true as const, file: validateStoredProof(result, permission.id, service, purpose) };
  } catch (error) {
     return { ok: false as const, message: error instanceof Error && /^(Upload|The file contents|The configured)/.test(error.message) ? error.message : "Supporting file upload could not be confirmed. No record was saved; retry after checking the file-upload service." };
  }
}

export async function downloadTaxEvidence(fileId: string) {
  try {
    z.string().uuid().parse(fileId);
    const access = await ledgerAccess();
    if (!access || !allows(workspaceRole(access, "tax-compliance"), "view")) return { ok: false as const, message: "Tax-compliance view permission is required." };
    const [documents, ledger] = await Promise.all([readDonationDocuments("all"), readDirectusLedger()]);
    const document = Object.values(documents ?? {}).find(row => row.evidenceFileId === fileId || row.evidenceFile?.id === fileId);
    const payment = (ledger?.journal as Entry[] | undefined)?.map(row => row.data.paymentEvidence as { id?: string; filename?: string; type?: string } | undefined).find(row => row?.id === fileId);
    if (!document && !payment) return { ok: false as const, message: "This evidence is not linked to a recorded tax payment or filing." };
    const base = ledgerConnectionBase(process.env.NEXT_PUBLIC_API_BASE_URL);
    const token = process.env.DIRECTUS_STATIC_TOKEN;
    if (!token) throw new Error("File service is not configured.");
    const response = await fetch(`${base}/assets/${fileId}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000) });
    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_PROOF_BYTES) throw new Error("Evidence unavailable.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_PROOF_BYTES) throw new Error("Evidence unavailable.");
    const filename = (document?.evidenceFile?.filename ?? payment?.filename ?? "tax-evidence.pdf").replace(/[\\/\r\n]/g, "_");
    const type = response.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream";
    validateProofUpload(filename, type, bytes);
    return { ok: true as const, filename, type, content: Buffer.from(bytes).toString("base64") };
  } catch { return { ok: false as const, message: "Evidence could not be downloaded. Check file-service access and retry." }; }
}

export async function downloadReconciliationEvidence(fileId: string) {
  try {
    z.string().uuid().parse(fileId);
    const access = await ledgerAccess();
    const canView = access && (allows(workspaceRole(access, "monthly-reconciliation-reconciliator"), "view") ||
      allows(workspaceRole(access, "monthly-reconciliation-approver"), "view"));
    if (!canView) return { ok: false as const, message: "Monthly reconciliation view permission is required." };
    const records = await readReconciliations();
    const record = records?.find(row => row.payload.evidenceFileId === fileId || row.payload.evidenceFile?.id === fileId);
    if (!record) return { ok: false as const, message: "This evidence is not linked to a recorded reconciliation." };
    const base = ledgerConnectionBase(process.env.NEXT_PUBLIC_API_BASE_URL);
    const token = process.env.DIRECTUS_STATIC_TOKEN;
    if (!token) throw new Error("File service is not configured.");
    const response = await fetch(`${base}/assets/${fileId}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000) });
    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_PROOF_BYTES) throw new Error("Evidence unavailable.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_PROOF_BYTES) throw new Error("Evidence unavailable.");
    const filename = (record.payload.evidenceFile?.filename ?? "reconciliation-statement.pdf").replace(/[\\/\r\n]/g, "_");
    const type = response.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream";
    validateProofUpload(filename, type, bytes);
    return { ok: true as const, filename, type, content: Buffer.from(bytes).toString("base64") };
  } catch { return { ok: false as const, message: "Reconciliation evidence could not be downloaded. Check file-service access and retry." }; }
}
