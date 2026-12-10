import { NextRequest, NextResponse } from "next/server";
import { masterFundDetails, masterFundList } from "../../../../../modules/financial-management/petty-cash/master-list/server/fund-approval-reads";
import { readSavedCashCount } from "./_history";
import { withDirectusPettyCashAccess } from "../_directus-access";
function approvalPage(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const page = Number(query.get("page") ?? "1");
  const pageSize = Number(query.get("pageSize") ?? "25");
  if (!Number.isSafeInteger(page) || page < 1 || page > 42_949_672 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) return null;
  return { page, pageSize };
}

const headers = { "Cache-Control": "no-store" };
const id = "[1-9]\\d{0,17}";

export function readMasterFunds(request: NextRequest, fundId?: string) {
  return withDirectusPettyCashAccess(request, "master-list", async ({ canViewJournal }) => {
    if (fundId) {
      const fund = Number.isSafeInteger(Number(fundId)) ? await masterFundDetails(fundId, request.signal, canViewJournal) : null;
      return fund ?? NextResponse.json({ code: "NOT_FOUND", message: "Petty Cash fund not found." }, { status: 404, headers });
    }
    const params = request.nextUrl.searchParams;
    const status = params.get("status") || "ALL";
    const search = params.get("search") ?? "";
    const pagination = approvalPage(request);
    const message = !pagination || search.length > 200 ? "Invalid fund search or page."
      : !["ALL", "PENDING", "ACTIVE", "REJECTED", "CLOSED"].includes(status) ? "Invalid fund status." : null;
    if (!pagination || message) return NextResponse.json({ code: "INVALID_REQUEST", message }, { status: 400, headers });
    return masterFundList(status, search.trim(), pagination.page, pagination.pageSize, request.signal);
  });
}

export async function forwardMaster(request: NextRequest, workspace: "master-list" | "onboarding-approval", parts: string[]) {
  const path = parts.join("/");
  if (workspace === "master-list" && request.method === "GET") {
    if (new RegExp(`^funds(?:/${id})?$`).test(path)) return readMasterFunds(request, parts[1]);
    if (new RegExp(`^counts/${id}/print$`).test(path))
      return readSavedCashCount(request, parts[1], true, workspace);
  }
  return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Petty Cash resource." }, { status: 404, headers });
}
