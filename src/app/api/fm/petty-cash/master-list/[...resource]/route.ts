import { NextRequest, NextResponse } from "next/server";
import { FundCommandError } from "@/modules/financial-management/petty-cash/server/fund-commands";
import { pettyCashMasterSummary } from "@/modules/financial-management/petty-cash/server/fund-position-report";
import { onboardingLookup } from "@/modules/financial-management/petty-cash/server/onboarding-lookups";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { forwardMaster } from "../_routes";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
async function forward(request: NextRequest, context: Context) { return forwardMaster(request, "master-list", (await context.params).resource); }
export async function GET(request: NextRequest, context: Context) {
  const { resource } = await context.params;
  if (resource.length === 1 && resource[0] === "summary")
    return withDirectusPettyCashAccess(request, "master-list", () => pettyCashMasterSummary(request.signal));
  if (resource.length !== 1 || resource[0] !== "people") return forwardMaster(request, "master-list", resource);
  return withDirectusPettyCashAccess(request, "master-list", async () => {
    const filters = new URLSearchParams();
    for (const key of ["search", "page", "pageSize"]) {
      const value = request.nextUrl.searchParams.get(key);
      if (value !== null) filters.set(key, value);
    }
    try {
      return await onboardingLookup("personnel", filters, request.signal);
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return NextResponse.json({ code: failure.code, message: failure.message }, {
        status: failure.status, headers: { "Cache-Control": "no-store" },
      });
    }
  });
}
export const POST = forward;
