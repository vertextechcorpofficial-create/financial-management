import { NextResponse } from "next/server";
import {
  appendAuditLog,
  fetchUsers,
  getDefaultUserId,
} from "@/modules/financial-management/asset-management/registration/services/asset";
import { getEmployeeClearanceStates } from "@/app/api/fm/asset-management/_lib/clearanceStatus";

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

export async function POST(req: Request) {
  try {
    if (!API_BASE_URL) {
      return NextResponse.json({ error: "Directus API URL is not configured." }, { status: 500 });
    }

    const body = (await req.json()) as {
      employeeId?: number;
      clearanceRequestId?: number | null;
      reason?: string;
    };

    const employeeId = Number(body.employeeId);
    const reason = String(body.reason || "").trim();

    if (!employeeId) {
      return NextResponse.json({ error: "employeeId is required." }, { status: 400 });
    }
    if (!reason) {
      return NextResponse.json(
        { error: "A reason is required to cancel clearance." },
        { status: 400 }
      );
    }

    const [states, users, recorderId] = await Promise.all([
      getEmployeeClearanceStates(),
      fetchUsers(),
      getDefaultUserId(),
    ]);

    const currentStatus = states.statusByUserId.get(employeeId) ?? "Active";
    const latestCr = states.latestRequestByUserId.get(employeeId);

    if (currentStatus !== "In clearance" || !latestCr) {
      return NextResponse.json(
        { error: "Only employees currently 'In clearance' can have their clearance cancelled." },
        { status: 409 }
      );
    }

    const requestId = Number(body.clearanceRequestId || latestCr.id);
    const targetUser = users.find((u) => u.user_id === employeeId);
    const empName = targetUser
      ? `${targetUser.user_fname} ${targetUser.user_lname}`.trim()
      : `Employee #${employeeId}`;

    // Update clearance_request status -> cancelled (assets already returned/reassigned remain untouched)
    let patchRes = await fetch(`${API_BASE_URL}/items/clearance_request/${requestId}`, {
      method: "PATCH",
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        status: "cancelled",
        updated_by: recorderId,
      }),
    });

    if (!patchRes.ok) {
      patchRes = await fetch(`${API_BASE_URL}/items/clearance_request/${requestId}`, {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({ status: "cancelled" }),
      });
    }

    if (!patchRes.ok) {
      const errJson = await patchRes.json().catch(() => ({}));
      return NextResponse.json(
        { error: extractError(errJson, "Failed to cancel clearance request in database.") },
        { status: 400 }
      );
    }

    // Also update linked resignation_request if present
    if (latestCr.resignation_id) {
      await fetch(`${API_BASE_URL}/items/resignation_request/${latestCr.resignation_id}`, {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          status: "cancelled",
          updated_by: recorderId,
        }),
      }).catch(() => null);
    }

    // Append audit log
    await appendAuditLog({
      action_id: 12,
      asset_id: null,
      user_id: recorderId,
      details: `Cancelled clearance (request #${requestId}) for ${empName} — status reverted to Active. Already returned/reassigned assets remain in their updated custody. Reason: ${reason}`,
    });

    return NextResponse.json({
      success: true,
      message: `Clearance cancelled for ${empName}. Status reverted to Active.`,
    });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/employee-clearance/cancel error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to cancel clearance." },
      { status: 500 }
    );
  }
}
