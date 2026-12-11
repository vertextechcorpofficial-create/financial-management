import { NextRequest } from "next/server";
import { pettyCashFundBalances } from "@/modules/financial-management/petty-cash/master-list/server/fund-balances";
import { withDirectusPettyCashAccess } from "../../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  return withDirectusPettyCashAccess(request, "master-list", () => pettyCashFundBalances(request.signal));
}
