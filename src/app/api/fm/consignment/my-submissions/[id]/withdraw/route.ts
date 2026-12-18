import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { withdrawConsignee } from "@/modules/financial-management/consignment/consignees/server/commands";
import { validId } from "@/modules/financial-management/consignment/consignees/server/directus";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withConsignees(async actor =>
    withdrawConsignee(actor, validId((await params).id), await request.json().catch(() => null)), "submissions");
}
