import { NextRequest } from "next/server";
import { approvalQueue } from "../../../../../../modules/financial-management/petty-cash/onboarding-approval/server/fund-approval-reads";
import { approvalPage, invalidApprovalRead, withApprovalRead } from "../_directus-reads";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function validDate(date: string) {
  if (!date) return true;
  const parsed = new Date(date);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}
export async function GET(request: NextRequest) {
  return withApprovalRead(request, () => {
    const query = request.nextUrl.searchParams;
    const queue = query.get("queue") ?? "pending";
    const pagination = approvalPage(request);
    const search = query.get("search")?.trim() ?? "";
    const type = query.get("type")?.trim().toUpperCase() || "ALL";
    const status = query.get("status")?.trim().toUpperCase() || "ALL";
    const dateField = query.get("dateField")?.trim().toLowerCase() || (queue === "pending" ? "requested" : "decided");
    const dateFrom = query.get("dateFrom") ?? "";
    const dateTo = query.get("dateTo") ?? "";
    if (!pagination || (queue !== "pending" && queue !== "decided") || search.length > 200)
      return invalidApprovalRead("Invalid approval queue page or search.");
    if (!["ALL", "NEW", "INCREASE", "DECREASE", "CUSTODIAN", "CLOSE"].includes(type) || !["ALL", "APPROVED", "REJECTED"].includes(status))
      return invalidApprovalRead("Choose a valid request type and decision status.");
    if ((dateField !== "requested" && dateField !== "decided") || (queue === "pending" && (status !== "ALL" || dateField === "decided")))
      return invalidApprovalRead("Decision date and status filters are available only for decided requests.");
    if (!validDate(dateFrom) || !validDate(dateTo) || (dateFrom && dateTo && dateFrom > dateTo))
      return invalidApprovalRead("Enter a valid approval date range.");
    return approvalQueue({ ...pagination, queue, search, type, status, dateField, dateFrom, dateTo }, request.signal);
  });
}
