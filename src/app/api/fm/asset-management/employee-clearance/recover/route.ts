import { NextResponse } from "next/server";
import {
  appendAuditLog,
  fetchConditions,
  fetchDepartments,
  fetchUsers,
  getDefaultUserId,
} from "@/modules/financial-management/asset-management/registration/services/asset";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

function extractError(json: unknown, fallback: string): string {
  if (!json || typeof json !== "object") return fallback;
  const obj = json as { errors?: Array<{ message?: string }>; error?: string; message?: string };
  return obj.errors?.[0]?.message || obj.error || obj.message || fallback;
}

/**
 * Post-Clearance Asset Recovery:
 * - Does NOT reassign the asset to the cleared employee
 * - Does NOT reopen the closed clearance
 * - Transfers the asset directly to the receiving department as Unassigned
 *   with a transfer reason (e.g., "Recovered from [Employee Name] after clearance")
 */
export async function POST(req: Request) {
  try {
    if (!API_BASE_URL) {
      return NextResponse.json({ error: "Directus API URL is not configured." }, { status: 500 });
    }

    const body = (await req.json()) as {
      employeeId?: number;
      assetId?: number;
      toDepartmentId?: number;
      toLocation?: string;
      conditionId?: number | null;
      conditionName?: string;
      reason?: string;
    };

    const employeeId = Number(body.employeeId);
    const assetId = Number(body.assetId);
    const toDepartmentId = Number(body.toDepartmentId);

    if (!assetId) {
      return NextResponse.json({ error: "assetId is required." }, { status: 400 });
    }
    if (!toDepartmentId) {
      return NextResponse.json({ error: "Receiving department is required." }, { status: 400 });
    }

    const [assetRes, users, depts, conditions, recorderId] = await Promise.all([
      fetch(`${API_BASE_URL}/items/assets_and_equipment/${assetId}`, {
        headers: AUTH_HEADERS,
        cache: "no-store",
      }),
      fetchUsers(),
      fetchDepartments(),
      fetchConditions(),
      getDefaultUserId(),
    ]);

    if (!assetRes.ok) {
      return NextResponse.json({ error: "Asset not found in database." }, { status: 404 });
    }
    const assetJson = (await assetRes.json()) as { data?: Record<string, unknown> };
    const existing = assetJson.data;
    if (!existing) {
      return NextResponse.json({ error: "Asset not found in database." }, { status: 404 });
    }

    const targetUser = employeeId ? users.find((u) => u.user_id === employeeId) : undefined;
    const empName = targetUser
      ? `${targetUser.user_fname} ${targetUser.user_lname}`.trim()
      : employeeId
      ? `Employee #${employeeId}`
      : "cleared employee";

    const deptName =
      depts.find((d) => d.department_id === toDepartmentId)?.department_name ||
      `Department #${toDepartmentId}`;

    let resolvedCond = body.conditionId
      ? conditions.find((c) => c.id === Number(body.conditionId))
      : undefined;
    if (!resolvedCond && body.conditionName) {
      resolvedCond = conditions.find(
        (c) => c.condition_name.toLowerCase() === body.conditionName!.toLowerCase()
      );
    }
    const finalConditionId = resolvedCond?.id ?? Number(existing.condition_id || 1);
    const finalConditionName =
      resolvedCond?.condition_name ?? body.conditionName ?? String(existing.condition || "Good");

    const effectiveDate = new Date().toISOString().split("T")[0];
    const toLocation = body.toLocation?.trim() || null;
    const transferReason =
      body.reason?.trim() || `Recovered from ${empName} after clearance`;

    // 1. Insert direct custody transfer to receiving department as Unassigned (to_user_id: null)
    const transferRes = await fetch(`${API_BASE_URL}/items/asset_transfers`, {
      method: "POST",
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        asset_id: assetId,
        effective_date: effectiveDate,
        from_department_id: existing.department ? Number(existing.department) : null,
        to_department_id: toDepartmentId,
        from_user_id: null,
        to_user_id: null,
        from_location: existing.location ? String(existing.location) : null,
        to_location: toLocation,
        condition_id: finalConditionId,
        reason: transferReason,
        is_initial: 0,
        recorded_by: recorderId,
      }),
    });

    const transferJson = (await transferRes.json().catch(() => ({}))) as {
      data?: { id?: number };
    };
    if (!transferRes.ok) {
      return NextResponse.json(
        { error: extractError(transferJson, "Failed to log recovery transfer.") },
        { status: 400 }
      );
    }

    // 2. Update assets_and_equipment: Unassigned under receiving department (never linked to cleared employee)
    const patchRes = await fetch(`${API_BASE_URL}/items/assets_and_equipment/${assetId}`, {
      method: "PATCH",
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        department: toDepartmentId,
        employee: null,
        location: toLocation,
        condition: finalConditionName,
        condition_id: finalConditionId,
        record_status_id: 1,
        is_active: 1,
        row_version: Number(existing.row_version || 0) + 1,
      }),
    });

    if (!patchRes.ok) {
      const errJson = await patchRes.json().catch(() => ({}));
      return NextResponse.json(
        { error: extractError(errJson, "Transfer logged, but failed to update asset record.") },
        { status: 400 }
      );
    }

    // 3. Append audit log (clearance remains closed and unmodified)
    await appendAuditLog({
      action_id: 3,
      asset_id: assetId,
      user_id: recorderId,
      details: `[POST_CLEARANCE_RECOVERY:${assetId}] ${transferReason}. Transferred directly to ${deptName} as Unassigned.`,
      changes: [
        { field: "department", from: existing.department ?? null, to: toDepartmentId },
        { field: "employee", from: existing.employee ?? null, to: null },
        { field: "location", from: existing.location ?? null, to: toLocation },
        { field: "condition", from: existing.condition ?? null, to: finalConditionName },
      ],
    });

    return NextResponse.json({
      success: true,
      transfer_id: transferJson.data?.id ? Number(transferJson.data.id) : null,
      message: `Asset #${assetId} recovered and transferred to ${deptName} as Unassigned. Closed clearance was not reopened.`,
    });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/employee-clearance/recover error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to recover asset." },
      { status: 500 }
    );
  }
}
