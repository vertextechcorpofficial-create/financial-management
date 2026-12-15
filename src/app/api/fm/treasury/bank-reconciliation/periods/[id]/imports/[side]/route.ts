import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { getImportReport, importRows as importTransactionRows } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/server/imports";
import { parseTransactionWorkbook, WorkbookError } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/services/transactionExcel";
import type { ImportRow } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/transaction-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; side: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { id, side } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id) || !/^[1-9]\d{0,17}$/.test(side)) {
    return NextResponse.json({ message: "Unknown import report." }, { status: 404 });
  }
  const directus = await referenceResponse(async (access) => {
    requireWorkspace(access, "reconcile");
    return getImportReport(Number(id), Number(side));
  });
  directus.headers.set("Cache-Control", "no-store");
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}

export async function POST(request: Request, { params }: Params) {
  const { id, side } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id) || (side !== "BANK" && side !== "LEDGER")) {
    return NextResponse.json({ message: "Unknown import side." }, { status: 404 });
  }

  let version: number;
  let requestId: string;
  let file: File;
  let rows: ImportRow[];
  let fileHash: string;
  try {
    const data = await request.formData();
    const fileValue = data.get("file");
    version = Number(data.get("version"));
    requestId = String(data.get("requestId") || "");
    if (!(fileValue instanceof File) || !data.has("version") || !Number.isSafeInteger(version) || version < 0 || !/^[a-f0-9-]{36}$/i.test(requestId)) {
      throw new WorkbookError("Choose an .xlsx template and retry the import.");
    }
    file = fileValue;
    const buffer = new Uint8Array(await file.arrayBuffer());
    rows = parseTransactionWorkbook(buffer, file.name, side);
    fileHash = createHash("sha256").update(buffer).digest("hex");
  } catch (error) {
    return NextResponse.json({
      message: error instanceof WorkbookError
        ? error.message
        : "Unable to read the upload. Nothing was imported; please retry."
    }, { status: 400 });
  }

  const directus = await referenceResponse(async (access) => {
    requireWorkspace(access, "reconcile");
    return importTransactionRows(Number(id), side, {
      version,
      requestId,
      fileName: file.name,
      fileHash,
      rows
    }, access.actor.id, request.signal);
  });
  directus.headers.set("Cache-Control", "no-store");
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
