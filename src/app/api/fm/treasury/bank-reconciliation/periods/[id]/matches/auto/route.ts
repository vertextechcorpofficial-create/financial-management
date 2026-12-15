import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { autoMatchPeriod } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/server/matching-writes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) {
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
    // Forward origin + session cookie so auto-match pass-1 CHECK
    // write-back can call the check-clearing action endpoint over HTTP
    // (same silo constraint as manual match above).
    return autoMatchPeriod(Number(id), body as Record<string, unknown>, access.actor.id, request.signal, {
      origin: request.nextUrl.origin,
      cookie: request.headers.get("cookie") ?? ""
    });
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
