import { withPolicies } from "@/modules/financial-management/consignment/policies/server/access";
import { policyHistory } from "@/modules/financial-management/consignment/policies/server/policy-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withPolicies(() => policyHistory(new URL(request.url).searchParams));
}
