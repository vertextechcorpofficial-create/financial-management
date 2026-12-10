import { declineLoanEnrollment } from "@/modules/financial-management/government-loans/loan-applications/server/loan-enrollment";
import { requestId } from "@/modules/financial-management/government-loans/loan-applications/server/loan-requests";
import { withRequestAccess } from "../../../requests/_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withRequestAccess(async actor => declineLoanEnrollment(
    requestId((await params).id), await request.json().catch(() => null), request.headers.get("Idempotency-Key"), actor,
  ));
}
