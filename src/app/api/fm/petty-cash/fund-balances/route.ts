import { NextRequest, NextResponse } from "next/server";
import { pettyCashFundBalances } from "@/modules/financial-management/petty-cash/server/fund-balances";
import { withDirectusPettyCashAccess } from "../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const workspace = request.nextUrl.searchParams.get("workspace");
  if (workspace === "cash-count" || workspace === "disbursement" || workspace === "disbursement-approval"
    || workspace === "replenishment" || workspace === "replenishment-approval" || workspace === "master-list" || workspace === "reports") {
    return withDirectusPettyCashAccess(request, workspace, ({ activePersonnel }) => activePersonnel ? pettyCashFundBalances(request.signal)
      : NextResponse.json({ code: "ACCESS_DENIED", message: "Active personnel status is required." }, { status: 403, headers: { "Cache-Control": "no-store" } }));
  }
  return NextResponse.json({ code: "INVALID_REQUEST", message: "Unknown balance workspace." }, { status: 400, headers: { "Cache-Control": "no-store" } });
}
