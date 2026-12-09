import { NextRequest } from "next/server";
import { fileError, readPrivatePettyCashFile, removeVoucherFile, uploadVoucherFile } from "../_files";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { disbursementFunds, readyVoucherAttachment, savedVoucher, voucherDraftPage, voucherWorkflow } from "@/modules/financial-management/petty-cash/server/voucher-reads";
import { voucherLookup } from "@/modules/financial-management/petty-cash/server/voucher-lookups";
import { runVoucherFileCommand, voucherFileMetadata } from "@/modules/financial-management/petty-cash/server/voucher-file-command";
import { previewVoucher, VoucherValidationError } from "@/modules/financial-management/petty-cash/server/voucher-preview";
import { discardVoucher } from "@/modules/financial-management/petty-cash/server/voucher-discard";
import { saveVoucherDraft } from "@/modules/financial-management/petty-cash/server/voucher-draft";
import { voucherPrintList, voucherRegister } from "@/modules/financial-management/petty-cash/server/voucher-queues";
import { decideVoucher, type VoucherAction } from "@/modules/financial-management/petty-cash/server/voucher-decision-command";
import { FundCommandError } from "@/modules/financial-management/petty-cash/server/fund-commands";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
const id = (value: string) => /^[1-9]\d{0,17}$/.test(value);
function commandFailure(failure: unknown) {
  if (!(failure instanceof FundCommandError)) throw failure;
  return Response.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID(),
    ...(failure instanceof VoucherValidationError ? { fieldErrors: failure.fieldErrors } : {}),
  }, {
    status: failure.status, headers: { "Cache-Control": "no-store" },
  });
}
async function forward(request: NextRequest, { params }: Context) {
  const { resource: parts } = await params, method = request.method;
  const voucher = parts[0] === "vouchers" && id(parts[1] || "");
  const collection = parts.length === 1 && ["funds", "vouchers"].includes(parts[0]);
  const lookup = parts.length === 2 && parts[0] === "lookups" && ["payees", "accounts", "tax-rules"].includes(parts[1]);
  const workflow = voucher && parts.length === 3 && parts[2] === "workflow";
  const list = parts.length === 1 && ["register", "approvals", "print-list"].includes(parts[0]);
  if (method === "GET" && (collection || lookup || workflow || list || voucher && (parts.length === 2 || parts.length === 4 && parts[2] === "attachments" && id(parts[3])))) {
    const workspace = list && parts[0] === "approvals" ? "disbursement-approval" : "disbursement";
    return withDirectusPettyCashAccess(request, workspace, async ({ context, activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required to access voucher drafts.", 403);
      try {
        if (parts[0] === "funds") return await disbursementFunds(request.signal);
        if (collection) return await voucherDraftPage(request.nextUrl.searchParams, request.signal);
        if (lookup) return await voucherLookup(parts[1], request.nextUrl.searchParams, request.signal);
        if (list) return parts[0] === "print-list" ? await voucherPrintList(request.nextUrl.searchParams, context.actorName, request.signal)
          : await voucherRegister(request.nextUrl.searchParams, parts[0] === "approvals", request.signal);
        if (workflow) return await voucherWorkflow(parts[1], false, request.signal) ?? fileError("Voucher draft not found.", 404);
        if (parts.length === 2) return await savedVoucher(parts[1], request.signal) ?? fileError("Voucher draft not found.", 404);
        const file = await readyVoucherAttachment(parts[1], parts[3], request.signal);
        return file ? readPrivatePettyCashFile(file, request.nextUrl.searchParams.get("view") === "preview") : fileError("Supporting file not found.", 404);
      } catch (failure) { return commandFailure(failure); }
    });
  }
  if (voucher && parts[2] === "attachments") {
    if (method !== "POST" || !(parts.length === 3 || parts.length === 5 && id(parts[3]) && parts[4] === "remove"))
      return fileError("This attachment action is unavailable.", 404);
    return withDirectusPettyCashAccess(request, "disbursement", async ({ context, activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required to change voucher attachments.", 403);
      const backend = async (path: string, init?: RequestInit) => {
        const [, , , , target, action] = path.split("/");
        try {
          const input = JSON.parse(String(init?.body ?? "null"));
          const file = target === "reserve" ? await runVoucherFileCommand(parts[1], null, "reserve", input, context.actorId, request.signal)
            : action === "complete" || action === "remove" ? await runVoucherFileCommand(parts[1], target, action, input, context.actorId, request.signal)
            : await voucherFileMetadata(parts[1], target, request.signal);
          return file ? Response.json(file, { headers: { "Cache-Control": "no-store" } }) : fileError("Supporting file not found.", 404);
        } catch (failure) { return commandFailure(failure); }
      };
      if (parts.length === 3) {
        const form = await request.formData().catch(() => null);
        return form ? uploadVoucherFile(parts[1], form, "disbursement/vouchers", backend) : fileError("Send a valid supporting file.", 400);
      }
      const body: unknown = await request.json().catch(() => null);
      return body && typeof body === "object" ? removeVoucherFile(parts[1], parts[3], body, "disbursement/vouchers", backend)
        : fileError("Send a valid attachment command.", 400);
    });
  }
  const preview = parts.length === 2 && parts[0] === "vouchers" && parts[1] === "preview";
  const discard = voucher && parts.length === 3 && parts[2] === "discard";
  const createDraft = method === "POST" && parts.length === 2 && parts[0] === "vouchers" && parts[1] === "drafts";
  const updateDraft = method === "PUT" && voucher && parts.length === 3 && parts[2] === "draft";
  if (method === "POST" && (preview || discard) || createDraft || updateDraft) {
    return withDirectusPettyCashAccess(request, "disbursement", async ({ context, activePersonnel }) => {
      if (!activePersonnel) return fileError("Active personnel status is required to prepare a voucher.", 403);
      let input: unknown;
      try { input = await request.json(); } catch { return fileError("Send a valid JSON document.", 400); }
      try {
        if (discard) return await discardVoucher(parts[1], input, context.actorId, request.signal);
        if (preview) return await previewVoucher(input, request.signal);
        return await saveVoucherDraft(updateDraft ? parts[1] : null, input, context.actorId, request.signal);
      }
      catch (failure) { return commandFailure(failure); }
    });
  }
  const validWrite = method === "POST" && voucher && parts.length === 3 && ["finalize", "approve", "reject", "void"].includes(parts[2]);
  if (!validWrite) return fileError("Unknown voucher resource or action.", 404);
  const action = parts[2] as VoucherAction;
  const workspace = action === "approve" || action === "reject" ? "disbursement-approval" : "disbursement";
  return withDirectusPettyCashAccess(request, workspace, async ({ context, activePersonnel }) => {
    if (!activePersonnel) return fileError("Active personnel status is required to change a voucher.", 403);
    let body: unknown;
    try { body = await request.json(); } catch { return fileError("Send a valid JSON document.", 400); }
    try { return await decideVoucher(parts[1], action, body, context.actorId, request.signal); }
    catch (failure) { return commandFailure(failure); }
  });
}
export const GET = forward;
export const POST = forward;
export const PUT = forward;
