import { NextRequest, NextResponse } from "next/server";
import { pettyCashAuditDetail, pettyCashAuditReport, verifyPettyCashAudit } from "@/modules/financial-management/petty-cash/server/audit-reads";
import { pettyCashCountReport } from "@/modules/financial-management/petty-cash/server/count-report";
import { ReportFilterError } from "@/modules/financial-management/petty-cash/server/report-filters";
import { pettyCashReplenishmentReport } from "@/modules/financial-management/petty-cash/server/replenishment-report";
import { onboardingCompanies } from "@/modules/financial-management/petty-cash/server/onboarding-companies";
import { pettyCashCompanySignatory, pettyCashReportLookup, pettyCashReportMetadata } from "@/modules/financial-management/petty-cash/server/report-reference-reads";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { readPettyCash } from "../../_spring";
import { readPrintCompany } from "../../_company";
import { proxySpring } from "@/app/api/fm/financial-statements/adjusting-journal-entries/_spring";
import { reportPdf, certificatePdf } from "../_print";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
const reports = "(?:vouchers|funds|reps|ewt|journal|tb|counts|audit|gl-lines|voucher-lines|fund-master|liquidation|custodian-accountability|gl-reconciliation)", id = "[1-9]\\d{0,17}";
export async function GET(request: NextRequest, context: Context) {
  const path = (await context.params).resource.join("/"), query = request.nextUrl.searchParams.toString(), tail = query ? `?${query}` : "";
  const allowed = /^(metadata|companies|overview|current-position|audit\/verify|lookups\/(funds|accounts|payees|personnel))$/.test(path) || new RegExp(`^(tables|print|print-data|export)/${reports}$`).test(path) || new RegExp(`^companies/${id}/signatory$`).test(path) || new RegExp(`^audit/${id}$`).test(path) || new RegExp(`^certificates/${id}(?:/print)?$`).test(path);
  if (!allowed) return missing();
  if (path === "companies") return withDirectusPettyCashAccess(request, "reports", () => onboardingCompanies(request.signal));
  if (path === "metadata") return withDirectusPettyCashAccess(request, "reports", ({ isAdmin }) => pettyCashReportMetadata(isAdmin, request.signal));
  if (path === "lookups/funds" || path === "lookups/accounts") {
    return withDirectusPettyCashAccess(request, "reports", async () => {
      try {
        return await pettyCashReportLookup(path === "lookups/funds" ? "funds" : "accounts", request.nextUrl.searchParams, request.signal);
      } catch (failure) {
        if (!(failure instanceof ReportFilterError)) throw failure;
        return NextResponse.json({ code: "INVALID_REQUEST", message: failure.message }, { status: 400, headers: { "Cache-Control": "no-store" } });
      }
    });
  }
  if (new RegExp(`^companies/${id}/signatory$`).test(path)) {
    return withDirectusPettyCashAccess(request, "reports", ({ isAdmin }) => isAdmin
      ? pettyCashCompanySignatory(path.split("/")[1], request.signal)
      : NextResponse.json({ code: "ACCESS_DENIED", message: "Administrator access is required for company setup." }, {
        status: 403, headers: { "Cache-Control": "no-store" },
      }));
  }
  if (path === "audit/verify") {
    return withDirectusPettyCashAccess(request, "reports", () => verifyPettyCashAudit(
      AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
    ));
  }
  if (new RegExp(`^audit/${id}$`).test(path)) {
    return withDirectusPettyCashAccess(request, "reports", async () => {
      const detail = await pettyCashAuditDetail(path.slice("audit/".length), request.signal);
      return detail ?? NextResponse.json({ code: "NOT_FOUND", message: "Audit event not found." }, {
        status: 404, headers: { "Cache-Control": "no-store" },
      });
    });
  }
  const nativeReport = /^(tables|print|print-data|export)\/(audit|counts|reps)$/.exec(path);
  if (nativeReport) {
    return withDirectusPettyCashAccess(request, "reports", async ({ context: actor }) => {
      try {
        const [, mode, kind] = nativeReport;
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]);
        const readReport = kind === "audit" ? pettyCashAuditReport : kind === "counts" ? pettyCashCountReport : pettyCashReplenishmentReport;
        const { report, companyId } = await readReport(request.nextUrl.searchParams, mode !== "tables", signal);
        if (mode === "tables") return report;
        const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
        if (mode === "export") {
          const csvCell = (cell: string | number | null | undefined, text = true) => {
            const value = String(cell ?? "");
            return '"' + (text && /^\s*[=+@-]/.test(value) ? "'" : "") + value.replaceAll('"', '""') + '"';
          };
          const rows = [report.columns.map(column => csvCell(column.label)),
            ...report.items.map(row => report.columns.map(column => csvCell(row[column.key], column.kind !== "money")))];
          return new NextResponse("\ufeff" + rows.map(row => row.join(",")).join("\r\n") + "\r\n", {
            headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="petty-cash-${kind}.csv"` },
          });
        }
        if (companyId === null) throw new ReportFilterError("Choose a company or a fund with a verified company assignment before printing.");
        const company = await readPrintCompany({ companyId });
        if (company instanceof Response) return company;
        const printData = { report, company, filters: report.appliedFilters, preparedBy: actor.actorName };
        if (mode === "print-data") return printData;
        return new NextResponse(Buffer.from(reportPdf(printData)), {
          headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="petty-cash-print-${kind}.pdf"` },
        });
      } catch (failure) {
        if (!(failure instanceof ReportFilterError)) throw failure;
        return NextResponse.json({ code: "INVALID_REQUEST", message: failure.message }, { status: 400, headers: { "Cache-Control": "no-store" } });
      }
    });
  }
  if (path.startsWith("export/")) {
    const source = await proxySpring(`/api/petty-cash/reports/${path}${tail}`, { headers: { Accept: "text/csv, application/json" }, cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]) });
    if (!source.ok) { const body = await source.json().catch(() => null); const failure = NextResponse.json({ code: "EXPORT_FAILED", message: typeof body?.message === "string" && body.message.length <= 500 ? body.message : "Unable to export this report.", requestId: typeof body?.requestId === "string" && /^[\w-]{1,80}$/.test(body.requestId) ? body.requestId : source.headers.get("X-Request-Id") }, { status: source.status >= 500 ? 503 : source.status, headers: { "Cache-Control": "no-store" } }); for (const cookie of source.headers.getSetCookie()) failure.headers.append("Set-Cookie", cookie); return failure; }
    const headers = new Headers(source.headers); headers.set("Cache-Control", "private, no-store"); headers.set("X-Content-Type-Options", "nosniff"); return new NextResponse(source.body, { status: source.status, headers });
  }
  const print = path.startsWith("print/") || path.endsWith("/print"), sourcePath = path.startsWith("print/") ? path.replace(/^print\//, "print-data/") : path.replace(/\/print$/, "");
  const source = await readPettyCash(`reports/${sourcePath}${tail}`, { signal: request.signal }, undefined, 60_000);
  if (!print || !source.ok) return source;
  try {
    const data = await source.json(), isReport = path.startsWith("print/");
    if (isReport) {
      const rawCompanyId = Number(data?.filters?.companyId), rawFundId = Number(data?.filters?.fundId);
      const companyId = Number.isSafeInteger(rawCompanyId) && rawCompanyId > 0 ? rawCompanyId : null;
      const fundId = Number.isSafeInteger(rawFundId) && rawFundId > 0 ? rawFundId : null;
      const company = await readPrintCompany({ companyId, fundId });
      if (company instanceof Response) return company;
      data.company = company;
    } else {
      const rawCompanyId = Number(data?.snapshot?.companyId), rawFundId = Number(data?.snapshot?.fundId);
      const companyId = Number.isSafeInteger(rawCompanyId) && rawCompanyId > 0 ? rawCompanyId : null;
      const fundId = Number.isSafeInteger(rawFundId) && rawFundId > 0 ? rawFundId : null;
      const company = await readPrintCompany({ companyId, fundId });
      if (company instanceof Response) return company;
      data.snapshot.company = { ...(data.snapshot.company || {}), ...company };
    }
    const bytes = isReport ? reportPdf(data) : certificatePdf(data), headers = new Headers(source.headers);
    headers.set("Content-Type", "application/pdf"); headers.set("Content-Disposition", `inline; filename="petty-cash-${path.replace(/\//g, "-")}.pdf"`); headers.set("Cache-Control", "private, no-store"); headers.set("X-Content-Type-Options", "nosniff"); headers.delete("Content-Length"); return new NextResponse(Buffer.from(bytes), { headers });
  } catch { return NextResponse.json({ code: "FOUNDATION_UNAVAILABLE", message: "Unable to generate the report PDF. Retry the document link." }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
}
function missing() { return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Petty Cash report resource." }, { status: 404, headers: { "Cache-Control": "no-store" } }); }
export async function POST(request: NextRequest, context: Context) {
  const path = (await context.params).resource.join("/");
  if (path !== "certificates" && !new RegExp(`^(companies/${id}/signatory|funds/${id}/company)$`).test(path)) return missing();
  try { const body = JSON.stringify(await request.json()); return readPettyCash(`reports/${path}`, { method: "POST", body, signal: request.signal }); }
  catch { return NextResponse.json({ code: "INVALID_REQUEST", message: "Send a valid certificate request." }, { status: 400, headers: { "Cache-Control": "no-store" } }); }
}
