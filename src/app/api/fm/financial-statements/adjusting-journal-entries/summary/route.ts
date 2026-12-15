import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { getSummary } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requireAjeAccess();
    return NextResponse.json(await getSummary(request.nextUrl.searchParams, actor));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
