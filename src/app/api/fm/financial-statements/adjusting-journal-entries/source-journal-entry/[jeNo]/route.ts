import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { getSourceJournal } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jeNo: string }> },
) {
  try {
    await requireAjeAccess();
    const { jeNo } = await params;
    return NextResponse.json(await getSourceJournal(jeNo));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
