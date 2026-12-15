import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { readPouch, updatePouch } from "@/modules/financial-management/treasury/collection-posting/server/pouch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = (await cookies()).get("vos_access_token")?.value;
  if (!token) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  return readPouch(token, id, request);
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = (await cookies()).get("vos_access_token")?.value;
  if (!token) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  return updatePouch(token, id, await request.json());
}
