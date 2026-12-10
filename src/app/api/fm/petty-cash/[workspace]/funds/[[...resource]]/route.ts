import { NextRequest, NextResponse } from "next/server";
import { decidedFundQueue, fundReview, pendingFundQueue } from "@/modules/financial-management/petty-cash/onboarding-approval/server/fund-approval-reads";
import { decideFund, FundCommandError, fundingReview } from "@/modules/financial-management/petty-cash/master-list/server/fund-commands";
import { readMasterFunds } from "../../../master-list/_routes";
import { approvalPage, invalidApprovalRead, missingApprovalFund, withApprovalRead } from "../../../onboarding-approval/_directus-reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ workspace: string; resource?: string[] }> };
async function forward(request: NextRequest, context: Context) {
  const { workspace, resource = [] } = await context.params;
  const id = resource.length > 0 && /^[1-9]\d{0,17}$/.test(resource[0]);
  const valid = ["onboarding-approval", "master-list"].includes(workspace) && (resource.length === 0 || id && (resource.length === 1 || workspace === "onboarding-approval" && resource.length === 2 && ["approve", "reject"].includes(resource[1])));
  if (!valid) return NextResponse.json({ code: "NOT_FOUND", message: "Unknown fund resource." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const action = resource.length === 2;
  if (request.method === "GET" ? action : request.method !== "POST" || !action) return NextResponse.json({ message: "This action is unavailable." }, { status: 405, headers: { "Cache-Control": "no-store" } });
  if (workspace === "master-list") return readMasterFunds(request, resource[0]);
  let body: unknown;
  if (request.method === "POST") {
    try { body = await request.json(); }
    catch { return NextResponse.json({ code: "INVALID_REQUEST", message: "Send a valid JSON document." }, { status: 400, headers: { "Cache-Control": "no-store" } }); }
  }
  const params = request.nextUrl.searchParams;
  if (workspace === "onboarding-approval" && action) {
    return withApprovalRead(request, async (canViewJournal, actor) => {
      try {
        return await decideFund(resource[0], resource[1] === "approve" ? "approve" : "reject", body, actor, canViewJournal, request.signal);
      } catch (error) {
        if (!(error instanceof FundCommandError)) throw error;
        return NextResponse.json({ code: error.code, message: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
      }
    });
  }
  if (workspace === "onboarding-approval" && request.method === "GET") {
    if (resource.length === 1) {
      return withApprovalRead(request, async (canViewJournal, actor) => {
        if (!params.has("fundingAccountId")) return await fundReview(resource[0], request.signal, canViewJournal) ?? missingApprovalFund();
        const fundingId = Number(params.get("fundingAccountId"));
        if (!Number.isSafeInteger(fundingId) || fundingId < 1) return invalidApprovalRead("Choose a valid funding account.");
        const review = await fundingReview(resource[0], fundingId, actor, canViewJournal, request.signal);
        return review.result ?? missingApprovalFund();
      });
    }
    if (resource.length === 0) {
      return withApprovalRead(request, canViewJournal => {
        const pagination = approvalPage(request);
        const search = params.get("search") ?? "";
        const queue = params.get("queue") ?? "pending";
        if (!pagination || search.length > 200) return invalidApprovalRead("Invalid fund search or page.");
        if (queue === "pending") return pendingFundQueue(search.trim(), pagination.page, pagination.pageSize, request.signal);
        if (queue === "decided") return decidedFundQueue(search.trim(), pagination.page, pagination.pageSize, request.signal, canViewJournal);
        return invalidApprovalRead("Choose Pending or Decided.");
      });
    }
  }
  return NextResponse.json({ code: "NOT_FOUND", message: "Unknown fund resource." }, { status: 404, headers: { "Cache-Control": "no-store" } });
}
export const GET = forward;
export const POST = forward;
