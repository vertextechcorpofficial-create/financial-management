import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { unmatchPeriod } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/server/matching-writes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; matchId: string }> };

export async function DELETE(request: NextRequest, { params }: Params) {
  const { id, matchId } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id) || !/^[1-9]\d{0,17}$/.test(matchId)) {
    return NextResponse.json({ message: "Unknown Bank Reconciliation operation." }, { status: 404 });
  }
  const rawBody = await request.text();
  let body: unknown;
  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    return NextResponse.json({ message: "Invalid Bank Reconciliation request." }, { status: 400 });
  }
  const directus = await referenceResponse(async (access) => {
    requireWorkspace(access, "reconcile");
    const version = body && typeof body === "object" ? (body as { version?: unknown }).version : null;
    return unmatchPeriod(Number(id), Number(matchId), { version }, access.actor.id, request.signal);
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
