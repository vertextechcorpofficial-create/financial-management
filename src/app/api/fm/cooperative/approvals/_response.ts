import { requireCooperativeWorkspace } from "@/modules/financial-management/cooperative/server/access";
import { ApprovalError } from "@/modules/financial-management/cooperative/approvals/server/approvals";
import { LoanError } from "../../../../../modules/financial-management/cooperative/approvals/loans/server/loans";
import { MemberError } from "../../../../../modules/financial-management/cooperative/approvals/members/server/member-errors";
import { WithdrawalError } from "../../../../../modules/financial-management/cooperative/approvals/transactions/withdrawals/server/withdrawal-store";
import { SavingsCommandError } from "../../../../../modules/financial-management/cooperative/approvals/members/server/savings-commands";

type Access = Extract<Awaited<ReturnType<typeof requireCooperativeWorkspace>>, { ok: true }>;

export async function withApprovals(handler: (actor: Access) => Promise<unknown>) {
  const access = await requireCooperativeWorkspace("approvals");
  let response: Response;
  if (!access.ok) {
    response = Response.json({ message: access.message }, { status: access.status });
  } else {
    try {
      response = Response.json(await handler(access));
    } catch (error) {
      const shaped = error as { status?: unknown; message?: unknown; code?: unknown; fieldErrors?: unknown };
      const clientError = error instanceof ApprovalError || error instanceof LoanError || error instanceof WithdrawalError || error instanceof SavingsCommandError || error instanceof MemberError
        || (typeof shaped?.status === "number" && shaped.status >= 400 && shaped.status < 500 && typeof shaped.message === "string");
      response = clientError
        ? Response.json({ message: String(shaped.message), code: typeof shaped.code === "string" ? shaped.code : undefined,
          fieldErrors: shaped.fieldErrors && typeof shaped.fieldErrors === "object" ? shaped.fieldErrors : undefined }, { status: shaped.status as number })
        : Response.json({ message: "Approvals are temporarily unavailable. Please try again." }, { status: 503 });
    }
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  for (const cookie of access.setCookies) response.headers.append("Set-Cookie", cookie);
  return response;
}
