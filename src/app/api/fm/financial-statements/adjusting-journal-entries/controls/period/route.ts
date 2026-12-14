import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { getPeriod } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { setPeriodControls } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAjeAccess();
    return NextResponse.json(await getPeriod());
  } catch (error) {
    return ajeErrorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const actor = await requireAjeAccess();
    const body = await request.json().catch(() => null);
    return NextResponse.json(await setPeriodControls(actor, body ?? {}));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
