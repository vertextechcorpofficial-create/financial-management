import { NextResponse, type NextRequest } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { BankReconciliationDirectusError } from "@/modules/financial-management/treasury/bank-reconciliation/server/directus";
import { getLedgerFeed } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/server/gl-feed";
import { BankReconciliationRequestError } from "@/modules/financial-management/treasury/bank-reconciliation/server/errors";
import { closePeriod } from "@/modules/financial-management/treasury/bank-reconciliation/posting/server/lifecycle";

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
    requireWorkspace(access, "posting");
    const periodId = Number(id);
    let feed;
    try {
      feed = await getLedgerFeed(periodId, request.signal);
    } catch (error) {
      if (error instanceof BankReconciliationDirectusError) {
        throw new BankReconciliationRequestError(
          error.status >= 500 ? 503 : error.status,
          error.message || "Unable to load the GL feed."
        );
      }
      throw error;
    }
    return closePeriod(periodId, body as Record<string, unknown>, access.actor.id, access.actor.name, feed, request.signal);
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
