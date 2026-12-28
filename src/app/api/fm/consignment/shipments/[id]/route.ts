import { withShipments } from "@/modules/financial-management/consignment/shipments/server/access";
import { updateShipment } from "@/modules/financial-management/consignment/shipments/server/commands";
import { validId } from "@/modules/financial-management/consignment/shipments/server/directus";
import { shipmentDetail } from "@/modules/financial-management/consignment/shipments/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(_request: Request, { params }: Context) {
  return withShipments(async actor => shipmentDetail(validId((await params).id), actor));
}

export function PUT(request: Request, { params }: Context) {
  return withShipments(async actor =>
    updateShipment(actor, validId((await params).id), await request.json().catch(() => null)));
}
