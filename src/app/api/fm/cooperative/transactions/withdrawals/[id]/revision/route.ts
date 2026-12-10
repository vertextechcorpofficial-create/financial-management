import { getWithdrawalRevision, reviseWithdrawal } from "@/modules/financial-management/cooperative/transactions/withdrawals/server/withdrawals";
import { withLoans } from "../../../../loans/_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  return withLoans(async () => getWithdrawalRevision(Number((await params).id)), "transactions");
}

export async function POST(request: Request, { params }: Context) {
  return withLoans(async actor => reviseWithdrawal(Number((await params).id), await request.json().catch(() => null), actor), "transactions");
}
