import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { postedAdjustmentHistory } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jeNo: string }> },
) {
  try {
    await requireAjeAccess();
    const { jeNo } = await params;
    const excludeRaw = request.nextUrl.searchParams.get("excludeId");
    const excludeId =
      excludeRaw !== null && /^\d+$/.test(excludeRaw) && Number.isSafeInteger(Number(excludeRaw))
        ? Number(excludeRaw)
        : null;
    return NextResponse.json(await postedAdjustmentHistory(jeNo, excludeId));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
