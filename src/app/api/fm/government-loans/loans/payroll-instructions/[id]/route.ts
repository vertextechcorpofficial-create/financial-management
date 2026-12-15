import { exportPayrollInstructions } from "@/modules/financial-management/government-loans/loans/server/payroll-file-exchange";
import { requestId } from "@/modules/financial-management/government-loans/loans/server/loan-requests";
import { withLoanRequestAccess } from "@/modules/financial-management/government-loans/loans/server/request-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withLoanRequestAccess("loans", async actor => exportPayrollInstructions(
    requestId((await params).id), await request.json().catch(() => null), request.headers.get("Idempotency-Key"), actor,
  ));
}
