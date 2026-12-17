import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { detail } from "@/modules/financial-management/consignment/consignees/server/reads";
import { validId, write } from "../_write";

type Context = { params: Promise<{ id: string }> };

export function GET(_request: Request, { params }: Context) {
  return withConsignees(async actor => detail(validId((await params).id), actor));
}

export async function PUT(request: Request, { params }: Context) {
  return write(request, (await params).id);
}
