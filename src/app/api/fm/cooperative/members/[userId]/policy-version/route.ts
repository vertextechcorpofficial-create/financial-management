import { assignMemberPolicyVersion } from "@/modules/financial-management/cooperative/members/server/member-policy";
import { memberRouteId, missingMemberId, withMembers } from "../../_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const userId = memberRouteId((await params).userId);
  if (!userId) return missingMemberId();
  return withMembers(async actor =>
    Response.json(await assignMemberPolicyVersion(userId, await request.json().catch(() => null), actor)));
}
