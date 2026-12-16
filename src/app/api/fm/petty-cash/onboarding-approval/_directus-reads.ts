import { NextRequest, NextResponse } from "next/server";
import { withDirectusPettyCashAccess } from "../_directus-access";

export function withApprovalRead(request: NextRequest, read: (canViewJournal: boolean, actor: number) => unknown | Promise<unknown>) {
  return withDirectusPettyCashAccess(request, "onboarding-approval", ({ canViewJournal, context }) => read(canViewJournal, context.actorId));
}

export function approvalPage(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const page = Number(query.get("page") ?? "1");
  const pageSize = Number(query.get("pageSize") ?? "25");
  if (!Number.isSafeInteger(page) || page < 1 || page > 42_949_672 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) return null;
  return { page, pageSize };
}

export function invalidApprovalRead(message: string) {
  return NextResponse.json({ code: "INVALID_REQUEST", message }, { status: 400, headers: { "Cache-Control": "no-store" } });
}

export function missingApprovalFund() {
  return NextResponse.json({ code: "NOT_FOUND", message: "Petty Cash fund not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
}
