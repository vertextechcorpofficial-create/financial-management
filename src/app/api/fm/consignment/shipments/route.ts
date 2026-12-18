import { withShipments } from "@/modules/financial-management/consignment/shipments/server/access";
import { createShipment } from "@/modules/financial-management/consignment/shipments/server/commands";
import { listShipments } from "@/modules/financial-management/consignment/shipments/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withShipments(actor => listShipments(new URL(request.url).searchParams, actor));
}

export function POST(request: Request) {
  return withShipments(async actor => createShipment(actor, await request.json().catch(() => null)));
}
