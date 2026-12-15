import { requestId } from "@/modules/financial-management/government-loans/loan-approval/server/loan-requests";
import { getEnrollmentVerification } from "@/modules/financial-management/government-loans/loan-approval/server/loan-verification";
import { withLoanRequestAccess } from "@/modules/financial-management/government-loans/loan-approval/server/request-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withLoanRequestAccess("loan-approval", async () => getEnrollmentVerification(requestId((await params).id)));
}
