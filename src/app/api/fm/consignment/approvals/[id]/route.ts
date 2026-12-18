import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { validId } from "@/modules/financial-management/consignment/consignees/server/directus";
import { detail } from "@/modules/financial-management/consignment/consignees/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(_request: Request, { params }: Context) {
  return withConsignees(async actor => detail(validId((await params).id), actor, "approvals"), "approvals");
}
