import { NextResponse, type NextRequest } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { executePosting, type PostingAction } from "@/modules/financial-management/treasury/bank-reconciliation/posting/server/posting-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; action: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const { id, action } = await params;
  const actionMap: Record<string, PostingAction> = {
    post: "POST",
    reverse: "REVERSE",
    retry: "RETRY",
    withdraw: "WITHDRAW"
  };
  if (!/^[1-9]\d{0,17}$/.test(id) || !Object.hasOwn(actionMap, action)) {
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
    return executePosting(
      Number(id),
      actionMap[action],
      body as Record<string, unknown>,
      access.actor.id,
      request.signal
    );
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
