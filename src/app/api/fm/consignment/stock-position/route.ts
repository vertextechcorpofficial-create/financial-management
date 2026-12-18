import { withStockPosition } from "@/modules/financial-management/consignment/stock-position/server/access";
import { getStockPosition } from "@/modules/financial-management/consignment/stock-position/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withStockPosition(() => getStockPosition(new URL(request.url).searchParams));
}
