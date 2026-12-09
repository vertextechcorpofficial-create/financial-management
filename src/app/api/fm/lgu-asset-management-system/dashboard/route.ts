import { NextResponse } from "next/server";
import { loadDashboard } from "@/modules/financial-management/lgu-asset-management-system/dashboard/services/lguDashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await loadDashboard();
    return NextResponse.json(data);
  } catch (error: unknown) {
    console.error("LGU dashboard GET failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load the dashboard" },
      { status: 500 }
    );
  }
}
