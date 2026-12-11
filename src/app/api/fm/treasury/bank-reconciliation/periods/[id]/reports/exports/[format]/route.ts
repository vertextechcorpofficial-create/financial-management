import { NextResponse, type NextRequest } from "next/server";
import { buildReportsExcel } from "@/modules/financial-management/treasury/bank-reconciliation/reports/services/reportsExcel";
import { buildReportsPdf } from "@/modules/financial-management/treasury/bank-reconciliation/reports/services/reportsPdf";
import { ReconcileExportError } from "@/modules/financial-management/treasury/bank-reconciliation/reports/services/reconcileExport";
import type { ReportScope, ReportsExportData } from "@/modules/financial-management/treasury/bank-reconciliation/reports/report-types";
import { appendReportScope, filteredExport, validReportScope } from "@/modules/financial-management/treasury/bank-reconciliation/reports/services/reportSelection";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; format: string }> };
const BFF_ROOT = "/api/fm/treasury/bank-reconciliation";
const TYPES = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pdf: "application/pdf" };

async function bff(request: NextRequest, path: string, init?: RequestInit) {
  return fetch(`${request.nextUrl.origin}${BFF_ROOT}${path}`, {
    ...init,
    headers: {
      cookie: request.headers.get("cookie") ?? "",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {})
    },
    cache: "no-store",
    signal: request.signal
  });
}

export async function POST(request: NextRequest, context: Context) {
  const sources: Response[] = [];
  function finish(response: NextResponse) {
    response.headers.set("Cache-Control", "private, no-store"); response.headers.set("X-Content-Type-Options", "nosniff");
    const cookies = new Map<string, string>();
    for (const source of sources) for (const cookie of source.headers.getSetCookie()) cookies.set(cookie.split("=", 1)[0] + (cookie.match(/;\s*path=([^;]*)/i)?.[1] || ""), cookie);
    for (const cookie of cookies.values()) response.headers.append("Set-Cookie", cookie);
    return response;
  }
  const fail = (message: string, status: number) => finish(NextResponse.json({ message }, { status }));
  async function upstream(response: Response) {
    const body = await response.json().catch(() => null);
    return fail(typeof body?.message === "string" && response.status < 500 ? body.message : "Unable to generate the Reports export. Please retry.", response.status >= 500 ? 503 : response.status);
  }
  try {
    const { id, format } = await context.params;
    if (!/^[1-9]\d{0,17}$/.test(id) || (format !== "xlsx" && format !== "pdf")) return fail("Unknown Reports export.", 404);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!Number.isSafeInteger(body?.version) || !Number.isSafeInteger(body?.bankVersion) || Number(body?.version) < 0 || Number(body?.bankVersion) < 0) return fail("Send the saved period and bank configuration versions.", 400);
    if (body?.closureId !== undefined && (!Number.isSafeInteger(body.closureId) || Number(body.closureId) < 1)) return fail("Choose a valid closure revision.", 400);
    if (!body || !validReportScope(body)) return fail("Send a valid report, filters, and history boundary.", 400);
    const scope = body.report ? body as ReportScope : undefined;
    request.signal.throwIfAborted();
    const query = new URLSearchParams({ version: String(body!.version), bankVersion: String(body!.bankVersion), format });
    if (body?.closureId !== undefined) query.set("closureId", String(body.closureId));
    appendReportScope(query, scope);
    const source = await bff(request, `/periods/${id}/reports/export-data?${query}`, { signal: request.signal }); sources.push(source);
    if (!source.ok) return upstream(source);
    const snapshot = await source.json() as ReportsExportData;
    if (snapshot.report !== scope?.report
      || (snapshot.report === "audit" && snapshot.throughEventId !== scope?.throughEventId)
      || (snapshot.report === "closedPeriods" && snapshot.throughClosureId !== scope?.throughClosureId)) {
      throw new Error("The service returned a different report scope.");
    }
    const data = filteredExport(snapshot);
    if (!/^[A-Za-z0-9._-]{1,160}$/.test(data.filename) || !data.filename.endsWith(`.${format}`)) throw new Error("Invalid export filename.");
    const bytes = format === "xlsx" ? await buildReportsExcel(data) : await buildReportsPdf(data);
    request.signal.throwIfAborted();
    const audit = await bff(request, `/periods/${id}/reports/exports`, { method: "POST", body: JSON.stringify({
      version: data.period.version, bankVersion: data.period.bank.version, format, filename: data.filename, generatedAt: data.generatedAt,
      ...("throughEventId" in data ? { throughEventId: data.throughEventId } : {}),
      ...("throughClosureId" in data ? { throughClosureId: data.throughClosureId } : {}),
      ...(data.period.lifecycle?.closureId ? { closureId: data.period.lifecycle.closureId } : {}),
      ...(data.report ? { report: data.report, filters: data.filters } : {}),
    }), signal: request.signal }); sources.push(audit);
    if (!audit.ok) return upstream(audit);
    if ((await audit.json()).recorded !== true) throw new Error("Export audit was not confirmed.");
    request.signal.throwIfAborted();
    return finish(new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": TYPES[format], "Content-Disposition": `attachment; filename="${data.filename}"` } }));
  } catch (error) {
    return fail(request.signal.aborted ? "Export canceled." : error instanceof ReconcileExportError ? error.message : "Unable to generate the Reports export. Please retry.", request.signal.aborted ? 499 : error instanceof ReconcileExportError ? 400 : 503);
  }
}
