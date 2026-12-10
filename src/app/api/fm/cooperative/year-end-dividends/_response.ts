import { requireCooperativeWorkspace } from "@/modules/financial-management/cooperative/server/access";
import { MemberError } from "../../../../../modules/financial-management/cooperative/year-end-dividends/members/server/member-errors";
import { LoanError } from "../../../../../modules/financial-management/cooperative/year-end-dividends/loans/server/loans";
import { SavingsCommandError } from "../../../../../modules/financial-management/cooperative/year-end-dividends/members/server/savings-commands";

type Access = Extract<Awaited<ReturnType<typeof requireCooperativeWorkspace>>, { ok: true }>;

export async function withDividends(run: (actor: Access) => Promise<unknown>) {
  const access = await requireCooperativeWorkspace("year-end-dividends");
  let response: Response;
  if (!access.ok) {
    response = Response.json({ message: access.message }, { status: access.status });
  } else {
    try {
      const result = await run(access);
      response = result instanceof Response ? result : Response.json(result);
    } catch (error) {
      const shaped = error as { status?: unknown; message?: unknown; code?: unknown; field?: unknown; details?: unknown; fieldErrors?: unknown };
      const clientError = error instanceof MemberError || error instanceof LoanError || error instanceof SavingsCommandError
        || (typeof shaped?.status === "number" && shaped.status >= 400 && shaped.status < 500 && typeof shaped.message === "string");
      response = clientError
        ? Response.json({ message: String(shaped.message), code: typeof shaped.code === "string" ? shaped.code : undefined,
          fieldErrors: typeof shaped.field === "string" ? { [shaped.field]: String(shaped.message) } : shaped.fieldErrors, details: shaped.details }, { status: shaped.status as number })
        : Response.json({ message: "Year-end dividend data could not be loaded. Try again." }, { status: 503 });
    }
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  for (const cookie of access.setCookies) response.headers.append("Set-Cookie", cookie);
  return response;
}
