import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { getReportsExportData } from "@/modules/financial-management/treasury/bank-reconciliation/reports/server/exports";
import { BankReconciliationRequestError } from "@/modules/financial-management/treasury/bank-reconciliation/server/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

function optionalId(value: string | null): number | null {
  if (value === null || value === "") return null;
  if (!/^\d+$/.test(value)) throw new BankReconciliationRequestError(400, "Invalid history boundary.");
  return Number(value);
}

export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) {
    return NextResponse.json({ message: "Unknown Bank Reconciliation operation." }, { status: 404 });
  }
  const closureParam = request.nextUrl.searchParams.get("closureId");
  if (closureParam !== null && (!/^\d+$/.test(closureParam) || Number(closureParam) <= 0)) {
    return NextResponse.json({ message: "Invalid closure ID." }, { status: 400 });
  }
  const directus = await referenceResponse(async (access) => {
    requireWorkspace(access, "reports");
    const params = request.nextUrl.searchParams;
    const filters: Record<string, string> = {};
    for (const key of ["itemType", "bucket", "search", "status", "action", "actorId", "fromDate", "toDate", "periodMonth"]) {
      const value = params.get(key);
      if (value !== null) filters[key] = value;
    }
    return getReportsExportData(
      Number(id),
      params.get("version"),
      params.get("bankVersion"),
      params.get("format") ?? "",
      closureParam === null ? null : Number(closureParam),
      params.get("report") || null,
      filters,
      optionalId(params.get("throughEventId")),
      optionalId(params.get("throughClosureId")),
      access.actor.id,
      access.actor.name,
      request.signal
    );
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
