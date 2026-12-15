import { z } from "zod";
import { buildAcknowledgement } from "@/modules/financial-management/government-loans/loans/server/acknowledgement";
import { requestId } from "@/modules/financial-management/government-loans/loans/server/loan-requests";
import { LoanRequestError } from "@/modules/financial-management/government-loans/loans/server/request-input";
import { withLoanRequestAccess } from "@/modules/financial-management/government-loans/loans/server/request-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withLoanRequestAccess("loans", async () => {
    const instruction = z.uuid().safeParse(new URL(request.url).searchParams.get("instructionId"));
    if (!instruction.success) throw new LoanRequestError(400, "Select a valid Payroll instruction.");
    const { filename, bytes } = await buildAcknowledgement(requestId((await context.params).id), instruction.data);
    return new Response(bytes, { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="' + filename + '"',
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  });
}
