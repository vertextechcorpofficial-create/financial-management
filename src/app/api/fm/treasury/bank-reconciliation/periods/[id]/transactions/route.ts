import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { getTransactions } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/server/transactions";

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
    requireWorkspace(access, "reconcile");
    const searchParams = request.nextUrl.searchParams;
    return getTransactions(Number(id), {
      filter: searchParams.get("filter"),
      search: searchParams.get("search"),
      bankPage: searchParams.get("bankPage"),
      ledgerPage: searchParams.get("ledgerPage"),
      pageSize: searchParams.get("pageSize"),
      closureId: closureParam === null ? null : Number(closureParam)
    }, request.signal);
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
