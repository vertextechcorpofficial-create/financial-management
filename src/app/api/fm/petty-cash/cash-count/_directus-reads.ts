import { NextRequest, NextResponse } from "next/server";
import { cashCountDenominations, cashCountFunds, pendingCashCount } from "@/modules/financial-management/petty-cash/server/cash-count-reads";
import { withDirectusPettyCashAccess } from "../_directus-access";

export async function readCashCountFromDirectus(request: NextRequest, resource: "funds" | "denominations" | "pending") {
  const requestId = crypto.randomUUID();
  function reply(data: unknown, status = 200) {
    const response = NextResponse.json(data, {
      status,
      headers: { "Cache-Control": "no-store", "X-Request-Id": requestId },
    });
    return response;
  }
  async function read(activePersonnel: boolean) {
    if (!activePersonnel) {
      return reply({ code: "ACCESS_DENIED", message: "Active personnel status is required.", requestId }, 403);
    }
    if (resource === "denominations") return reply(await cashCountDenominations(request.signal));
    if (resource === "funds") return reply(await cashCountFunds(request.signal));

    const rawId = request.nextUrl.searchParams.get("fundId");
    const id = Number(rawId);
    if (!rawId || !/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(id)) {
      return reply({ code: "INVALID_REQUEST", message: "Select a fund.", requestId }, 400);
    }
    const data = await pendingCashCount(id, request.signal);
    return data ? reply(data) : reply({ code: "NOT_FOUND", message: "Petty Cash fund not found.", requestId }, 404);
  }
  return withDirectusPettyCashAccess(request, "cash-count", access => read(access.activePersonnel));
}
