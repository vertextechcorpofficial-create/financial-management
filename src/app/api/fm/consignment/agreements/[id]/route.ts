import { withAgreements } from "@/modules/financial-management/consignment/agreements/server/access";
import { updateAgreement } from "@/modules/financial-management/consignment/agreements/server/commands";
import { validId } from "@/modules/financial-management/consignment/agreements/server/directus";
import { agreementDetail } from "@/modules/financial-management/consignment/agreements/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(_request: Request, { params }: Context) {
  return withAgreements(async actor => agreementDetail(validId((await params).id), actor));
}

export function PUT(request: Request, { params }: Context) {
  return withAgreements(async actor =>
    updateAgreement(actor, validId((await params).id), await request.json().catch(() => null)));
}
