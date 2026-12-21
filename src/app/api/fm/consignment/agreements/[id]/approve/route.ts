import { withAgreements } from "@/modules/financial-management/consignment/agreements/server/access";
import { approveAgreement } from "@/modules/financial-management/consignment/agreements/server/commands";
import { validId } from "@/modules/financial-management/consignment/agreements/server/directus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withAgreements(async actor =>
    approveAgreement(actor, validId((await params).id), await request.json().catch(() => null)));
}
