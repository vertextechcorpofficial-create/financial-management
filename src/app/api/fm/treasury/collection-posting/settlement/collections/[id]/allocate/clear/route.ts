import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { runClearAllocation } from "@/modules/financial-management/treasury/collection-posting/settlement/server/clear-allocation";

export const runtime = "nodejs";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = (await cookies()).get("vos_access_token")?.value;
  if (!token) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  return runClearAllocation(token, id);
}
