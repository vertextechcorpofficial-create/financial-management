import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { referenceResponse, requireOnboarding, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import {
  getBankConfiguration,
  getBankConfigurationForOnboarding
} from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/server/configuration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) {
    return NextResponse.json({ message: "Unknown Bank Reconciliation operation." }, { status: 404 });
  }
  const onboarding = request.nextUrl.searchParams.get("onboarding") === "true";
  const closureParam = request.nextUrl.searchParams.get("closureId");
  if (closureParam !== null && (!/^\d+$/.test(closureParam) || Number(closureParam) <= 0)) {
    return NextResponse.json({ message: "Invalid closure ID." }, { status: 400 });
  }
  const directus = await referenceResponse(async (access) => {
    const bankId = Number(id);
    if (onboarding) {
      requireOnboarding(access);
      return getBankConfigurationForOnboarding(bankId, request.signal);
    }
    requireWorkspace(access, "reconcile");
    return getBankConfiguration(bankId, request.signal);
  });
  if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
  return directus;
}
