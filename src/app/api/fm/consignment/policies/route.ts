import { withPolicies } from "@/modules/financial-management/consignment/policies/server/access";
import { savePolicy } from "@/modules/financial-management/consignment/policies/server/policy-save";
import { readPolicy } from "@/modules/financial-management/consignment/policies/server/policy-read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return withPolicies(() => readPolicy());
}

export function PUT(request: Request) {
  return withPolicies(async actor => savePolicy(await request.json().catch(() => null), actor));
}
