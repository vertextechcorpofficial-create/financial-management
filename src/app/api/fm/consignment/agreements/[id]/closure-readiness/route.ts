import { withAgreements } from "@/modules/financial-management/consignment/agreements/server/access";
import { agreementClosureReadiness } from "@/modules/financial-management/consignment/agreements/server/closure";
import { validId } from "@/modules/financial-management/consignment/agreements/server/directus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withAgreements(async () => agreementClosureReadiness(validId((await params).id)));
}
