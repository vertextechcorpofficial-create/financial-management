import { NextRequest, NextResponse } from "next/server";
import { pettyCashAuditDetail, pettyCashAuditReport, verifyPettyCashAudit } from "../../../../../../modules/financial-management/petty-cash/reports/server/audit-reads";
import { pettyCashCountReport } from "../../../../../../modules/financial-management/petty-cash/reports/server/count-report";
import { pettyCashCountVarianceReport } from "../../../../../../modules/financial-management/petty-cash/reports/server/count-variance-report";
import { pettyCashCurrentPosition, pettyCashFundPositionReport } from "../../../../../../modules/financial-management/petty-cash/reports/server/fund-position-report";
import { pettyCashJournalReport } from "../../../../../../modules/financial-management/petty-cash/reports/server/journal-report";
import { ReportFilterError } from "../../../../../../modules/financial-management/petty-cash/reports/server/report-filters";
import { pettyCashReplenishmentReport } from "../../../../../../modules/financial-management/petty-cash/reports/server/replenishment-report";
import { pettyCashVoucherLineReport, pettyCashVoucherOverview, pettyCashVoucherReport, pettyCashWithholdingReport } from "../../../../../../modules/financial-management/petty-cash/reports/server/voucher-report";
import { onboardingCompanies } from "../../../../../../modules/financial-management/petty-cash/reports/server/onboarding-companies";
import { pettyCashCertificateDocument, pettyCashCompanySignatory, pettyCashReportLookup, pettyCashReportMetadata } from "../../../../../../modules/financial-management/petty-cash/reports/server/report-reference-reads";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { readPrintCompany } from "../../_company";
import { pettyCashGlReconciliationReport } from "../../../../../../modules/financial-management/petty-cash/reports/server/gl-reconciliation-report";
import { saveReportCompany } from "../../../../../../modules/financial-management/petty-cash/reports/server/report-company-commands";
import { CertificateValidation, generatePettyCashCertificate } from "../../../../../../modules/financial-management/petty-cash/reports/server/report-certificate-command";
import { FundCommandError } from "../../../../../../modules/financial-management/petty-cash/reports/server/fund-commands";
import { reportPdf, certificatePdf } from "../_print";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
const reports = "(?:vouchers|funds|reps|ewt|journal|tb|counts|audit|gl-lines|voucher-lines|fund-master|liquidation|custodian-accountability|gl-reconciliation)", id = "[1-9]\\d{0,17}";
export async function GET(request: NextRequest, context: Context) {
  const path = (await context.params).resource.join("/");
  const allowed = /^(metadata|companies|overview|current-position|audit\/verify|lookups\/(funds|accounts|payees|personnel))$/.test(path) || new RegExp(`^(tables|print|print-data|export)/${reports}$`).test(path) || new RegExp(`^companies/${id}/signatory$`).test(path) || new RegExp(`^audit/${id}$`).test(path) || new RegExp(`^certificates/${id}(?:/print)?$`).test(path);
  if (!allowed) return missing();
  if (path === "companies") return withDirectusPettyCashAccess(request, "reports", () => onboardingCompanies(request.signal));
  if (path === "metadata") return withDirectusPettyCashAccess(request, "reports", ({ isAdmin }) => pettyCashReportMetadata(isAdmin, request.signal));
  const lookup = path === "lookups/funds" ? "funds" : path === "lookups/accounts" ? "accounts"
    : path === "lookups/payees" ? "payees" : path === "lookups/personnel" ? "personnel" : null;
  if (lookup) {
    return withDirectusPettyCashAccess(request, "reports", async ({ isAdmin }) => {
      if (lookup === "personnel" && !isAdmin) return NextResponse.json({
        code: "ACCESS_DENIED", message: "Administrator access is required for company setup.",
      }, { status: 403, headers: { "Cache-Control": "no-store" } });
      try {
        return await pettyCashReportLookup(lookup, request.nextUrl.searchParams, request.signal);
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
  const certificate = new RegExp(`^certificates/(${id})(/print)?$`).exec(path);
  if (certificate) return withDirectusPettyCashAccess(request, "reports", async () => {
    const [, recordId, print] = certificate;
    const data = await pettyCashCertificateDocument(recordId, request.signal);
    if (!data) return NextResponse.json({ code: "NOT_FOUND", message: "Certificate batch not found." }, {
      status: 404, headers: { "Cache-Control": "no-store" },
    });
    if (!print) return data;
    const company = await readPrintCompany({ companyId: data.snapshot.companyId, fundId: data.snapshot.fundId });
    if (company instanceof Response) return company;
    const document = { ...data, snapshot: { ...data.snapshot, company: { ...data.snapshot.company, ...company } } };
    return new NextResponse(Buffer.from(certificatePdf(document)), { headers: {
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="petty-cash-certificates-${recordId}-print.pdf"`,
    } });
  });
  if (path === "overview" || path === "current-position") return withDirectusPettyCashAccess(request, "reports", async () => {
    try {
      const read = path === "overview" ? pettyCashVoucherOverview : pettyCashCurrentPosition;
      return await read(request.nextUrl.searchParams, AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]));
    } catch (failure) {
      if (!(failure instanceof ReportFilterError)) throw failure;
      return NextResponse.json({ code: "INVALID_REQUEST", message: failure.message }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
  });
  const nativeReport = /^(tables|print|print-data|export)\/(audit|counts|reps|vouchers|voucher-lines|ewt|journal|gl-lines|tb|liquidation|custodian-accountability|funds|fund-master|gl-reconciliation)$/.exec(path);
  if (nativeReport) {
    return withDirectusPettyCashAccess(request, "reports", async ({ context: actor }) => {
      try {
        const [, mode, kind] = nativeReport;
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]);
        const readReport = kind === "audit" ? pettyCashAuditReport : kind === "counts" ? pettyCashCountReport
          : kind === "vouchers" ? pettyCashVoucherReport : kind === "voucher-lines" ? pettyCashVoucherLineReport
            : kind === "ewt" ? pettyCashWithholdingReport : pettyCashReplenishmentReport;
        const query = request.nextUrl.searchParams, full = mode !== "tables";
        const { report, companyId } = kind === "journal" || kind === "gl-lines" || kind === "tb"
          ? await pettyCashJournalReport(kind, query, full, signal)
          : kind === "liquidation" || kind === "custodian-accountability" ? await pettyCashCountVarianceReport(kind, query, full, signal)
            : kind === "funds" || kind === "fund-master" ? await pettyCashFundPositionReport(kind, query, full, signal)
            : kind === "gl-reconciliation" ? await pettyCashGlReconciliationReport(query, full, signal) : await readReport(query, full, signal);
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
  return missing();
}
function missing() { return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Petty Cash report resource." }, { status: 404, headers: { "Cache-Control": "no-store" } }); }
export async function POST(request: NextRequest, context: Context) {
  const path = (await context.params).resource.join("/");
  const command = new RegExp(`^(companies|funds)/(${id})/(signatory|company)$`).exec(path);
  if (command && (command[1] === "companies") === (command[3] === "signatory")) {
    return withDirectusPettyCashAccess(request, "reports", async ({ isAdmin, context: actor }) => {
      const headers = { "Cache-Control": "no-store" };
      if (!isAdmin) return NextResponse.json({ code: "ACCESS_DENIED", message: "Administrator access is required for company setup." }, { status: 403, headers });
      const targetId = Number(command[2]);
      if (!Number.isSafeInteger(targetId)) return missing();
      let body: unknown;
      try { body = await request.json(); }
      catch { return NextResponse.json({ code: "INVALID_REQUEST", message: "Send a valid JSON document." }, { status: 400, headers }); }
      try {
        return await saveReportCompany(command[1] === "companies" ? { companyId: targetId } : { fundId: targetId }, body, actor.actorId, request.signal);
      } catch (failure) {
        if (!(failure instanceof FundCommandError)) throw failure;
        return NextResponse.json({ code: failure.code, message: failure.message }, { status: failure.status, headers });
      }
    });
  }
  if (path !== "certificates") return missing();
  return withDirectusPettyCashAccess(request, "reports", async ({ context: actor }) => {
    const headers = { "Cache-Control": "no-store" };
    let body: unknown;
    try { body = await request.json(); }
    catch { return NextResponse.json({ code: "INVALID_REQUEST", message: "Send a valid certificate request." }, { status: 400, headers }); }
    try {
      return await generatePettyCashCertificate(body, actor, request.signal);
    } catch (failure) {
      if (!(failure instanceof FundCommandError) && !(failure instanceof ReportFilterError)) throw failure;
      return NextResponse.json({
        code: failure instanceof FundCommandError ? failure.code : "INVALID_REQUEST", message: failure.message,
        ...(failure instanceof CertificateValidation ? { fieldErrors: failure.fieldErrors } : {}),
      }, { status: failure instanceof FundCommandError ? failure.status : 400, headers });
    }
  });
}
