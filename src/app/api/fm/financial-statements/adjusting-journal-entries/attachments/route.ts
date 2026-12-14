import { NextRequest, NextResponse } from "next/server";
import {
  AjeAccessError,
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { attachmentsList } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireAjeAccess();
    const params = request.nextUrl.searchParams;
    if (!params.has("entryIds")) {
      throw new AjeAccessError(400, "Entry IDs must be positive integers.");
    }
    const entryIds = params.getAll("entryIds").map((value) => Number(value));
    return NextResponse.json(await attachmentsList(entryIds));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
