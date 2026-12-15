import { NextResponse } from "next/server";
import { fetchAssets } from "@/modules/financial-management/asset-management/registration/services/asset";
import {
  computeUnifiedAssetMetrics,
  normalizePhysicalCondition,
  type EngineEventInput,
  type EnginePostingInput,
} from "../_lib/depreciationEngine";
import type {
  AssetSummaryData,
  AssetSummaryGroupRow,
  AssetSummaryKPIs,
} from "@/modules/financial-management/asset-management/asset-summary/types";
import type { AssetTableData } from "@/modules/financial-management/asset-management/registration/types";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

interface DirectusSettingsRow {
  depreciation_convention_id?: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function formatDisplayDate(date: Date): string {
  return `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

async function safeList<T>(path: string): Promise<T[]> {
  if (!API_BASE_URL) return [];
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: T[] };
    return Array.isArray(json.data) ? json.data : [];
  } catch {
    return [];
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const groupBy = searchParams.get("groupBy") || "item_name";

    const today = new Date();
    const asOfDate = today.toISOString().slice(0, 10);

    // 1. Fetch live assets, approved accounting events, persisted postings, and entity convention in parallel
    const [rawAssets, approvedEvents, persistedPostings, settingsRows] = await Promise.all([
      fetchAssets(),
      safeList<EngineEventInput>(
        "/items/asset_events?filter[status_id][_eq]=2&fields=id,asset_id,event_type_id,event_date,status_id,impact,fvlcd,viu,amount,capitalize,new_remaining_months,new_residual_value&limit=1000"
      ),
      safeList<EnginePostingInput>(
        "/items/asset_depreciation_postings?fields=asset_id,period,depreciation,gross_after,accum_depreciation_after,accum_impairment_after,carrying_amount_after,remaining_months_after,is_posted&limit=5000"
      ),
      safeList<DirectusSettingsRow>(
        "/items/asset_settings?fields=depreciation_convention_id&limit=1"
      ),
    ]);

    const conventionId = Number(settingsRows[0]?.depreciation_convention_id ?? 1);

    const eventsByAsset = new Map<number, EngineEventInput[]>();
    for (const ev of approvedEvents) {
      const list = eventsByAsset.get(ev.asset_id) || [];
      list.push(ev);
      eventsByAsset.set(ev.asset_id, list);
    }

    const postingsByAsset = new Map<number, EnginePostingInput[]>();
    for (const p of persistedPostings) {
      const list = postingsByAsset.get(p.asset_id) || [];
      list.push(p);
      postingsByAsset.set(p.asset_id, list);
    }

    // 2. Compute accrued depreciation & impairment using the unified engine (Spec §2, §8 & §14)
    const enrichedAssets: Array<{
      unit: AssetTableData;
      isOut: boolean;
      cost: number;
      accum: number;
      carrying: number;
    }> = rawAssets.map((u) => {
      const aEvents = eventsByAsset.get(u.id) || [];
      const aPostings = postingsByAsset.get(u.id) || [];

      const metrics = computeUnifiedAssetMetrics({
        asset: u,
        approvedEvents: aEvents,
        persistedPostings: aPostings,
        conventionId,
        asOfDate,
      });

      const isOut =
        metrics.isVoided ||
        metrics.isDisposed ||
        metrics.isHeldForSale ||
        u.condition === "Discontinued";

      const cost = metrics.grossCost;
      const accumTotal = metrics.isVoided
        ? 0
        : metrics.isDisposed
        ? cost
        : r2(Math.min(cost, metrics.accumDep + metrics.accumImp));
      const carrying = metrics.carryingAmount;

      return {
        unit: {
          ...u,
          condition: normalizePhysicalCondition(u.condition),
          projected_value: carrying,
        },
        isOut,
        cost,
        accum: accumTotal,
        carrying,
      };
    });

    // 3. Group enriched assets
    const groupsMap = new Map<string, typeof enrichedAssets>();

    enrichedAssets.forEach((entry) => {
      const asset = entry.unit;
      let key = asset.item_name || "Uncategorized Item";
      if (groupBy === "item_type") {
        key = asset.item_type_name || "General";
      } else if (groupBy === "classification") {
        key = asset.classification_name || "Unclassified";
      } else if (groupBy === "department") {
        key = asset.department_name || "Unassigned";
      }

      if (!groupsMap.has(key)) {
        groupsMap.set(key, []);
      }
      groupsMap.get(key)!.push(entry);
    });

    let totalUnitsInUse = 0;
    let totalUnitsOut = 0;
    let totalCost = 0;
    let totalAccumDep = 0;
    let totalProjectedValue = 0;

    const groups: AssetSummaryGroupRow[] = [];

    groupsMap.forEach((entries, key) => {
      let inUseCount = 0;
      let outCount = 0;
      let groupCost = 0;
      let groupAccum = 0;
      let groupProjected = 0;

      const deptCounts = new Map<string, number>();
      const condCounts = new Map<string, number>();

      const firstUnit = entries[0]?.unit;

      entries.forEach(({ unit, isOut, cost, accum, carrying }) => {
        if (isOut) {
          outCount += 1;
        } else {
          inUseCount += 1;
          groupCost = r2(groupCost + cost);
          groupAccum = r2(groupAccum + accum);
          groupProjected = r2(groupProjected + carrying);
        }

        const dept = unit.department_name || "Unassigned";
        deptCounts.set(dept, (deptCounts.get(dept) || 0) + 1);

        const cond = unit.condition || "Good";
        condCounts.set(cond, (condCounts.get(cond) || 0) + 1);
      });

      totalUnitsInUse += inUseCount;
      totalUnitsOut += outCount;
      totalCost = r2(totalCost + groupCost);
      totalAccumDep = r2(totalAccumDep + groupAccum);
      totalProjectedValue = r2(totalProjectedValue + groupProjected);

      const byDepartmentText = Array.from(deptCounts.entries())
        .map(([d, c]) => `${d} ${c}`)
        .join(" · ");

      const byConditionText = Array.from(condCounts.entries())
        .map(([cond, c]) => `${cond} ${c}`)
        .join(" · ");

      groups.push({
        groupKey: key,
        itemName: key,
        itemType: firstUnit?.item_type_name || "General",
        classification: firstUnit?.classification_name || "Unclassified",
        inUseCount,
        outCount,
        byDepartmentText: byDepartmentText || "—",
        byConditionText: byConditionText || "—",
        totalCost: groupCost,
        accumDepAndImp: groupAccum,
        projectedValue: groupProjected,
        units: entries.map((e) => e.unit),
      });
    });

    const kpis: AssetSummaryKPIs = {
      groupCount: groups.length,
      unitsInUse: totalUnitsInUse,
      disposedOrHeldForSale: totalUnitsOut,
      projectedValue: totalProjectedValue,
    };

    const payload: AssetSummaryData = {
      asOfDate: formatDisplayDate(today),
      kpis,
      groups,
      totalUnitsInUse,
      totalUnitsOut,
      totalCost,
      totalAccumDep,
      totalProjectedValue,
    };

    return NextResponse.json(payload);
  } catch (error: unknown) {
    console.error("GET /api/fm/asset-management/asset-summary error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
