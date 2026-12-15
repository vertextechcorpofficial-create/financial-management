import { NextRequest, NextResponse } from "next/server";
import { decideCashCount, prepareCountDecision } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/server/cash-count-approval";
import { FundCommandError } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/server/fund-commands";
import { withDirectusPettyCashAccess } from "../_directus-access";

function error(status: number, code: string, message: string) {
  return NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export function handleCountDecision(request: NextRequest, rawId: string, action?: "approve" | "reject") {
  return withDirectusPettyCashAccess(request, "replenishment-approval", async ({ context }) => {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id)) return error(404, "NOT_FOUND", "Cash count not found.");
    try {
      if (!action) return (await prepareCountDecision(id, request.nextUrl.searchParams.get("classification"), request.signal)).review;
      let body: unknown;
      try { body = await request.json(); } catch { return error(400, "INVALID_REQUEST", "Send a valid count decision."); }
      return await decideCashCount(id, action, body, context.actorId, request.signal);
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return error(failure.status, failure.code, failure.message);
    }
  });
}
