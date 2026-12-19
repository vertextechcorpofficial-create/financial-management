import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { editDraft } from "@/modules/financial-management/consignment/consignees/server/commands";
import { validId } from "@/modules/financial-management/consignment/consignees/server/directus";
import { detail } from "@/modules/financial-management/consignment/consignees/server/reads";

type Context = { params: Promise<{ id: string }> };

export function GET(_request: Request, { params }: Context) {
  return withConsignees(async actor => detail(validId((await params).id), actor));
}

export function PUT(request: Request, { params }: Context) {
  return withConsignees(async actor =>
    editDraft(actor, validId((await params).id), await request.json().catch(() => null)));
}
