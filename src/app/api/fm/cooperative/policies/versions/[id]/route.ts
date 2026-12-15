import { getPolicyVersion, PolicyError } from "@/modules/financial-management/cooperative/policies/server/policies";
import { withPolicies } from "../../_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withPolicies(async () => {
    const versionId = Number((await params).id);
    if (!Number.isSafeInteger(versionId) || versionId < 1) {
      throw new PolicyError(400, "Choose a valid policy version.");
    }
    return getPolicyVersion(versionId);
  });
}
