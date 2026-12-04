import { NextRequest, NextResponse } from "next/server";
import { existingFundCommand, fundCommandResult } from "@/modules/financial-management/petty-cash/server/fund-commands";
import { cashCountCommandResult, existingCountCommand } from "@/modules/financial-management/petty-cash/server/cash-count-command";
import { countDecisionResult, existingCountDecision } from "@/modules/financial-management/petty-cash/server/cash-count-approval";
import { readPettyCash } from "../../_spring";
import { withDirectusPettyCashAccess } from "../../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, { params }: { params: Promise<{ requestKey: string }> }) {
  const { requestKey } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestKey)) return NextResponse.json({ code: "INVALID_REQUEST", message: "A valid request UUID is required.", requestId: crypto.randomUUID() }, { status: 400, headers: { "Cache-Control": "no-store" } });
  return withDirectusPettyCashAccess(request, null, async ({ context, canViewJournal }) => {
    if (context.workspaces.some(workspace => workspace.key === "onboarding-approval")) {
      const receipt = await existingFundCommand(requestKey.toLowerCase(), context.actorId, request.signal);
      if (receipt) return { requestKey: receipt.request_key, operation: receipt.operation, state: "COMPLETED",
        result: { record: await fundCommandResult(receipt, canViewJournal, request.signal) } };
    }
    if (context.workspaces.some(workspace => workspace.key === "cash-count")) {
      const receipt = await existingCountCommand(requestKey.toLowerCase(), context.actorId, request.signal);
      if (receipt) return { requestKey: receipt.request_key, operation: "COUNT_RECORDED", state: "COMPLETED",
        result: { record: await cashCountCommandResult(receipt, request.signal) } };
    }
    if (context.workspaces.some(workspace => workspace.key === "replenishment-approval")) {
      const receipt = await existingCountDecision(requestKey.toLowerCase(), context.actorId, request.signal);
      if (receipt) return { requestKey: receipt.request_key, operation: receipt.operation, state: "COMPLETED",
        result: { record: await countDecisionResult(receipt, request.signal) } };
    }
    return readPettyCash(`requests/${requestKey}`);
  });
}
