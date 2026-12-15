import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { listEntries } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { createEntry } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requireAjeAccess();
    return NextResponse.json(await listEntries(request.nextUrl.searchParams, actor));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireAjeAccess();
    const body = await request.json().catch(() => null);
    return NextResponse.json(await createEntry(actor, body), { status: 201 });
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
