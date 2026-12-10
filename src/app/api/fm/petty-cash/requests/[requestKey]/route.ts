import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { existingFundCommand, fundCommandResult } from "@/modules/financial-management/petty-cash/master-list/server/fund-commands";
import { cashCountCommandResult, existingCountCommand } from "@/modules/financial-management/petty-cash/cash-count/server/cash-count-command";
import { countDecisionResult, existingCountDecision } from "@/modules/financial-management/petty-cash/cash-count/server/cash-count-approval";
import { readPettyCashRows } from "@/modules/financial-management/petty-cash/server/directus";
import { rejectedReplenishmentResult } from "@/modules/financial-management/petty-cash/replenishment-approval/server/replenishment-rejection";
import { approvedReplenishmentResult } from "@/modules/financial-management/petty-cash/replenishment-approval/server/replenishment-approval-command";
import { withDirectusPettyCashAccess } from "../../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const SavedRequest = z.object({ operation: z.string(), workspace: z.string(), state: z.enum(["PENDING", "COMPLETED"]),
  result_json: z.record(z.string(), z.unknown()).nullable() });
const VoucherDecisionRecord = z.looseObject({ actions: z.record(z.string(), z.boolean()) });
export async function GET(request: NextRequest, { params }: { params: Promise<{ requestKey: string }> }) {
  const { requestKey } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestKey)) return NextResponse.json({ code: "INVALID_REQUEST", message: "A valid request UUID is required.", requestId: crypto.randomUUID() }, { status: 400, headers: { "Cache-Control": "no-store" } });
  return withDirectusPettyCashAccess(request, null, async ({ context, canViewJournal }) => {
    const key = requestKey.toLowerCase();
    const [saved] = await readPettyCashRows("petty_cash_requests", SavedRequest, {
      fields: "operation,workspace,state,result_json", limit: "1",
      filter: JSON.stringify({ request_key: { _eq: key }, actor_user_id: { _eq: context.actorId } }),
    }, request.signal);
    if (!saved) return NextResponse.json({ code: "NOT_FOUND", message: "Request not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    const voucherDecision = saved.operation === "VOUCHER_APPROVED" || saved.operation === "VOUCHER_REJECTED";
    const workspace = voucherDecision ? "disbursement-approval" : saved.workspace;
    if (!context.workspaces.some(item => item.key === workspace)) {
      return NextResponse.json({ code: "ACCESS_DENIED", message: "You do not have access to this Petty Cash workspace." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (workspace === "onboarding-approval" && ["FUND_APPROVED", "FUND_REJECTED"].includes(saved.operation)) {
      const receipt = await existingFundCommand(requestKey.toLowerCase(), context.actorId, request.signal);
      if (receipt) return { requestKey: receipt.request_key, operation: receipt.operation, state: "COMPLETED",
        result: { record: await fundCommandResult(receipt, canViewJournal, request.signal) } };
    }
    if (workspace === "cash-count" && saved.operation === "COUNT_RECORDED") {
      const receipt = await existingCountCommand(requestKey.toLowerCase(), context.actorId, request.signal);
      if (receipt) return { requestKey: receipt.request_key, operation: "COUNT_RECORDED", state: "COMPLETED",
        result: { record: await cashCountCommandResult(receipt, request.signal) } };
    }
    if (workspace === "replenishment-approval" && ["COUNT_APPROVED", "COUNT_REJECTED"].includes(saved.operation)) {
      const receipt = await existingCountDecision(requestKey.toLowerCase(), context.actorId, request.signal);
      if (receipt) return { requestKey: receipt.request_key, operation: receipt.operation, state: "COMPLETED",
        result: { record: await countDecisionResult(receipt, request.signal) } };
    }
    const result = saved.result_json ?? {};
    if (saved.operation === "REPLENISHMENT_APPROVED" && workspace === "replenishment-approval" && saved.state === "COMPLETED" && "approvedId" in result) {
      const receipt = z.object({ approvedId: z.number().int().positive(), version: z.number().int().nonnegative() }).parse(result);
      return { requestKey: key, operation: saved.operation, state: saved.state,
        result: { record: await approvedReplenishmentResult(receipt, canViewJournal, request.signal) } };
    }
    if (saved.operation === "REPLENISHMENT_REJECTED" && workspace === "replenishment-approval" && saved.state === "COMPLETED" && "rejectedId" in result) {
      const receipt = z.object({ rejectedId: z.number().int().positive(), version: z.number().int().nonnegative() }).parse(result);
      return { requestKey: key, operation: saved.operation, state: saved.state,
        result: { record: await rejectedReplenishmentResult(receipt, canViewJournal, request.signal) } };
    }
    if (voucherDecision && result.record != null) {
      const record = VoucherDecisionRecord.parse(result.record);
      result.record = { ...record, actions: Object.fromEntries(Object.entries(record.actions).map(([name, allowed]) =>
        [name, (name === "approve" || name === "reject") && allowed])) };
    }
    return { requestKey: key, operation: saved.operation, state: saved.state, result };
  });
}
