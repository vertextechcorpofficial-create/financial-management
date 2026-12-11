import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { countDecisionResult, existingCountDecision } from "@/modules/financial-management/petty-cash/replenishment-approval/server/cash-count-approval";
import { approvedReplenishmentResult } from "@/modules/financial-management/petty-cash/replenishment-approval/server/replenishment-approval-command";
import { rejectedReplenishmentResult } from "@/modules/financial-management/petty-cash/replenishment-approval/server/replenishment-rejection";
import { readPettyCashRows } from "@/modules/financial-management/petty-cash/server/directus";
import { withDirectusPettyCashAccess } from "../../../_directus-access";
import { GET as catchAllGET } from "../../[...resource]/route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const SavedRequest = z.object({ operation: z.string(), workspace: z.string(), state: z.enum(["PENDING", "COMPLETED"]),
  result_json: z.record(z.string(), z.unknown()).nullable() });
export async function GET(request: NextRequest, { params }: { params: Promise<{ requestKey: string }> }) {
  const { requestKey } = await params;
  // Non-UUID keys address replenishment records on the catch-all route (requests/{id}).
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestKey)) return catchAllGET(request, { params: Promise.resolve({ resource: ["requests", requestKey] }) });
  return withDirectusPettyCashAccess(request, "replenishment-approval", async ({ context, canViewJournal }) => {
    const key = requestKey.toLowerCase();
    const [saved] = await readPettyCashRows("petty_cash_requests", SavedRequest, {
      fields: "operation,workspace,state,result_json", limit: "1",
      filter: JSON.stringify({ request_key: { _eq: key }, actor_user_id: { _eq: context.actorId } }),
    }, request.signal);
    if (!saved) return NextResponse.json({ code: "NOT_FOUND", message: "Request not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    const voucherDecision = saved.operation === "VOUCHER_APPROVED" || saved.operation === "VOUCHER_REJECTED";
    const workspace = voucherDecision ? "disbursement-approval" : saved.workspace;
    if (workspace !== "replenishment-approval") {
      return NextResponse.json({ code: "ACCESS_DENIED", message: "You do not have access to this Petty Cash workspace." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    if (["COUNT_APPROVED", "COUNT_REJECTED"].includes(saved.operation)) {
      const receipt = await existingCountDecision(requestKey.toLowerCase(), context.actorId, request.signal);
      if (receipt) return { requestKey: receipt.request_key, operation: receipt.operation, state: "COMPLETED",
        result: { record: await countDecisionResult(receipt, request.signal) } };
    }
    const result = saved.result_json ?? {};
    if (saved.operation === "REPLENISHMENT_APPROVED" && saved.state === "COMPLETED" && "approvedId" in result) {
      const receipt = z.object({ approvedId: z.number().int().positive(), version: z.number().int().nonnegative() }).parse(result);
      return { requestKey: key, operation: saved.operation, state: saved.state,
        result: { record: await approvedReplenishmentResult(receipt, canViewJournal, request.signal) } };
    }
    if (saved.operation === "REPLENISHMENT_REJECTED" && saved.state === "COMPLETED" && "rejectedId" in result) {
      const receipt = z.object({ rejectedId: z.number().int().positive(), version: z.number().int().nonnegative() }).parse(result);
      return { requestKey: key, operation: saved.operation, state: saved.state,
        result: { record: await rejectedReplenishmentResult(receipt, canViewJournal, request.signal) } };
    }
    return { requestKey: key, operation: saved.operation, state: saved.state, result };
  });
}
