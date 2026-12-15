import { getApprovalReview } from "@/modules/financial-management/government-loans/loan-approval/server/loan-approvals";
import { requestId } from "@/modules/financial-management/government-loans/loan-approval/server/loan-requests";
import { withLoanRequestAccess } from "@/modules/financial-management/government-loans/loan-approval/server/request-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withLoanRequestAccess("loan-approval", async () => getApprovalReview(requestId((await params).id)));
}
