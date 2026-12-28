import { withShipments } from "@/modules/financial-management/consignment/shipments/server/access";
import { previewShipment } from "@/modules/financial-management/consignment/shipments/server/preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withShipments(async () => previewShipment(await request.json().catch(() => null)));
}
