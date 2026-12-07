import { NextRequest } from "next/server";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { readPrintCompany } from "../../_company";
import { fileError, readPrivatePettyCashFile } from "../../disbursement/_files";
import { approvalPdf } from "../_print";
import { voucherApprovalDecision, voucherApprovalFunds, voucherWorkflow } from "@/modules/financial-management/petty-cash/server/voucher-reads";
import { FundCommandError } from "@/modules/financial-management/petty-cash/server/fund-commands";
import { voucherApprovalQueue } from "@/modules/financial-management/petty-cash/server/voucher-queues";
import { decideVoucher } from "@/modules/financial-management/petty-cash/server/voucher-decision-command";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
const id = (value: string) => /^[1-9]\d{0,17}$/.test(value);
function decisionFailure(failure: unknown) {
  if (!(failure instanceof FundCommandError)) throw failure;
  return Response.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID() }, {
    status: failure.status, headers: { "Cache-Control": "no-store" },
  });
}
async function forward(request: NextRequest, { params }: Context) {
  const { resource: p } = await params, method = request.method;
  const record = ["requests", "decisions"].includes(p[0]) && id(p[1] || "");
  const funds = p.length === 1 && p[0] === "funds";
  const queue = p.length === 1 && p[0] === "requests";
  const print = record && p.length === 3 && p[2] === "print";
  const attachment = record && p.length === 4 && p[2] === "attachments" && id(p[3]);
  if (method === "GET" && (funds || queue || record && p.length === 2 || print || attachment)) {
    return withDirectusPettyCashAccess(request, "disbursement-approval", async ({ activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required to review vouchers.", 403);
      try {
        if (funds) return await voucherApprovalFunds(request.signal);
        if (queue) return await voucherApprovalQueue(request.nextUrl.searchParams, request.signal);
        const data = await (p[0] === "decisions" ? voucherApprovalDecision(p[1], request.signal) : voucherWorkflow(p[1], true, request.signal));
        if (!data) return fileError(p[0] === "decisions" ? "Voucher decision not found." : "Voucher not found.", 404);
        if (p.length === 2) return data;
        const decision = "before" in data ? data : undefined, value = "before" in data ? data.before : data;
        if (attachment) {
          const target = value.proposed ?? value.effective;
          const file = target.attachments.find(item => String(item.id) === p[3] && item.state === "READY");
          return file ? readPrivatePettyCashFile(file, request.nextUrl.searchParams.get("view") === "preview")
            : fileError("This file is not part of the reviewed revision.", 404);
        }
        const company = await readPrintCompany({ fundId: value.voucher.fundId });
        if (company instanceof Response) return company;
        const bytes = approvalPdf({ ...value, company }, decision);
        return new Response(Buffer.from(bytes), { headers: {
          "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${value.voucher.docNo.replace(/[^a-zA-Z0-9_-]/g, "_")}-approval${decision ? `-${decision.eventId}` : ""}.pdf"`,
          "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        } });
      } catch (failure) { return decisionFailure(failure); }
    });
  }
  const validWrite = method === "POST" && p[0] === "requests" && id(p[1] || "") && p.length === 3 && ["approve", "reject"].includes(p[2]);
  if (!validWrite) return fileError("Unknown voucher approval resource or action.", 404);
  return withDirectusPettyCashAccess(request, "disbursement-approval", async ({ context, activePersonnel }) => {
    if (!activePersonnel) return fileError("Active personnel status is required to review vouchers.", 403);
    let body: unknown;
    try { body = await request.json(); } catch { return fileError("Send a valid JSON decision.", 400); }
    try { return await decideVoucher(p[1], p[2] === "approve" ? "approve" : "reject", body, context.actorId, request.signal); }
    catch (failure) { return decisionFailure(failure); }
  });
}
export const GET = forward;
export const POST = forward;
