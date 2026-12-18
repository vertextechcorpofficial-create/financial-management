import { redirect } from "next/navigation";
import ShipmentsModule from "@/modules/financial-management/consignment/ShipmentsModule";
import { authorizeShipments } from "@/modules/financial-management/consignment/shipments/server/access";
import { ShipmentFailure } from "@/modules/financial-management/consignment/shipments/server/directus";

export default async function Page() {
  try {
    await authorizeShipments();
  } catch (error) {
    if (error instanceof ShipmentFailure && error.status === 401) redirect("/login?next=/fm/consignment/shipments");
    if (error instanceof ShipmentFailure && error.status === 403) redirect("/fm");
    throw error;
  }
  return <ShipmentsModule />;
}
