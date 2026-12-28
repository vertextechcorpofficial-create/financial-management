import { withShipments } from "@/modules/financial-management/consignment/shipments/server/access";
import { shipmentChoices } from "@/modules/financial-management/consignment/shipments/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  return withShipments(async () => shipmentChoices((await params).kind, new URL(request.url).searchParams));
}
