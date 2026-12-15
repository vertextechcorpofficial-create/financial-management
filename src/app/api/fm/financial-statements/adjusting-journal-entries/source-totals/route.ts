import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { sourceTotals } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    await requireAjeAccess();
    const body = await request.json().catch(() => null);
    return NextResponse.json(await sourceTotals(body));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
