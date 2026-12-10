import { NextRequest, NextResponse } from "next/server";
import { pettyCashFundBalances } from "@/modules/financial-management/petty-cash/master-list/server/fund-balances";
import { withDirectusPettyCashAccess } from "../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const workspace = request.nextUrl.searchParams.get("workspace");
  if (workspace === "cash-count" || workspace === "disbursement" || workspace === "disbursement-approval"
    || workspace === "replenishment" || workspace === "replenishment-approval" || workspace === "master-list" || workspace === "reports") {
    return withDirectusPettyCashAccess(request, workspace, () => pettyCashFundBalances(request.signal));
  }
  return NextResponse.json({ code: "INVALID_REQUEST", message: "Unknown balance workspace." }, { status: 400, headers: { "Cache-Control": "no-store" } });
}
