import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { register } from "@/modules/financial-management/consignment/consignees/server/reads";
import { createDraft } from "@/modules/financial-management/consignment/consignees/server/creation";

export function GET(request: Request) {
  return withConsignees(actor => register(new URL(request.url).searchParams, actor));
}

export function POST(request: Request) {
  return withConsignees(async actor => createDraft(actor, await request.json().catch(() => null)));
}
