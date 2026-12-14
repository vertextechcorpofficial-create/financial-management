import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { parseIdParam } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { act } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAjeAccess();
    const { id } = await params;
    const body = await request.json().catch(() => null);
    return NextResponse.json(await act(actor, parseIdParam(id), "post", body ?? {}));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
