import { withPolicies } from "@/modules/financial-management/consignment/policies/server/access";
import { policyChoices } from "@/modules/financial-management/consignment/policies/server/policy-choices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  return withPolicies(async () => policyChoices((await params).kind, new URL(request.url).searchParams));
}
