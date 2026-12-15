import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { parseIdParam } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { voidEntry } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAjeAccess();
    const { id } = await params;
    await voidEntry(actor, parseIdParam(id));
  } catch (error) {
    return ajeErrorResponse(error);
  }
  return NextResponse.json({ message: "Posted adjusting entries cannot be voided" }, { status: 409 });
}
