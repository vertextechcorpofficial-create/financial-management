import { NextResponse } from "next/server";
import {
  appendAuditLog,
  fetchConditions,
} from "@/modules/financial-management/asset-management/registration/services/asset";
import {
  resolveMakerUserId,
  shouldRequireApproval,
} from "@/app/api/fm/asset-management/_lib/approvalPolicy";
import { fetchAssetById } from "@/modules/financial-management/asset-management/registration/services/assetDetailService";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

function resolveMaintenanceTypeId(typeName: string): number {
  const t = typeName.toLowerCase();
  if (t.includes("corrective") || t.includes("repair")) return 2;
  if (t.includes("inspection")) return 3;
  if (t.includes("overhaul")) return 4;
  if (t.includes("upgrade")) return 5;
  if (t.includes("calibration")) return 6;
  return 1; // Preventive
}

function isPoorOrDamagedCondition(conditionName: string): boolean {
  const c = conditionName.toLowerCase();
  return c.includes("poor") || c.includes("damaged") || c.includes("for repair");
}

function isMeaningfulDescription(desc: string): boolean {
  const trimmed = desc.trim();
  if (trimmed.length < 5) return false;
  const letters = trimmed.match(/[a-zA-Z]/g) || [];
  return letters.length >= 2;
}

export async function POST(req: Request) {
  try {
    if (!API_BASE_URL) {
      return NextResponse.json({ error: "API_BASE_URL is not configured." }, { status: 500 });
    }

    const body = (await req.json()) as Record<string, unknown>;
    const assetId = Number(body.asset_id);
    const description = String(body.description || "").trim();
    const performedDate = String(
      body.performed_date || new Date().toISOString().split("T")[0]
    ).split("T")[0];
    const nextServiceDue = body.next_service_due
      ? String(body.next_service_due).split("T")[0]
      : null;

    if (!assetId) {
      return NextResponse.json({ error: "asset_id is required." }, { status: 400 });
    }

    // 1. Description length & quality validation
    if (!isMeaningfulDescription(description)) {
      return NextResponse.json(
        {
          error:
            "Description must be at least 5 characters and describe the maintenance work performed.",
        },
        { status: 400 }
      );
    }

    const [asset, conditions, userId, closesRes] = await Promise.all([
      fetchAssetById(assetId),
      fetchConditions(),
      resolveMakerUserId(),
      fetch(`${API_BASE_URL}/items/asset_period_closes?sort=-id&limit=1`, {
        headers: AUTH_HEADERS,
        cache: "no-store",
      }).catch(() => null),
    ]);

    if (!asset) {
      return NextResponse.json({ error: "Asset not found in database." }, { status: 404 });
    }

    if (asset.record_status === "voided") {
      return NextResponse.json(
        { error: "Cannot log maintenance on a voided asset." },
        { status: 400 }
      );
    }

    // 2. Acquisition-date boundary validation
    const dateAcquired = asset.date_acquired ? asset.date_acquired.split("T")[0] : "";
    if (dateAcquired && performedDate < dateAcquired) {
      return NextResponse.json(
        {
          error: `Maintenance date (${performedDate}) cannot be earlier than the asset's acquisition date (${dateAcquired}).`,
        },
        { status: 400 }
      );
    }

    // 3. Open-period boundary validation
    if (closesRes && closesRes.ok) {
      const closesJson = (await closesRes.json().catch(() => ({}))) as {
        data?: Array<{ closed_through?: string | null; reopened_at?: string | null }>;
      };
      const latestClose = closesJson.data?.[0];
      const closedThrough =
        latestClose && !latestClose.reopened_at ? latestClose.closed_through : null;
      const maintPeriod = performedDate.slice(0, 7);
      if (closedThrough && maintPeriod <= closedThrough.slice(0, 7)) {
        return NextResponse.json(
          {
            error: `Cannot log maintenance dated ${performedDate}: period ${closedThrough.slice(0, 7)} is already closed. Date must fall in an open period.`,
          },
          { status: 400 }
        );
      }
    }

    // 4. Next service due date boundary
    if (nextServiceDue && nextServiceDue < performedDate) {
      return NextResponse.json(
        { error: "Next service due date cannot be earlier than the maintenance date." },
        { status: 400 }
      );
    }

    const maintTypeId = resolveMaintenanceTypeId(String(body.maintenance_type || "Preventive"));
    const warrantyCovered = Boolean(body.warranty_covered);
    const rawCost = Number(body.cost || 0);
    const replacesMajorPart = Boolean(body.replaces_major_part);
    const downtimeDays =
      body.downtime_days !== undefined && body.downtime_days !== ""
        ? Number(body.downtime_days)
        : null;
    const conditionAfterStr = String(body.condition_after || "").trim();
    const matchedCond = conditionAfterStr
      ? conditions.find((c) => c.condition_name.toLowerCase() === conditionAfterStr.toLowerCase())
      : undefined;

    if (!Number.isFinite(rawCost) || rawCost < 0) {
      return NextResponse.json({ error: "Maintenance cost cannot be negative." }, { status: 400 });
    }

    // 5. Warranty eligibility & cost/capitalization locking
    if (warrantyCovered) {
      const warrantyUntil = asset.warranty_until ? asset.warranty_until.split("T")[0] : "";
      if (!warrantyUntil) {
        return NextResponse.json(
          {
            error:
              "Cannot log under warranty: this asset has no recorded Warranty Until date.",
          },
          { status: 400 }
        );
      }
      if (performedDate > warrantyUntil) {
        return NextResponse.json(
          {
            error: `Cannot log under warranty: maintenance date (${performedDate}) is past the asset's Warranty Until date (${warrantyUntil}).`,
          },
          { status: 400 }
        );
      }
      if (rawCost > 0) {
        return NextResponse.json(
          { error: "Warranty-covered maintenance must have ₱0.00 cost." },
          { status: 400 }
        );
      }
      if (replacesMajorPart) {
        return NextResponse.json(
          { error: "Warranty-covered maintenance cannot be capitalised (IAS 16.13)." },
          { status: 400 }
        );
      }
    }

    if (replacesMajorPart && rawCost <= 0) {
      return NextResponse.json(
        { error: "Capitalised maintenance must have a cost greater than ₱0.00." },
        { status: 400 }
      );
    }

    const cost = warrantyCovered ? 0 : rawCost;

    // Treatment ID per DOCX (asset_maintenance_treatments):
    // 1 = WARRANTY, 2 = NONE, 3 = EXPENSE, 4 = CAPITALISE
    let treatmentId = 3;
    if (warrantyCovered) treatmentId = 1;
    else if (cost <= 0) treatmentId = 2;
    else if (replacesMajorPart) treatmentId = 4;

    let linkedEventId: number | null = null;

    // Per DOCX & IAS 16.13: if capitalised, create a SUBSEQUENT event in asset_events (source = MAINTENANCE)
    if (treatmentId === 4 && cost > 0) {
      const needsApproval = await shouldRequireApproval(4, cost);
      const statusId = needsApproval ? 1 : 2;

      const evRes = await fetch(`${API_BASE_URL}/items/asset_events`, {
        method: "POST",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          asset_id: assetId,
          event_type_id: 4, // SUBSEQUENT
          event_source_id: 2, // MAINTENANCE
          event_date: performedDate,
          status_id: statusId,
          carrying_amount_before: Number(asset.projected_value ?? asset.cost_per_item ?? 0),
          impact: cost,
          amount: cost,
          capitalize: 1,
          remarks: `Capitalised maintenance: ${description}`,
          maker_id: userId,
          row_version: 0,
        }),
      });
      if (evRes.ok) {
        const evJson = (await evRes.json()) as { data?: { id?: number } };
        if (evJson.data?.id) linkedEventId = Number(evJson.data.id);
      }
    }

    const workOrderPayload = {
      asset_id: assetId,
      description,
      maintenance_type_id: maintTypeId,
      performed_date: performedDate,
      vendor: String(body.vendor || "").trim() || "In-house",
      cost,
      downtime_days: downtimeDays,
      condition_after_id: matchedCond?.id ?? null,
      warranty_covered: warrantyCovered ? 1 : 0,
      replaces_major_part: replacesMajorPart ? 1 : 0,
      treatment_id: treatmentId,
      event_id: linkedEventId,
      next_service_due: nextServiceDue,
      logged_by: userId,
      completed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    };

    const createRes = await fetch(`${API_BASE_URL}/items/maintenance_work_orders`, {
      method: "POST",
      headers: AUTH_HEADERS,
      body: JSON.stringify(workOrderPayload),
    });

    const createJson = (await createRes.json().catch(() => ({}))) as {
      data?: Record<string, unknown>;
      errors?: Array<{ message?: string }>;
    };
    if (!createRes.ok) {
      const msg = createJson.errors?.[0]?.message || "Failed to save maintenance log in database.";
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    // 6. Automatic condition update + impairment indicator flag when condition is Poor/Damaged/For repair
    let flaggedImpairment = false;
    if (matchedCond) {
      await fetch(`${API_BASE_URL}/items/assets_and_equipment/${assetId}`, {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          condition: matchedCond.condition_name,
          condition_id: matchedCond.id,
        }),
      }).catch(() => {});

      if (isPoorOrDamagedCondition(matchedCond.condition_name)) {
        // Flag in any currently OPEN impairment review (status_id = 1)
        const openRevRes = await fetch(
          `${API_BASE_URL}/items/asset_impairment_reviews?filter[status_id][_eq]=1&sort=-id&limit=1&fields=id`,
          { headers: AUTH_HEADERS, cache: "no-store" }
        ).catch(() => null);

        if (openRevRes && openRevRes.ok) {
          const openRevJson = (await openRevRes.json().catch(() => ({}))) as {
            data?: Array<{ id: number }>;
          };
          const openReviewId = openRevJson.data?.[0]?.id;
          if (openReviewId) {
            const lineRes = await fetch(
              `${API_BASE_URL}/items/asset_impairment_review_lines?filter[review_id][_eq]=${openReviewId}&filter[asset_id][_eq]=${assetId}&limit=1&fields=id`,
              { headers: AUTH_HEADERS, cache: "no-store" }
            ).catch(() => null);

            if (lineRes && lineRes.ok) {
              const lineJson = (await lineRes.json().catch(() => ({}))) as {
                data?: Array<{ id: number }>;
              };
              const lineId = lineJson.data?.[0]?.id;
              if (lineId) {
                const conditionIndicatorId = 1; // CONDITION (Physical condition)
                const existsIndRes = await fetch(
                  `${API_BASE_URL}/items/asset_impairment_review_line_indicators?filter[line_id][_eq]=${lineId}&filter[indicator_id][_eq]=${conditionIndicatorId}&limit=1&fields=id`,
                  { headers: AUTH_HEADERS, cache: "no-store" }
                ).catch(() => null);
                const existsIndJson =
                  existsIndRes && existsIndRes.ok
                    ? ((await existsIndRes.json().catch(() => ({}))) as {
                        data?: Array<{ id: number }>;
                      })
                    : { data: [] };

                if (!existsIndJson.data || existsIndJson.data.length === 0) {
                  await fetch(`${API_BASE_URL}/items/asset_impairment_review_line_indicators`, {
                    method: "POST",
                    headers: AUTH_HEADERS,
                    body: JSON.stringify({
                      line_id: lineId,
                      indicator_id: conditionIndicatorId,
                    }),
                  }).catch(() => {});
                  flaggedImpairment = true;
                }
              }
            }
          }
        }
      }
    }

    // Append audit log (9 = MAINTENANCE_LOGGED)
    await appendAuditLog({
      action_id: 9,
      asset_id: assetId,
      user_id: userId,
      details: `Logged maintenance (${performedDate}): ${description} — ₱${cost.toLocaleString(
        "en-US",
        { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      )}${
        matchedCond
          ? ` · Condition after: ${matchedCond.condition_name}${
              flaggedImpairment ? " (flagged for impairment review)" : ""
            }`
          : ""
      }`,
    });

    return NextResponse.json({
      success: true,
      data: createJson.data,
      flaggedImpairment,
    });
  } catch (error: unknown) {
    console.error("POST Maintenance Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
