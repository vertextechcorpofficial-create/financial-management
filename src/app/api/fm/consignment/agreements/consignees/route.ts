import { withAgreements } from "@/modules/financial-management/consignment/agreements/server/access";
import { listAgreementConsignees } from "@/modules/financial-management/consignment/agreements/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withAgreements(() => listAgreementConsignees(new URL(request.url).searchParams));
}
