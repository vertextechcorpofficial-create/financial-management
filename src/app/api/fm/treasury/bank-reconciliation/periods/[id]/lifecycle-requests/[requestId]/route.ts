import { NextResponse, type NextRequest } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { getLifecycleReceipt } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/server/lifecycle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; requestId: string }> };

export async function GET(request: NextRequest, context: Context) {
  const { id, requestId } = await context.params;
  if (!/^[1-9]\d{0,17}$/.test(id)) {
    return NextResponse.json({ message: "Unknown Bank Reconciliation operation." }, { status: 404 });
  }
  const closureParam = request.nextUrl.searchParams.get("closureId");
  if (closureParam !== null && (!/^\d+$/.test(closureParam) || Number(closureParam) <= 0)) {
    return NextResponse.json({ message: "Invalid closure ID." }, { status: 400 });
  }
  const directus = await referenceResponse(async (access) => {
    const receipt = await getLifecycleReceipt(Number(id), requestId, request.signal);
    requireWorkspace(access, receipt.action === "NEXT" ? "reconcile" : "posting");
    return receipt.response;
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
