import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { searchSourceJournals } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireAjeAccess();
    const searchParams = request.nextUrl.searchParams;
    const query = searchParams.get("q")?.trim() || "";
    if (query.length < 2) {
      return NextResponse.json([]);
    }
    return NextResponse.json(await searchSourceJournals(query, searchParams.get("limit")));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
