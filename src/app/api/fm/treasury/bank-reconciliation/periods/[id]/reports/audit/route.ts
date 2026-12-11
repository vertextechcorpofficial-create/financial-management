import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { getAuditHistory } from "@/modules/financial-management/treasury/bank-reconciliation/reports/server/history-reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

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
    const page = params.get("page");
    const pageSize = params.get("pageSize");
    const through = params.get("throughEventId");
    return getAuditHistory(
      Number(id),
      page === null ? 1 : Number(page),
      pageSize === null ? 25 : Number(pageSize),
      through === null ? null : Number(through),
      {
        search: params.get("search"),
        action: params.get("action"),
        actorId: params.get("actorId"),
        fromDate: params.get("fromDate"),
        toDate: params.get("toDate")
      },
      request.signal
    );
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
