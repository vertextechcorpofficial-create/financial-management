import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { readFindings } from "@/modules/financial-management/treasury/collection-posting/settlement/server/findings";

export const runtime = "nodejs";

export async function GET() {
  const token = (await cookies()).get("vos_access_token")?.value;
  if (!token) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  return readFindings(token);
}
