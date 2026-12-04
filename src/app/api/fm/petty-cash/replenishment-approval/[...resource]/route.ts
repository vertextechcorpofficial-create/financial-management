import { NextRequest } from "next/server";
import { readPettyCash } from "../../_spring";
import { readPrintCompany } from "../../_company";
import { fileError, readPrivatePettyCashFile } from "../../disbursement/_files";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { replenishmentPdf } from "../../replenishment/_print";
import { readCashCountHistory, readSavedCashCount } from "../../cash-count/_history";
import { handleCountDecision } from "../_count-decision";
import type { ReplenishmentReview } from "@/modules/financial-management/petty-cash/replenishment-types";
import { readyReplenishmentAttachment, replenishmentApprovalQueue } from "@/modules/financial-management/petty-cash/server/replenishment-reads";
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
  if (record && method === "GET" && p.length === 3 && p[2] === "print") {
    const upstream = await readPettyCash(`replenishment-approval/requests/${p[1]}`);
    if (!upstream.ok) return upstream;
    const data = await upstream.json() as ReplenishmentReview, doc = data.row.request;
    if (!doc.snapshot) return fileError("The submitted request snapshot is unavailable.", 409);
    const company = await readPrintCompany({ fundId: doc.fundId });
    if (company instanceof Response) return company;
    doc.snapshot.company = company;
    const bytes = replenishmentPdf(doc.snapshot, doc, { original: data.row.journal?.number, variance: data.row.varianceJournal?.number, correction: data.row.correctionJournal?.number });
    const response = new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${doc.docNo}-replenishment.pdf"`, "Cache-Control": "no-store" } });
    for (const cookie of upstream.headers.getSetCookie()) response.headers.append("Set-Cookie", cookie);
    return response;
  }
  const validGet = method === "GET" && record && p.length === 2;
  const validWrite = method === "POST" && record && p.length === 3 && ["approve", "reject"].includes(p[2]);
  if (!validGet && !validWrite) return fileError("Unknown replenishment approval resource or action.", 404);
  let body: string | undefined;
  if (method !== "GET") { try { body = JSON.stringify(await request.json()); } catch { return fileError("Send a valid JSON decision.", 400); } }
  return readPettyCash(`replenishment-approval/${p.join("/")}${request.nextUrl.search ? request.nextUrl.search : ""}`, { method, body, signal: request.signal });
}
export const GET = forward;
export const POST = forward;
