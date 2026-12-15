import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { readPostingQueueOptions } from "@/modules/financial-management/treasury/collection-posting/treasury/server/posting-queue-options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = (await cookies()).get("vos_access_token")?.value;
  if (!token) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  return readPostingQueueOptions(token, request);
}
