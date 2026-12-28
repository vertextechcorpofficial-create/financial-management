import { getMemberPolicyVersions } from "@/modules/financial-management/cooperative/members/server/member-policy";
import { withMembers } from "../_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const raw = params.get("userIds") ?? params.get("userId") ?? "";
  const userIds = [...new Set(
    raw.split(",").map(value => Number(value.trim())).filter(value => Number.isSafeInteger(value) && value > 0),
  )].slice(0, 500);
  return withMembers(async () => Response.json(await getMemberPolicyVersions(userIds)));
}
