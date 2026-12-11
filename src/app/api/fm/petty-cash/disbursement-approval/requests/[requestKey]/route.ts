import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readPettyCashRows } from "@/modules/financial-management/petty-cash/server/directus";
import { withDirectusPettyCashAccess } from "../../../_directus-access";
import { GET as catchAllGET } from "../../[...resource]/route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const SavedRequest = z.object({ operation: z.string(), workspace: z.string(), state: z.enum(["PENDING", "COMPLETED"]),
  result_json: z.record(z.string(), z.unknown()).nullable() });
const VoucherDecisionRecord = z.looseObject({ actions: z.record(z.string(), z.boolean()) });
export async function GET(request: NextRequest, { params }: { params: Promise<{ requestKey: string }> }) {
  const { requestKey } = await params;
  // Non-UUID keys address voucher records on the catch-all route (requests/{id}).
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestKey)) return catchAllGET(request, { params: Promise.resolve({ resource: ["requests", requestKey] }) });
  return withDirectusPettyCashAccess(request, "disbursement-approval", async ({ context }) => {
    const key = requestKey.toLowerCase();
    const [saved] = await readPettyCashRows("petty_cash_requests", SavedRequest, {
      fields: "operation,workspace,state,result_json", limit: "1",
      filter: JSON.stringify({ request_key: { _eq: key }, actor_user_id: { _eq: context.actorId } }),
    }, request.signal);
    if (!saved) return NextResponse.json({ code: "NOT_FOUND", message: "Request not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    const voucherDecision = saved.operation === "VOUCHER_APPROVED" || saved.operation === "VOUCHER_REJECTED";
    const workspace = voucherDecision ? "disbursement-approval" : saved.workspace;
    if (workspace !== "disbursement-approval") {
      return NextResponse.json({ code: "ACCESS_DENIED", message: "You do not have access to this Petty Cash workspace." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }
    const result = saved.result_json ?? {};
    if (voucherDecision && result.record != null) {
      const record = VoucherDecisionRecord.parse(result.record);
      result.record = { ...record, actions: Object.fromEntries(Object.entries(record.actions).map(([name, allowed]) =>
        [name, (name === "approve" || name === "reject") && allowed])) };
    }
    return { requestKey: key, operation: saved.operation, state: saved.state, result };
  });
}
