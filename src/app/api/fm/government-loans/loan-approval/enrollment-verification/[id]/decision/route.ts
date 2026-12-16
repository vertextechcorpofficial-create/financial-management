import { requestId } from "@/modules/financial-management/government-loans/loan-approval/server/loan-requests";
import { decideEnrollmentVerification } from "@/modules/financial-management/government-loans/loan-approval/server/loan-verification";
import { withLoanRequestAccess } from "@/modules/financial-management/government-loans/loan-approval/server/request-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withLoanRequestAccess("loan-approval", async actor => decideEnrollmentVerification(
    requestId((await params).id), await request.json().catch(() => null), request.headers.get("Idempotency-Key"), actor,
  ));
}
