import { NextRequest, NextResponse } from "next/server";
import { FundCommandError } from "@/modules/financial-management/petty-cash/server/fund-commands";
import { pettyCashMasterRegister, pettyCashMasterSummary } from "@/modules/financial-management/petty-cash/server/fund-position-report";
import { pettyCashMasterFundRecord } from "@/modules/financial-management/petty-cash/server/master-fund-record";
import { FundChangeSubmissionValidation, submitPettyCashFundChange } from "@/modules/financial-management/petty-cash/server/fund-change-submission";
import type { MasterFundRecord } from "@/modules/financial-management/petty-cash/master-types";
import { onboardingLookup } from "@/modules/financial-management/petty-cash/server/onboarding-lookups";
import { withDirectusPettyCashAccess } from "../../_directus-access";
import { readPrintCompany } from "../../_company";
import { fundRecordPdf, masterListPdf } from "../_print";
import { forwardMaster } from "../_routes";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
async function forward(request: NextRequest, context: Context) { return forwardMaster(request, "master-list", (await context.params).resource); }
export async function GET(request: NextRequest, context: Context) {
  const { resource } = await context.params;
  if (resource.length === 3 && resource[0] === "funds" && /^[1-9]\d{0,17}$/.test(resource[1]) && ["record", "print"].includes(resource[2])) {
    return withDirectusPettyCashAccess(request, "master-list", async ({ activePersonnel, canViewJournal }) => {
      if (!activePersonnel) return NextResponse.json({ code: "ACCESS_DENIED", message: "Active personnel status is required." }, {
        status: 403, headers: { "Cache-Control": "no-store" },
      });
      const id = Number(resource[1]);
      const data = Number.isSafeInteger(id) ? await pettyCashMasterFundRecord(id, canViewJournal, request.signal) : null;
      if (!data) return NextResponse.json({ code: "NOT_FOUND", message: "Petty Cash fund not found." }, {
        status: 404, headers: { "Cache-Control": "no-store" },
      });
      if (resource[2] === "record") return data;
      const company = await readPrintCompany({ fundId: id });
      if (company instanceof Response) return company;
      return new NextResponse(Buffer.from(fundRecordPdf({ ...data, company } as MasterFundRecord)), { headers: {
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="petty-cash-funds-${id}-print.pdf"`,
      } });
    });
  }
  const [mode] = resource;
  if (resource.length !== 1 || !["summary", "register", "print-list", "print", "people"].includes(mode))
    return forwardMaster(request, "master-list", resource);
  return withDirectusPettyCashAccess(request, "master-list", async ({ context: actor, activePersonnel }) => {
    if (!activePersonnel) return NextResponse.json({ code: "ACCESS_DENIED", message: "Active personnel status is required." }, {
      status: 403, headers: { "Cache-Control": "no-store" },
    });
    try {
      if (mode === "summary") return await pettyCashMasterSummary(request.signal);
      if (mode !== "people") {
        const { items, total, page, pageSize, status, search, asOf } =
          await pettyCashMasterRegister(request.nextUrl.searchParams, mode !== "register", request.signal);
        if (mode === "register") return { items, total, page, pageSize };
        const printable = { funds: items, company: {}, asOf, preparedBy: actor.actorName, status, search };
        if (mode === "print-list") return printable;
        const company = await readPrintCompany({ allowDefault: true });
        if (company instanceof Response) return company;
        const bytes = masterListPdf({ ...printable, company });
        return new NextResponse(Buffer.from(bytes), { headers: {
          "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Type": "application/pdf",
          "Content-Disposition": 'inline; filename="petty-cash-print.pdf"',
        } });
      }
      const filters = new URLSearchParams();
      for (const key of ["search", "page", "pageSize"]) {
        const value = request.nextUrl.searchParams.get(key);
        if (value !== null) filters.set(key, value);
      }
      return await onboardingLookup("personnel", filters, request.signal);
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return NextResponse.json({ code: failure.code, message: failure.message }, {
        status: failure.status, headers: { "Cache-Control": "no-store" },
      });
    }
  });
}
export async function POST(request: NextRequest, context: Context) {
  const { resource } = await context.params;
  if (resource.length !== 3 || resource[0] !== "funds" || resource[2] !== "changes" || !/^[1-9]\d{0,17}$/.test(resource[1]))
    return forward(request, context);
  const id = Number(resource[1]), headers = { "Cache-Control": "no-store" };
  return withDirectusPettyCashAccess(request, "master-list", async ({ context: actor, activePersonnel }) => {
    if (!activePersonnel) return NextResponse.json({ code: "ACCESS_DENIED", message: "Active personnel status is required." }, { status: 403, headers });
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
