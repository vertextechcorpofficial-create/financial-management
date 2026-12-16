import { requireCooperativeWorkspace } from "@/modules/financial-management/cooperative/server/access";
import { ClearanceError } from "@/modules/financial-management/cooperative/exit-clearance/server/clearance-store";
import { LoanError } from "../../../../../modules/financial-management/cooperative/exit-clearance/loans/server/loans";
import { SavingsCommandError } from "../../../../../modules/financial-management/cooperative/exit-clearance/members/server/savings-commands";

type Actor = Extract<Awaited<ReturnType<typeof requireCooperativeWorkspace>>, { ok: true }>;

export async function withClearance(run: (actor: Actor) => Promise<unknown>, workspace: "exit-clearance" | "transactions" = "exit-clearance") {
  const access = await requireCooperativeWorkspace(workspace);
  let response: Response;
  if (!access.ok) {
    response = Response.json({ message: access.message }, { status: access.status });
  } else {
    try {
      response = Response.json(await run(access));
    } catch (error) {
      const shaped = error as { status?: unknown; message?: unknown; code?: unknown; fieldErrors?: unknown };
      const clientError = error instanceof ClearanceError || error instanceof LoanError || error instanceof SavingsCommandError
        || (typeof shaped?.status === "number" && shaped.status >= 400 && shaped.status < 500 && typeof shaped.message === "string");
      response = clientError
        ? Response.json({
          message: String(shaped.message), code: typeof shaped.code === "string" ? shaped.code : undefined,
          fieldErrors: error instanceof SavingsCommandError ? undefined : shaped.fieldErrors,
          preview: (shaped as { preview?: unknown }).preview,
        }, { status: shaped.status as number })
        : Response.json({ message: "Exit clearance is temporarily unavailable. Try again." }, { status: 503 });
    }
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  for (const cookie of access.setCookies) response.headers.append("Set-Cookie", cookie);
  return response;
}
