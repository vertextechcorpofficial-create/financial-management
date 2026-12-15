import { NextRequest, NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { auditReportRows } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { renderAuditReport } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/audit-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireAjeAccess();
    const params = request.nextUrl.searchParams;
    const rendered = renderAuditReport(
      await auditReportRows(params),
      params.get("format") || "csv"
    );
    return new NextResponse(rendered.body, {
      headers: {
        "Content-Type": rendered.contentType,
        "Content-Disposition": rendered.contentDisposition,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
