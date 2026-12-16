import { NextResponse } from "next/server";
import {
  fetchAssetById,
  fetchAssetTransfers,
  fetchAssetEvents,
  fetchAssetAuditLog,
  fetchAssetCostLines,
  fetchAssetMaintenanceLogs,
} from "@/modules/financial-management/asset-management/registration/services/assetDetailService";
import { recalculateAssetLedger } from "@/modules/financial-management/asset-management/registration/services/assetCalculationEngine";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const assetId = Number(id);

    if (!assetId) {
      return NextResponse.json({ error: "Invalid asset ID" }, { status: 400 });
    }

    // Run calculation engine first so schedule, cost build-up, journals & event impacts are live and persisted
    const calc = await recalculateAssetLedger(assetId, { persist: true });

    const [
      asset,
      transfers,
      events,
      auditLogs,
      costLines,
      maintenanceLogs,
    ] = await Promise.all([
      fetchAssetById(assetId),
      fetchAssetTransfers(assetId),
      fetchAssetEvents(assetId),
      fetchAssetAuditLog(assetId),
      fetchAssetCostLines(assetId),
      fetchAssetMaintenanceLogs(assetId),
    ]);

    if (!asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    return NextResponse.json({
      asset,
      summary: calc?.summary || null,
      postings: calc?.postings || [],
      transfers,
      events,
      journals: calc?.journals || [],
      auditLogs,
      costLines,
      maintenanceLogs,
    });
  } catch (error: unknown) {
    console.error("GET Asset Detail Error:", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Internal server error",
      },
      { status: 500 }
    );
  }
}
