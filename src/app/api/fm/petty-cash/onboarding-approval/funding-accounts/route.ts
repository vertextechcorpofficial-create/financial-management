import { NextRequest } from "next/server";
import { fundingAccountChoices } from "../../../../../../modules/financial-management/petty-cash/onboarding-approval/server/funding-account-reads";
import { approvalPage, invalidApprovalRead, withApprovalRead } from "../_directus-reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return withApprovalRead(request, () => {
    const query = request.nextUrl.searchParams;
    const search = query.get("search")?.trim() ?? "";
    const pagination = approvalPage(request);
    const id = query.has("id") ? Number(query.get("id")) : undefined;
    if (search.length > 200 || !pagination
      || (id !== undefined && (!Number.isSafeInteger(id) || id < 1)))
      return invalidApprovalRead("Invalid lookup page or search.");
    return fundingAccountChoices({ search, ...pagination, id }, request.signal);
  });
}
