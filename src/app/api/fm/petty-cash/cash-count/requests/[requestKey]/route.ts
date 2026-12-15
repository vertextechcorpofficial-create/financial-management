import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { cashCountCommandResult, existingCountCommand } from "@/modules/financial-management/petty-cash/cash-count/server/cash-count-command";
import { readPettyCashRows } from "@/modules/financial-management/petty-cash/server/directus";
import { withDirectusPettyCashAccess } from "../../../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const SavedRequest = z.object({ operation: z.string(), workspace: z.string(), state: z.enum(["PENDING", "COMPLETED"]),
  result_json: z.record(z.string(), z.unknown()).nullable() });
export async function GET(request: NextRequest, { params }: { params: Promise<{ requestKey: string }> }) {
  const { requestKey } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestKey)) return NextResponse.json({ code: "INVALID_REQUEST", message: "A valid request UUID is required.", requestId: crypto.randomUUID() }, { status: 400, headers: { "Cache-Control": "no-store" } });
  return withDirectusPettyCashAccess(request, "cash-count", async ({ context }) => {
    const key = requestKey.toLowerCase();
    const [saved] = await readPettyCashRows("petty_cash_requests", SavedRequest, {
      fields: "operation,workspace,state,result_json", limit: "1",
      filter: JSON.stringify({ request_key: { _eq: key }, actor_user_id: { _eq: context.actorId } }),
    }, request.signal);
    if (!saved) return NextResponse.json({ code: "NOT_FOUND", message: "Request not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    const voucherDecision = saved.operation === "VOUCHER_APPROVED" || saved.operation === "VOUCHER_REJECTED";
    const workspace = voucherDecision ? "disbursement-approval" : saved.workspace;
    if (workspace !== "cash-count") {
      return NextResponse.json({ code: "ACCESS_DENIED", message: "You do not have access to this Petty Cash workspace." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (saved.operation === "COUNT_RECORDED") {
      const receipt = await existingCountCommand(requestKey.toLowerCase(), context.actorId, request.signal);
      if (receipt) return { requestKey: receipt.request_key, operation: "COUNT_RECORDED", state: "COMPLETED",
        result: { record: await cashCountCommandResult(receipt, request.signal) } };
    }
    const result = saved.result_json ?? {};
    return { requestKey: key, operation: saved.operation, state: saved.state, result };
  });
}
