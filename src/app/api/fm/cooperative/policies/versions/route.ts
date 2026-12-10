import { getPolicyVersions } from "@/modules/financial-management/cooperative/policies/server/policies";
import { withPolicies } from "../_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return withPolicies(() => getPolicyVersions());
}
