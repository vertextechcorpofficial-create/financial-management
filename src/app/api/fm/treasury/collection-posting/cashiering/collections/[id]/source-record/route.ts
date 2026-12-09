import { NextRequest, NextResponse } from "next/server";

import { readSpringCollectionSource } from "@/modules/financial-management/treasury/collection-posting/cashiering/server/source-record";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647) {
    return NextResponse.json({ message: "Invalid source record ID." }, { status: 400 });
  }

  return readSpringCollectionSource(id, request.signal);
}
