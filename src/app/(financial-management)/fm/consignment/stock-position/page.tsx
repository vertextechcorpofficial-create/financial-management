import { redirect } from "next/navigation";
import StockPositionModule from "@/modules/financial-management/consignment/StockPositionModule";
import { authorizeStockPosition } from "@/modules/financial-management/consignment/stock-position/server/access";
import { StockPositionFailure } from "@/modules/financial-management/consignment/stock-position/server/directus";

export default async function Page() {
  try {
    await authorizeStockPosition();
  } catch (error) {
    if (error instanceof StockPositionFailure && error.status === 401) redirect("/login?next=/fm/consignment/stock-position");
    if (error instanceof StockPositionFailure && error.status === 403) redirect("/fm");
    throw error;
  }
  return <StockPositionModule />;
}
