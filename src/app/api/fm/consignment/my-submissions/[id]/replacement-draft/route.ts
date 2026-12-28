import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { createReplacementDraft } from "@/modules/financial-management/consignment/consignees/server/commands";
import { validId } from "@/modules/financial-management/consignment/consignees/server/directus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withConsignees(async actor =>
    createReplacementDraft(actor, validId((await params).id), await request.json().catch(() => null)), "submissions");
}
