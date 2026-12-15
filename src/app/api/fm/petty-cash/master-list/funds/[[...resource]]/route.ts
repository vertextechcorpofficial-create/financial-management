import { NextRequest, NextResponse } from "next/server";
import { FundCommandError } from "@/modules/financial-management/petty-cash/master-list/server/fund-commands";
import { pettyCashMasterFundRecord } from "@/modules/financial-management/petty-cash/master-list/server/master-fund-record";
import { FundChangeSubmissionValidation, submitPettyCashFundChange } from "@/modules/financial-management/petty-cash/master-list/server/fund-change-submission";
import type { MasterFundRecord } from "@/modules/financial-management/petty-cash/master-list/master-types";
import { withDirectusPettyCashAccess } from "../../../_directus-access";
import { readPrintCompany } from "../../../_company";
import { fundRecordPdf } from "../../_print";
import { readMasterFunds } from "../../_routes";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource?: string[] }> };
const headers = { "Cache-Control": "no-store" };
async function forward(request: NextRequest, context: Context) {
  const { resource = [] } = await context.params;
  const validId = resource.length > 0 && /^[1-9]\d{0,17}$/.test(resource[0]);
  // Existing master-list catch-all shapes under funds/{id}/... (this route shadows them).
  if (resource.length === 2 && validId && ["record", "print"].includes(resource[1])) {
    if (request.method !== "GET") return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Petty Cash resource." }, { status: 404, headers });
    return withDirectusPettyCashAccess(request, "master-list", async ({ canViewJournal }) => {
      const id = Number(resource[0]);
      const data = Number.isSafeInteger(id) ? await pettyCashMasterFundRecord(id, canViewJournal, request.signal) : null;
      if (!data) return NextResponse.json({ code: "NOT_FOUND", message: "Petty Cash fund not found." }, { status: 404, headers });
      if (resource[1] === "record") return data;
      const company = await readPrintCompany({ fundId: id });
      if (company instanceof Response) return company;
      return new NextResponse(Buffer.from(fundRecordPdf({ ...data, company } as MasterFundRecord)), { headers: {
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="petty-cash-funds-${id}-print.pdf"`,
      } });
    });
  }
  if (resource.length === 2 && validId && resource[1] === "changes") {
    if (request.method !== "POST") return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Petty Cash resource." }, { status: 404, headers });
    const id = Number(resource[0]);
    return withDirectusPettyCashAccess(request, "master-list", async ({ context: actor }) => {
      if (!Number.isSafeInteger(id)) return NextResponse.json({ code: "NOT_FOUND", message: "Petty Cash fund not found." }, { status: 404, headers });
      let body: unknown;
      try { body = await request.json(); }
      catch { return NextResponse.json({ code: "INVALID_REQUEST", message: "Send a valid JSON document." }, { status: 400, headers }); }
      try {
        return await submitPettyCashFundChange(id, body, actor.actorId, request.signal);
      } catch (failure) {
        if (!(failure instanceof FundCommandError)) throw failure;
        return NextResponse.json({ code: failure.code, message: failure.message,
          ...(failure instanceof FundChangeSubmissionValidation ? { fieldErrors: failure.fieldErrors } : {}),
        }, { status: failure.status, headers });
      }
    });
  }
  const valid = resource.length === 0 || validId && resource.length === 1;
  if (!valid) return NextResponse.json({ code: "NOT_FOUND", message: "Unknown fund resource." }, { status: 404, headers });
  const action = resource.length === 2;
  if (request.method === "GET" ? action : request.method !== "POST" || !action) return NextResponse.json({ message: "This action is unavailable." }, { status: 405, headers });
  return readMasterFunds(request, resource[0]);
}
export const GET = forward;
export const POST = forward;
