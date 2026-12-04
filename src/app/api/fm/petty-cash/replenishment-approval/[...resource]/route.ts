import { NextRequest } from "next/server";
import { approveReplenishment } from "@/modules/financial-management/petty-cash/server/replenishment-approval-command";
import { readPrintCompany } from "../../_company";
import { fileError, readPrivatePettyCashFile } from "../../disbursement/_files";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { replenishmentPdf } from "../../replenishment/_print";
import { readCashCountHistory, readSavedCashCount } from "../../cash-count/_history";
import { handleCountDecision } from "../_count-decision";
import type { ReplenishmentReview } from "@/modules/financial-management/petty-cash/replenishment-types";
import { decidedReplenishmentReview, readyReplenishmentAttachment, replenishmentApprovalQueue, savedReplenishment } from "@/modules/financial-management/petty-cash/server/replenishment-reads";
import { rejectReplenishment } from "@/modules/financial-management/petty-cash/server/replenishment-rejection";
import { FundCommandError } from "@/modules/financial-management/petty-cash/server/fund-commands";
import { reviewPendingReplenishment } from "@/modules/financial-management/petty-cash/server/replenishment-review";
import { ReportFilterError } from "@/modules/financial-management/petty-cash/server/report-filters";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
const id = (value: string) => /^[1-9]\d{0,17}$/.test(value);
async function forward(request: NextRequest, { params }: Context) {
  const { resource: p } = await params, method = request.method;
  if (p[0] === "counts") {
    const count = id(p[1] || "");
    if (method === "GET" && p.length === 1) return readCashCountHistory(request, "replenishment-approval");
    if (method === "GET" && count && p.length === 3 && p[2] === "print") {
      return readSavedCashCount(request, p[1], true, "replenishment-approval");
    }
    if (method === "GET" && count && p.length === 2) return handleCountDecision(request, p[1]);
    if (method === "POST" && count && p.length === 3 && (p[2] === "approve" || p[2] === "reject"))
      return handleCountDecision(request, p[1], p[2]);
    return fileError("Unknown count approval resource or action.", 404);
  }
  const record = p[0] === "requests" && id(p[1] || "");
  if (method === "GET" && p.length === 1 && p[0] === "requests") {
    return withDirectusPettyCashAccess(request, "replenishment-approval", async ({ activePersonnel, canViewJournal }) => {
      if (!activePersonnel) return fileError("Active personnel status is required.", 403);
      try { return await replenishmentApprovalQueue(request.nextUrl.searchParams, canViewJournal, request.signal); }
      catch (failure) {
        if (!(failure instanceof ReportFilterError)) throw failure;
        return fileError(failure.message, 400);
      }
    });
  }
  if (record && method === "GET" && p.length === 4 && p[2] === "attachments" && id(p[3])) {
    return withDirectusPettyCashAccess(request, "replenishment-approval", async ({ activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required.", 403);
      const file = await readyReplenishmentAttachment(p[1], p[3], true, request.signal);
      return file ? readPrivatePettyCashFile(file, request.nextUrl.searchParams.get("view") === "preview") : fileError("Supporting file not found.", 404);
    });
  }
  if (record && method === "GET" && (p.length === 2 || p.length === 3 && p[2] === "print")) {
    return withDirectusPettyCashAccess(request, "replenishment-approval", async ({ activePersonnel, canViewJournal }) => {
      if (!activePersonnel) return fileError("Active personnel status is required.", 403);
      const document = await savedReplenishment(p[1], request.signal);
      if (!document || document.state === "DRAFT") return fileError("Submitted replenishment not found.", 404);
      if (p.length === 2 && document.state === "PENDING") {
        try { return await reviewPendingReplenishment(document, canViewJournal, request.signal); }
        catch (failure) {
          if (!(failure instanceof FundCommandError)) throw failure;
          return Response.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID() }, {
            status: failure.status, headers: { "Cache-Control": "no-store" },
          });
        }
      }
      const data: ReplenishmentReview = await decidedReplenishmentReview(document, canViewJournal, request.signal);
      if (p.length === 2) return data;
      if (!document.snapshot) return fileError("The submitted request snapshot is unavailable.", 409);
      const company = await readPrintCompany({ fundId: document.fundId });
      if (company instanceof Response) return company;
      const bytes = replenishmentPdf({ ...document.snapshot, company }, document,
        { original: data.row.journal?.number, variance: data.row.varianceJournal?.number, correction: data.row.correctionJournal?.number });
      return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${document.docNo}-replenishment.pdf"`, "Cache-Control": "no-store" } });
    });
  }
  if (!(method === "POST" && record && p.length === 3 && ["approve", "reject"].includes(p[2])))
    return fileError("Unknown replenishment approval resource or action.", 404);
  let body: unknown;
  try { body = await request.json(); } catch { return fileError("Send a valid JSON decision.", 400); }
  return withDirectusPettyCashAccess(request, "replenishment-approval", async ({ context, activePersonnel, canViewJournal }) => {
    if (!activePersonnel) return fileError("Active personnel status is required.", 403);
    const decide = p[2] === "approve" ? approveReplenishment : rejectReplenishment;
    try { return await decide(p[1], body, context.actorId, canViewJournal, request.signal); }
    catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return Response.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID() }, {
        status: failure.status, headers: { "Cache-Control": "no-store" },
      });
    }
  });
}
export const GET = forward;
export const POST = forward;
