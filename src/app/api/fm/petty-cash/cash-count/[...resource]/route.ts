import { NextRequest, NextResponse } from "next/server";
import { cashCountPreview, recordCashCount } from "@/modules/financial-management/petty-cash/server/cash-count-command";
import { FundCommandError } from "@/modules/financial-management/petty-cash/server/fund-commands";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { readCashCountFromDirectus } from "../_directus-reads";
import { readCashCountHistory, readCashCountPeople, readSavedCashCount } from "../_history";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
function error(status: number, code: string, message: string) {
  return NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}
export async function GET(request: NextRequest, context: Context) {
  const { resource } = await context.params;
  const [name] = resource;
  if (resource.length === 1 && (name === "funds" || name === "denominations" || name === "pending")) {
    return readCashCountFromDirectus(request, name);
  }
  if (resource.length === 1 && name === "counts") return readCashCountHistory(request);
  if (resource.length === 1 && (name === "people" || name === "approvers")) return readCashCountPeople(request, name === "approvers");
  if (name === "counts" && /^[1-9]\d{0,17}$/.test(resource[1] ?? "")
    && (resource.length === 2 || resource.length === 3 && resource[2] === "print")) {
    return readSavedCashCount(request, resource[1], resource.length === 3);
  }
  return error(404, "NOT_FOUND", "Unknown Petty Cash resource.");
}
export async function POST(request: NextRequest, context: Context) {
  const { resource } = await context.params;
  if (resource.length !== 1 || resource[0] !== "preview" && resource[0] !== "counts")
    return error(404, "NOT_FOUND", "Unknown Petty Cash resource.");
  return withDirectusPettyCashAccess(request, "cash-count", async ({ activePersonnel, context: actor }) => {
    if (!activePersonnel) return error(403, "ACCESS_DENIED", "Active personnel status is required.");
    let body: unknown;
    try { body = await request.json(); } catch { return error(400, "INVALID_REQUEST", "Send a valid JSON document."); }
    try {
      const command = resource[0] === "preview" ? cashCountPreview : recordCashCount;
      return await command(body, actor.actorId, actor.actorName, request.signal);
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return error(failure.status, failure.code, failure.message);
    }
  });
}
