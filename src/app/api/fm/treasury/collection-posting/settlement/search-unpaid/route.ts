import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { readSearchUnpaid } from "@/modules/financial-management/treasury/collection-posting/settlement/server/search-unpaid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = (await cookies()).get("vos_access_token")?.value;
  if (!token) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  return readSearchUnpaid(token, request);
}
