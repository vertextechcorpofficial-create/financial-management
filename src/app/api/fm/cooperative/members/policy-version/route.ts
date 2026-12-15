import { assignMemberPolicyVersions } from "@/modules/financial-management/cooperative/members/server/member-policy";
import { withMembers } from "../_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  return withMembers(async actor =>
    Response.json(await assignMemberPolicyVersions(await request.json().catch(() => null), actor)));
}
