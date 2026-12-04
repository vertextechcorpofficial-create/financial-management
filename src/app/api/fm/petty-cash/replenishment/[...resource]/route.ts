import { NextRequest } from "next/server";
import { postPettyCashAccrual } from "@/modules/financial-management/petty-cash/server/accrual-command";
import { readPrintCompany } from "../../_company";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { fileError, readPrivatePettyCashFile, removeVoucherFile, uploadVoucherFile } from "../../disbursement/_files";
import { replenishmentPdf } from "../_print";
import type { ReplenishmentPreview } from "@/modules/financial-management/petty-cash/replenishment-types";
import { readyReplenishmentAttachment, replenishmentAccruals, replenishmentDraftStatus, replenishmentFunds, replenishmentHistory, savedReplenishment } from "@/modules/financial-management/petty-cash/server/replenishment-reads";
import { ReportFilterError } from "@/modules/financial-management/petty-cash/server/report-filters";
import { saveReplenishmentDraft, submitReplenishment } from "@/modules/financial-management/petty-cash/server/replenishment-draft-command";
import { runReplenishmentFileCommand } from "@/modules/financial-management/petty-cash/server/replenishment-file-command";
import { previewPettyCashAccrual, previewPettyCashReplenishment } from "@/modules/financial-management/petty-cash/server/replenishment-preview";
import { FundCommandError } from "@/modules/financial-management/petty-cash/server/fund-commands";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
const id = (value: string) => /^[1-9]\d{0,17}$/.test(value);
async function forward(request: NextRequest, { params }: Context) {
  const { resource: p } = await params, method = request.method;
  const fund = p[0] === "funds" && id(p[1] || ""), record = p[0] === "requests" && id(p[1] || "");
  const activeFunds = p.length === 1 && p[0] === "funds";
  const history = p.length === 1 && p[0] === "requests";
  if (method === "GET" && fund && (p.length === 3 && ["preview", "print"].includes(p[2])
    || p.length === 4 && p[2] === "accruals" && p[3] === "preview")) {
    return withDirectusPettyCashAccess(request, "replenishment", async ({ activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required.", 403);
      try {
        if (p[2] === "accruals") return await previewPettyCashAccrual(p[1], request.nextUrl.searchParams.get("periodEnd"), request.signal);
        const preview = await previewPettyCashReplenishment(p[1], request.nextUrl.searchParams.get("countedCash"), request.signal);
        if (p[2] === "preview") return preview;
        const draft = await replenishmentDraftStatus(p[1], request.signal);
        if (draft.status !== 200) return fileError(draft.status === 404 ? "Fund not found." : "Select an Active fund.", draft.status);
        const company = await readPrintCompany({ fundId: Number(p[1]) });
        if (company instanceof Response) return company;
        return printReplenishment({ ...preview, company }, draft.data.record);
      } catch (failure) {
        if (failure instanceof ReportFilterError) return fileError(failure.message, 400);
        return replenishmentCommandFailure(failure);
      }
    });
  }
  if (method === "GET" && (history || activeFunds || fund && p.length === 3 && ["accruals", "draft"].includes(p[2])
    || record && (p.length === 2 || p.length === 3 && p[2] === "print" || p.length === 4 && p[2] === "attachments" && id(p[3])))) {
    return withDirectusPettyCashAccess(request, "replenishment", async ({ activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required.", 403);
      if (activeFunds) return replenishmentFunds(request.signal);
      if (history) {
        try { return await replenishmentHistory(request.nextUrl.searchParams, request.signal); }
        catch (failure) {
          if (!(failure instanceof ReportFilterError)) throw failure;
          return fileError(failure.message, 400);
        }
      }
      if (fund && p[2] === "accruals") return await replenishmentAccruals(p[1], request.signal) ?? fileError("Fund not found.", 404);
      if (fund) {
        const draft = await replenishmentDraftStatus(p[1], request.signal);
        if (draft.status !== 200) return fileError(draft.status === 404 ? "Fund not found." : "Select an Active fund.", draft.status);
        return draft.data;
      }
      if (p[2] === "attachments") {
        const file = await readyReplenishmentAttachment(p[1], p[3], false, request.signal);
        return file ? readPrivatePettyCashFile(file, request.nextUrl.searchParams.get("view") === "preview") : fileError("Supporting file not found.", 404);
      }
      const document = await savedReplenishment(p[1], request.signal);
      if (!document) return fileError("Replenishment not found.", 404);
      if (p.length === 2) return document;
      if (!document.snapshot) return fileError("Print the working draft from the fund reconciliation page.", 400);
      const company = await readPrintCompany({ fundId: document.fundId });
      if (company instanceof Response) return company;
      return printReplenishment({ ...document.snapshot, company }, document);
    });
  }
  if (record && p[2] === "attachments") {
    if (method !== "POST" || !(p.length === 3 || p.length === 5 && id(p[3]) && p[4] === "remove"))
      return fileError("This attachment action is unavailable.", 404);
    return withDirectusPettyCashAccess(request, "replenishment", async ({ context, activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required.", 403);
      const backend = async (path: string, init?: RequestInit) => {
        const parts = path.split("/");
        const target = parts[4];
        const action = target === "reserve" ? "reserve" : parts[5] === "complete" ? "complete" : parts[5] === "remove" ? "remove" : null;
        try {
          if (action) {
            const result = await runReplenishmentFileCommand(p[1], action === "reserve" ? null : target, action,
              JSON.parse(String(init?.body ?? "null")), context.actorId, request.signal);
            return Response.json(result, { headers: { "Cache-Control": "no-store" } });
          }
          const draft = await savedReplenishment(p[1], request.signal);
          const file = draft?.attachments.find(item => String(item.id) === target);
          return file ? Response.json(file, { headers: { "Cache-Control": "no-store" } }) : fileError("Supporting file not found.", 404);
        } catch (failure) { return replenishmentCommandFailure(failure); }
      };
      if (p.length === 3) {
        const form = await request.formData().catch(() => null);
        return form ? uploadVoucherFile(p[1], form, "replenishment/requests", backend) : fileError("Send a valid supporting file.", 400);
      }
      const body: unknown = await request.json().catch(() => null);
      return body && typeof body === "object" ? removeVoucherFile(p[1], p[3], body, "replenishment/requests", backend)
        : fileError("Send a valid attachment command.", 400);
    });
  }
  const saveDraft = method === "PUT" && fund && p.length === 3 && p[2] === "draft";
  const submit = method === "POST" && record && p.length === 3 && p[2] === "submit";
  const accrue = method === "POST" && fund && p.length === 3 && p[2] === "accruals";
  if (saveDraft || submit || accrue) {
    return withDirectusPettyCashAccess(request, "replenishment", async ({ context, activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required.", 403);
      let body: unknown;
      try { body = await request.json(); } catch { return fileError("Send a valid JSON document.", 400); }
      try {
        const command = saveDraft ? saveReplenishmentDraft : submit ? submitReplenishment : postPettyCashAccrual;
        return await command(p[1], body, context.actorId, request.signal);
      }
      catch (failure) {
        if (failure instanceof ReportFilterError) return fileError(failure.message, 400);
        return replenishmentCommandFailure(failure);
      }
    });
  }
  return fileError("Unknown replenishment resource or action.", 404);
}
function replenishmentCommandFailure(failure: unknown) {
  if (!(failure instanceof FundCommandError)) throw failure;
  return Response.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID() }, {
    status: failure.status, headers: { "Cache-Control": "no-store" },
  });
}
function printReplenishment(preview: ReplenishmentPreview, document: Parameters<typeof replenishmentPdf>[1]) {
  return new Response(Buffer.from(replenishmentPdf(preview, document)), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${document?.docNo || "Draft"}-replenishment.pdf"`, "Cache-Control": "no-store" },
  });
}
export const GET = forward;
export const POST = forward;
export const PUT = forward;
