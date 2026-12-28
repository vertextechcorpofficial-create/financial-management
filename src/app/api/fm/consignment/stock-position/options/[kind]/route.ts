import { withStockPosition } from "@/modules/financial-management/consignment/stock-position/server/access";
import { getStockPositionOptions } from "@/modules/financial-management/consignment/stock-position/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  return withStockPosition(async () => getStockPositionOptions((await params).kind, new URL(request.url).searchParams));
}
