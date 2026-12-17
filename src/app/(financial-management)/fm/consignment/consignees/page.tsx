import { redirect } from "next/navigation";
import ConsigneesModule from "@/modules/financial-management/consignment/consignees/ConsigneesModule";
import { authorizeConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { ConsigneeFailure } from "@/modules/financial-management/consignment/consignees/server/directus";

export default async function Page() {
  try {
    await authorizeConsignees();
  } catch (error) {
    if (error instanceof ConsigneeFailure && error.status === 401) redirect("/login?next=/fm/consignment/consignees");
    if (error instanceof ConsigneeFailure && error.status === 403) redirect("/fm");
    throw error;
  }
  return <ConsigneesModule />;
}
