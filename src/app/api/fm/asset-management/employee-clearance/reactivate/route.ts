import { NextResponse } from "next/server";
import {
  appendAuditLog,
  fetchDepartments,
  fetchUsers,
  getDefaultUserId,
} from "@/modules/financial-management/asset-management/registration/services/asset";
import { getEmployeeClearanceStates } from "@/app/api/fm/asset-management/_lib/clearanceStatus";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

export async function POST(req: Request) {
  try {
    if (!API_BASE_URL) {
      return NextResponse.json({ error: "Directus API URL is not configured." }, { status: 500 });
    }

    const body = (await req.json()) as {
      employeeId?: number;
      reason?: string;
      effectiveDate?: string;
      departmentId?: number;
    };

    const employeeId = Number(body.employeeId);
    const reason = String(body.reason || "").trim();
    const effectiveDate = String(body.effectiveDate || "").trim();
    const departmentId = Number(body.departmentId);

    if (!employeeId) {
      return NextResponse.json({ error: "employeeId is required." }, { status: 400 });
    }
    if (!reason) {
      return NextResponse.json(
        { error: "A reason is required to reactivate a cleared employee." },
        { status: 400 }
      );
    }
    if (!effectiveDate) {
      return NextResponse.json(
        { error: "Effective date is required for reactivation." },
        { status: 400 }
      );
    }
    if (!departmentId) {
      return NextResponse.json(
        { error: "Department is required for reactivation." },
        { status: 400 }
      );
    }

    const [states, users, depts, recorderId] = await Promise.all([
      getEmployeeClearanceStates(),
      fetchUsers(),
      fetchDepartments(),
      getDefaultUserId(),
    ]);

    const currentStatus = states.statusByUserId.get(employeeId) ?? "Active";
    const latestCr = states.latestRequestByUserId.get(employeeId);

    if (currentStatus !== "Cleared" || !latestCr) {
      return NextResponse.json(
        { error: "Only employees with 'Cleared' status can be reactivated." },
        { status: 409 }
      );
    }

    const targetUser = users.find((u) => u.user_id === employeeId);
    const empName = targetUser
      ? `${targetUser.user_fname} ${targetUser.user_lname}`.trim()
      : `Employee #${employeeId}`;
    const deptName =
      depts.find((d) => d.department_id === departmentId)?.department_name ||
      `Department #${departmentId}`;

    // 1. Update user's department in Directus (prior clearance_request remains completely intact & unmodified)
    await fetch(`${API_BASE_URL}/items/user/${employeeId}`, {
      method: "PATCH",
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        user_department: departmentId,
      }),
    }).catch(() => null);

    // 2. Append structured reactivation marker to asset_audit_log
    // Prior clearance_request stays unmodified so historical clearance records remain intact.
    const markerPrefix = `[CLEARANCE_REACTIVATED:${employeeId}|${latestCr.id}|${effectiveDate}|${departmentId}]`;
    await appendAuditLog({
      action_id: 13,
      asset_id: null,
      user_id: recorderId,
      details: `${markerPrefix} Reactivated ${empName} (effective ${effectiveDate}, department: ${deptName}). Reason: ${reason}`,
    });

    return NextResponse.json({
      success: true,
      message: `${empName} has been reactivated as Active in ${deptName} with zero assigned assets. Prior clearance record remains intact.`,
    });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/employee-clearance/reactivate error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to reactivate employee." },
      { status: 500 }
    );
  }
}
