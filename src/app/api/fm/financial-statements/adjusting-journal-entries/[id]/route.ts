import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { getEntry, parseIdParam } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { act, updateEntry } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAjeAccess();
    const { id } = await params;
    return NextResponse.json(await getEntry(parseIdParam(id)));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAjeAccess();
    const { id } = await params;
    const body = await request.json().catch(() => null);
    return NextResponse.json(await updateEntry(actor, parseIdParam(id), body));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAjeAccess();
    const { id } = await params;
    const body = await request.json().catch(() => null);
    await act(actor, parseIdParam(id), "cancel", body ?? {});
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
