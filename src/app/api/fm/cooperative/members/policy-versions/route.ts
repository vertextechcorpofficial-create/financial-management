import { getMemberPolicyVersions } from "@/modules/financial-management/cooperative/members/server/member-policy";
import { withMembers } from "../_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return withMembers(async () => Response.json(await getMemberPolicyVersions()));
}
