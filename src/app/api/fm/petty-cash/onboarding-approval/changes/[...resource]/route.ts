import { NextRequest, NextResponse } from "next/server";
import { pettyCashFundChangeReview } from "../../../../../../../modules/financial-management/petty-cash/onboarding-approval/server/fund-change-review";
import { decidePettyCashFundChange, FundChangeDecisionValidation } from "../../../../../../../modules/financial-management/petty-cash/onboarding-approval/server/fund-change-decision";
import { FundCommandError } from "../../../../../../../modules/financial-management/petty-cash/onboarding-approval/server/fund-commands";
import { withApprovalRead } from "../../_directus-reads";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
export async function GET(request: NextRequest, context: Context) {
  const { resource } = await context.params;
  const id = Number(resource[0]), headers = { "Cache-Control": "no-store" };
  if (resource.length !== 1 || !/^[1-9]\d{0,17}$/.test(resource[0]))
    return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Petty Cash resource." }, { status: 404, headers });
  return withApprovalRead(request, async () => {
    const raw = request.nextUrl.searchParams.get("fundingAccountId") || null;
    const funding = raw === null ? null : Number(raw);
    if (funding !== null && (!/^[+-]?\d+$/.test(raw ?? "") || !Number.isInteger(funding) || funding < -2147483648 || funding > 2147483647))
      return NextResponse.json({ code: "INVALID_REQUEST", message: "Use valid request fields." }, { status: 400, headers });
    try {
      const result = Number.isSafeInteger(id) ? await pettyCashFundChangeReview(id, funding !== null && funding > 0 ? funding : null, request.signal) : null;
      return result ?? NextResponse.json({ code: "NOT_FOUND", message: "Fund change not found." }, { status: 404, headers });
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return NextResponse.json({ code: failure.code, message: failure.message }, { status: failure.status, headers });
    }
  });
}
export async function POST(request: NextRequest, context: Context) {
  const { resource } = await context.params;
  const id = Number(resource[0]), headers = { "Cache-Control": "no-store" };
  const action = resource[1];
  if (resource.length !== 2 || (action !== "approve" && action !== "reject") || !/^[1-9]\d{0,17}$/.test(resource[0]))
    return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Petty Cash resource." }, { status: 404, headers });
  return withApprovalRead(request, async (_journal, actor) => {
    if (!Number.isSafeInteger(id)) return NextResponse.json({ code: "NOT_FOUND", message: "Fund change not found." }, { status: 404, headers });
    let body: unknown;
    try { body = await request.json(); }
    catch { return NextResponse.json({ code: "INVALID_REQUEST", message: "Send a valid JSON document." }, { status: 400, headers }); }
    try {
      return await decidePettyCashFundChange(id, action, body, actor, request.signal);
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return NextResponse.json({ code: failure.code, message: failure.message,
        ...(failure instanceof FundChangeDecisionValidation ? { fieldErrors: failure.fieldErrors } : {}),
      }, { status: failure.status, headers });
    }
  });
}
