import { bulkApproveLoanRequests } from "@/modules/financial-management/government-loans/loan-approval/server/loan-approvals";
import { withLoanRequestAccess } from "@/modules/financial-management/government-loans/loan-approval/server/request-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withLoanRequestAccess("loan-approval", async actor => bulkApproveLoanRequests(
    await request.json().catch(() => null), request.headers.get("Idempotency-Key"), actor,
  ));
}
