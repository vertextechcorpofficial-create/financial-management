import { withAgreements } from "@/modules/financial-management/consignment/agreements/server/access";
import { createAgreement } from "@/modules/financial-management/consignment/agreements/server/commands";
import { listAgreements } from "@/modules/financial-management/consignment/agreements/server/reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withAgreements(actor => listAgreements(new URL(request.url).searchParams, actor));
}

export function POST(request: Request) {
  return withAgreements(async actor => createAgreement(actor, await request.json().catch(() => null)));
}
