import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { register } from "@/modules/financial-management/consignment/consignees/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withConsignees(actor => register(new URL(request.url).searchParams, actor, "submissions"), "submissions");
}
