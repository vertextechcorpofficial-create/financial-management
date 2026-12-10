import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { runReceive } from "@/modules/financial-management/treasury/collection-posting/cashiering/server/receive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const token = (await cookies()).get("vos_access_token")?.value;
  if (!token) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  return runReceive(token, request);
}
