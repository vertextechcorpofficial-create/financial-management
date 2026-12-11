import { NextResponse, type NextRequest } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { proxySpring } from "@/app/api/fm/treasury/bank-reconciliation/_spring";
import { BankReconciliationRequestError } from "@/modules/financial-management/treasury/bank-reconciliation/server/errors";
import { closePeriod } from "@/modules/financial-management/treasury/bank-reconciliation/posting/server/lifecycle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ROOT = "/api/v1/treasury/bank-reconciliation";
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
    const feedResponse = await proxySpring(
      `${ROOT}/periods/${periodId}/ledger/feed`,
      { method: "GET", cache: "no-store" },
      undefined,
      60000
    );
    if (!feedResponse.ok) {
      const error = await feedResponse.json().catch(() => null) as { message?: string } | null;
      throw new BankReconciliationRequestError(
        feedResponse.status >= 500 ? 503 : feedResponse.status,
        error?.message || "Unable to load the GL feed."
      );
    }
    const feed = await feedResponse.json();
    return closePeriod(periodId, body as Record<string, unknown>, access.actor.id, access.actor.name, feed, request.signal);
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
