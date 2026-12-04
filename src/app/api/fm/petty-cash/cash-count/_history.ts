import { NextRequest, NextResponse } from "next/server";
import { cashCountApprovalQueue, cashCountDetail, cashCountHistory } from "@/modules/financial-management/petty-cash/server/cash-count-history";
import { cashCountPeople } from "@/modules/financial-management/petty-cash/server/cash-count-people";
import { pettyCashCompany } from "@/modules/financial-management/petty-cash/server/company-identity";
import { logoDataUrl } from "../_company";
import { withDirectusPettyCashAccess } from "../_directus-access";
import { cashCountPdf } from "../master-list/_print";

function error(status: number, code: string, message: string) {
  return NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export function readCashCountHistory(request: NextRequest, workspace: "cash-count" | "replenishment-approval" = "cash-count") {
  return withDirectusPettyCashAccess(request, workspace, ({ activePersonnel }) => {
    if (!activePersonnel) return error(403, "ACCESS_DENIED", "Active personnel status is required.");
    const query = request.nextUrl.searchParams;
    const page = Number(query.get("page") ?? "1");
    const size = Number(query.get("pageSize") ?? "25");
    const input = query.get("fundId");
    const fund = input === null ? null : Number(input);
    const queue = query.get("queue") ?? "pending";
    const search = query.get("search")?.trim() ?? "";
    if (!Number.isSafeInteger(page) || page < 1 || page > 42_949_672
      || !Number.isInteger(size) || size < 1 || size > 50
      || (input !== null && (!/^[1-9]\d*$/.test(input) || !Number.isSafeInteger(fund)))) {
      return error(400, "INVALID_REQUEST", "Invalid count fund or page.");
    }
    if (workspace === "cash-count") return cashCountHistory(fund, page, size, request.signal);
    if (queue !== "pending" && queue !== "history" || search.length > 200)
      return error(400, "INVALID_REQUEST", "Invalid count queue or search.");
    return cashCountApprovalQueue(queue, search, fund, page, size, request.signal);
  });
}

export function readCashCountPeople(request: NextRequest, approvers: boolean) {
  return withDirectusPettyCashAccess(request, "cash-count", ({ activePersonnel }) => {
    if (!activePersonnel) return error(403, "ACCESS_DENIED", "Active personnel status is required.");
    const params = request.nextUrl.searchParams;
    const page = Number(params.get("page") ?? "1");
    const pageSize = Number(params.get("pageSize") ?? "25");
    const search = params.get("search")?.trim() ?? "";
    if (!Number.isSafeInteger(page) || page < 1 || page > 42_949_672
      || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50 || search.length > 200) {
      return error(400, "INVALID_REQUEST", "Invalid personnel search or page.");
    }
    return cashCountPeople(approvers, search, page, pageSize, request.signal);
  });
}

export function readSavedCashCount(request: NextRequest, rawId: string, print: boolean,
  workspace: "cash-count" | "replenishment-approval" | "master-list" = "cash-count") {
  return withDirectusPettyCashAccess(request, workspace, async ({ activePersonnel }) => {
    if (!activePersonnel) return error(403, "ACCESS_DENIED", "Active personnel status is required.");
    const id = Number(rawId);
    if (!Number.isSafeInteger(id)) return error(404, "NOT_FOUND", "Cash count not found.");
    const count = await cashCountDetail(id, request.signal);
    if (!count) return error(404, "NOT_FOUND", "Cash count not found.");
    const company = await pettyCashCompany({ fundId: count.fundId }, request.signal);
    if (!print) {
      const savedCompany = count.snapshot as typeof count.snapshot & { company?: Record<string, string> };
      return { count, company: company.company ?? savedCompany.company ?? {} };
    }
    if (!company.company) return error(409, "CONFLICT", company.message);
    const logo = await logoDataUrl(company.company.logo ?? "");
    if (logo) company.company.logoDataUrl = logo;
    const pdf = cashCountPdf({ count, company: company.company });
    return new NextResponse(Buffer.from(pdf), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": workspace === "replenishment-approval"
        ? `inline; filename="cash-count-${id}.pdf"` : `inline; filename="petty-cash-counts-${id}-print.pdf"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  });
}
