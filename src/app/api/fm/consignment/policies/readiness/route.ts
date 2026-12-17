import { withPolicies } from "@/modules/financial-management/consignment/policies/server/access";
import { readPolicy } from "@/modules/financial-management/consignment/policies/server/policy-read";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return withPolicies(async () => (await readPolicy()).readiness);
}
