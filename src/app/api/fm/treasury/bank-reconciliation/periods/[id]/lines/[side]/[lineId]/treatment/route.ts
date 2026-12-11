import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import {
  bankTreatment,
  ledgerTreatment
} from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/server/transaction-writes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; side: string; lineId: string }> };

export async function PUT(request: NextRequest, { params }: Params) {
  const { id, side, lineId } = await params;
  if (
    !/^[1-9]\d{0,17}$/.test(id)
    || (side !== "BANK" && side !== "LEDGER")
    || !/^[1-9]\d{0,17}$/.test(lineId)
  ) {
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
    const periodId = Number(id);
    const line = Number(lineId);
    return side === "LEDGER"
      ? ledgerTreatment(periodId, line, body as Record<string, unknown>, access.actor.id, request.signal)
      : bankTreatment(periodId, line, body as Record<string, unknown>, access.actor.id, request.signal);
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
