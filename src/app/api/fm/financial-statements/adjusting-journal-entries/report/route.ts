import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { reportEntries } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { renderEntriesReport } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/audit-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.get("format") === "pdf") {
    return (await import("../_print")).ajePdfResponse({ query: request.nextUrl.searchParams });
  }
  try {
    const actor = await requireAjeAccess();
    const params = request.nextUrl.searchParams;
    const rendered = renderEntriesReport(
      await reportEntries(params, actor),
      params.get("format") || "csv",
      { actor: { userId: actor.actorId, userName: actor.actorName }, params }
    );
    const response = new NextResponse(rendered.body, {
      headers: {
        "Content-Type": rendered.contentType,
        "Content-Disposition": rendered.contentDisposition,
        "Cache-Control": rendered.contentType === "application/json" ? "private, no-store" : "no-store",
      },
    });
    return response;
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
