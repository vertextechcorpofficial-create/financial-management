import { requireCooperativeWorkspace } from "@/modules/financial-management/cooperative/server/access";
import { LoanError } from "@/modules/financial-management/cooperative/loans/server/loans";
import { WithdrawalError } from "../../../../../modules/financial-management/cooperative/loans/transactions/withdrawals/server/withdrawal-store";
import { SavingsCommandError } from "../../../../../modules/financial-management/cooperative/loans/members/server/savings-commands";

type Access = Extract<Awaited<ReturnType<typeof requireCooperativeWorkspace>>, { ok: true }>;

export async function withLoans(handler: (actor: Access) => Promise<unknown>, workspace: "loans" | "transactions" = "loans") {
  const access = await requireCooperativeWorkspace(workspace);
  let response: Response;
  if (!access.ok) {
    response = Response.json({ message: access.message }, { status: access.status });
  } else {
    try {
      const result = await handler(access);
      response = result instanceof Response ? result : Response.json(result);
    } catch (error) {
      // Feature copies duplicate the error classes, so cross-feature handlers throw
      // same-shaped errors that fail instanceof checks against these imports.
      const shaped = error as { status?: unknown; message?: unknown; code?: unknown; fieldErrors?: unknown };
      const clientError = error instanceof LoanError || error instanceof WithdrawalError || error instanceof SavingsCommandError
        || (typeof shaped?.status === "number" && shaped.status >= 400 && shaped.status < 500 && typeof shaped.message === "string");
      response = clientError
        ? Response.json({ message: String(shaped.message), code: typeof shaped.code === "string" ? shaped.code : undefined,
          fieldErrors: error instanceof SavingsCommandError ? undefined : shaped.fieldErrors }, { status: shaped.status as number })
        : Response.json({ message: `${workspace === "loans" ? "Loans" : "Transactions"} are temporarily unavailable. Please try again.` }, { status: 503 });
    }
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  for (const cookie of access.setCookies) response.headers.append("Set-Cookie", cookie);
  return response;
}
