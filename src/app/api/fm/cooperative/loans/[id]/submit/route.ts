import { submitLoanDraft } from "@/modules/financial-management/cooperative/loans/server/loan-submit";
import { withLoans } from "../../_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Context) {
  return withLoans(async actor => submitLoanDraft(Number((await params).id), actor));
}
