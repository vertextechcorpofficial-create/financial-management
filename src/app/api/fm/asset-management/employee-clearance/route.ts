import { NextResponse } from "next/server";
import {
  fetchAssets,
  fetchConditions,
  fetchDepartments,
  fetchUsers,
} from "@/modules/financial-management/asset-management/registration/services/asset";
import { getEmployeeClearanceStates } from "@/app/api/fm/asset-management/_lib/clearanceStatus";
import type {
  ClearanceActionCode,
  ClearanceAssetItem,
  ClearanceLineApprovalStatus,
  EmployeeClearanceData,
  EmployeeClearanceRecord,
  EmployeeClearanceStatus,
  PriorClearanceRecord,
  ProcessedClearanceLine,
} from "@/modules/financial-management/asset-management/employee-clearance/types";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

interface DirectusClearanceLine {
  id: number;
  clearance_request_id: number;
  asset_id: number;
  condition_id?: number | null;
  action_id?: number | null;
  to_department_id?: number | null;
  to_user_id?: number | null;
  to_location?: string | null;
  amount_charged?: number | string | null;
  transfer_id?: number | null;
  event_id?: number | null;
  processed_by?: number | null;
  processed_at?: string | null;
  remarks?: string | null;
}

function mapActionId(actionId?: number | null): { code: ClearanceActionCode | null; label: string } {
  switch (Number(actionId)) {
    case 1:
      return { code: "RETURNED_TO_STOCK", label: "Returned to stock" };
    case 2:
      return { code: "REASSIGNED", label: "Reassigned to employee" };
    case 3:
      return { code: "LOST", label: "Not returned — lost" };
    default:
      return { code: null, label: "Pending" };
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const requestedEmployeeIdRaw = searchParams.get("employeeId")?.trim() || "";
    const requestedEmployeeId = requestedEmployeeIdRaw ? Number(requestedEmployeeIdRaw) : null;

    const [assets, fetchedUsers, depts, conditions] = await Promise.all([
      fetchAssets(),
      fetchUsers(),
      fetchDepartments(),
      fetchConditions(),
    ]);

    const users = [...fetchedUsers];

    const deptMap = new Map<number, string>();
    depts.forEach((d) => deptMap.set(d.department_id, d.department_name));

    const userMap = new Map<number, string>();
    users.forEach((u) => userMap.set(u.user_id, `${u.user_fname} ${u.user_lname}`.trim()));

    const condMap = new Map<number, string>();
    conditions.forEach((c) => condMap.set(c.id, c.condition_name));

    const assetMap = new Map<number, { asset_tag: string; item_name: string }>();
    assets.forEach((a) =>
      assetMap.set(a.id, {
        asset_tag: a.asset_tag || `AST-${a.id}`,
        item_name: a.item_name || "Asset Item",
      })
    );

    // Query clearance states, lines, resignation records, and recovery logs from Directus
    const linesByRequestId = new Map<number, ProcessedClearanceLine[]>();
    const resigMap = new Map<number, { resignation_date?: string | null; reason?: string | null }>();
    const recoveredAssetIds = new Set<number>();

    const clearanceStates = await getEmployeeClearanceStates();

    // Ensure requestedEmployeeId (or clearance_request_id) is resolved even if not in initial users list
    let resolvedRequestedEmpId =
      requestedEmployeeId && Number.isFinite(requestedEmployeeId) && requestedEmployeeId > 0
        ? requestedEmployeeId
        : null;

    if (resolvedRequestedEmpId) {
      // Check if requestedEmployeeId actually refers to a clearance_request.id
      for (const [uid, cr] of clearanceStates.latestRequestByUserId.entries()) {
        if (Number(cr.id) === resolvedRequestedEmpId && !users.some((u) => u.user_id === resolvedRequestedEmpId)) {
          resolvedRequestedEmpId = uid;
          break;
        }
      }

      // If still missing from users list, fetch directly from Directus
      if (API_BASE_URL && !users.some((u) => u.user_id === resolvedRequestedEmpId)) {
        const directUserRes = await fetch(
          `${API_BASE_URL}/items/user?filter[user_id][_eq]=${resolvedRequestedEmpId}&fields=user_id,user_fname,user_mname,user_lname,user_department&limit=1`,
          { headers: AUTH_HEADERS, cache: "no-store" }
        ).catch(() => null);
        if (directUserRes && directUserRes.ok) {
          const directUserJson = (await directUserRes.json().catch(() => ({}))) as {
            data?: Array<{
              user_id: number;
              user_fname?: string | null;
              user_mname?: string | null;
              user_lname?: string | null;
              user_department?: number | null;
            }>;
          };
          const foundU = directUserJson.data?.[0];
          if (foundU) {
            users.push({
              user_id: Number(foundU.user_id),
              user_fname: String(foundU.user_fname || ""),
              user_mname: foundU.user_mname ? String(foundU.user_mname) : null,
              user_lname: String(foundU.user_lname || ""),
              department_id: foundU.user_department ? Number(foundU.user_department) : null,
            });
            userMap.set(
              Number(foundU.user_id),
              `${foundU.user_fname || ""} ${foundU.user_lname || ""}`.trim() || `Employee #${foundU.user_id}`
            );
          }
        }
      }
    }

    if (API_BASE_URL) {
      const [linesRes, resigRes, recoveryRes, eventsRes] = await Promise.all([
        fetch(`${API_BASE_URL}/items/asset_clearance_lines?fields=*&sort=-processed_at,-id&limit=-1`, {
          headers: AUTH_HEADERS,
          cache: "no-store",
        }).catch(() => null),
        fetch(
          `${API_BASE_URL}/items/resignation_request?fields=id,resignation_date,reason&limit=-1`,
          {
            headers: AUTH_HEADERS,
            cache: "no-store",
          }
        ).catch(() => null),
        fetch(
          `${API_BASE_URL}/items/asset_audit_log?filter[details][_contains]=POST_CLEARANCE_RECOVERY&fields=asset_id&limit=500`,
          {
            headers: AUTH_HEADERS,
            cache: "no-store",
          }
        ).catch(() => null),
        fetch(
          `${API_BASE_URL}/items/asset_events?fields=id,status_id&limit=-1`,
          {
            headers: AUTH_HEADERS,
            cache: "no-store",
          }
        ).catch(() => null),
      ]);

      const eventStatusMap = new Map<number, number>();
      if (eventsRes && eventsRes.ok) {
        const evJson = (await eventsRes.json()) as {
          data?: Array<{ id?: number; status_id?: number }>;
        };
        (evJson.data || []).forEach((ev) => {
          if (ev.id) eventStatusMap.set(Number(ev.id), Number(ev.status_id || 0));
        });
      }

      const mapEventApprovalStatus = (eventId: number | null): {
        eventStatusId: number | null;
        approvalStatus: ClearanceLineApprovalStatus;
      } => {
        if (!eventId) {
          return { eventStatusId: null, approvalStatus: "Not required" };
        }
        const statusId = eventStatusMap.get(eventId) ?? null;
        if (statusId === 1) {
          return { eventStatusId: 1, approvalStatus: "Pending approval" };
        }
        if (statusId === 2) {
          return { eventStatusId: 2, approvalStatus: "Approved" };
        }
        if (statusId === 3) {
          return { eventStatusId: 3, approvalStatus: "Rejected" };
        }
        return { eventStatusId: statusId, approvalStatus: "Pending approval" };
      };

      if (resigRes && resigRes.ok) {
        const rJson = (await resigRes.json()) as {
          data?: Array<{ id: number; resignation_date?: string | null; reason?: string | null }>;
        };
        (rJson.data || []).forEach((r) => resigMap.set(Number(r.id), r));
      }

      if (recoveryRes && recoveryRes.ok) {
        const recJson = (await recoveryRes.json()) as {
          data?: Array<{ asset_id?: number | null }>;
        };
        (recJson.data || []).forEach((r) => {
          if (r.asset_id) recoveredAssetIds.add(Number(r.asset_id));
        });
      }

      if (linesRes && linesRes.ok) {
        const linesJson = (await linesRes.json()) as { data?: DirectusClearanceLine[] };
        if (Array.isArray(linesJson.data)) {
          linesJson.data.forEach((line) => {
            const reqId = Number(line.clearance_request_id);
            if (!reqId) return;
            const assetInfo = assetMap.get(Number(line.asset_id));
            const actionInfo = mapActionId(line.action_id);
            const mapped: ProcessedClearanceLine = {
              id: Number(line.id),
              clearance_request_id: reqId,
              asset_id: Number(line.asset_id),
              asset_tag: assetInfo?.asset_tag || `AST-${line.asset_id}`,
              item_name: assetInfo?.item_name || `Asset #${line.asset_id}`,
              condition_id: line.condition_id ? Number(line.condition_id) : null,
              condition_name: line.condition_id ? condMap.get(Number(line.condition_id)) || "Good" : "—",
              action_id: line.action_id ? Number(line.action_id) : null,
              action_code: actionInfo.code,
              action_label: actionInfo.label,
              to_department_id: line.to_department_id ? Number(line.to_department_id) : null,
              to_department_name: line.to_department_id
                ? deptMap.get(Number(line.to_department_id)) || "—"
                : "—",
              to_user_id: line.to_user_id ? Number(line.to_user_id) : null,
              to_user_name: line.to_user_id ? userMap.get(Number(line.to_user_id)) || "—" : "Unassigned",
              to_location: line.to_location ? String(line.to_location) : null,
              amount_charged:
                line.amount_charged !== null && line.amount_charged !== undefined
                  ? Number(line.amount_charged)
                  : null,
              transfer_id: line.transfer_id ? Number(line.transfer_id) : null,
              event_id: line.event_id ? Number(line.event_id) : null,
              processed_by: line.processed_by ? Number(line.processed_by) : null,
              processed_at: line.processed_at ? String(line.processed_at) : null,
              remarks: line.remarks ? String(line.remarks) : null,
              event_status_id: mapEventApprovalStatus(
                line.event_id ? Number(line.event_id) : null
              ).eventStatusId,
              approval_status: mapEventApprovalStatus(
                line.event_id ? Number(line.event_id) : null
              ).approvalStatus,
              is_recovered: actionInfo.code === "LOST" && recoveredAssetIds.has(Number(line.asset_id)),
            };
            const list = linesByRequestId.get(reqId) || [];
            list.push(mapped);
            linesByRequestId.set(reqId, list);
          });
        }
      }
    }

    // Map active assets held by each employee
    const employeeAssetsMap = new Map<number, ClearanceAssetItem[]>();
    assets.forEach((a) => {
      if (a.employee && a.record_status === "active") {
        const empId = Number(a.employee);
        if (!employeeAssetsMap.has(empId)) {
          employeeAssetsMap.set(empId, []);
        }
        const cost = Number(a.cost_per_item || a.acquisition_cost || 0);
        const ca = Number(a.projected_value || cost);
        employeeAssetsMap.get(empId)!.push({
          id: a.id,
          asset_tag: a.asset_tag || `AST-${a.id}`,
          item_name: a.item_name || "Asset Item",
          classification_name: a.classification_name || "General",
          rfid_code: a.rfid_code || "—",
          serial: a.serial || null,
          carrying_amount: ca,
          condition: a.condition || "Good",
          condition_id: a.condition_id ?? null,
          department_id: a.department ?? null,
          location: a.location ?? null,
        });
      }
    });

    // Also ensure any employee with assets or clearance requests who wasn't in `users` is still represented
    const knownUserIds = new Set(users.map((u) => u.user_id));
    const missingEmpIds = new Set<number>();
    for (const empId of employeeAssetsMap.keys()) {
      if (!knownUserIds.has(empId)) missingEmpIds.add(empId);
    }
    for (const empId of clearanceStates.latestRequestByUserId.keys()) {
      if (!knownUserIds.has(empId)) missingEmpIds.add(empId);
    }
    if (resolvedRequestedEmpId && !knownUserIds.has(resolvedRequestedEmpId)) {
      missingEmpIds.add(resolvedRequestedEmpId);
    }
    for (const empId of missingEmpIds) {
      users.push({
        user_id: empId,
        user_fname: `Employee`,
        user_mname: null,
        user_lname: `#${empId}`,
        department_id: null,
      });
    }

    const records: EmployeeClearanceRecord[] = [];
    const activeUsers: EmployeeClearanceData["activeUsers"] = [];
    let inClearanceCount = 0;
    let clearedCount = 0;
    let totalAssetsWithPeople = 0;

    users.forEach((u) => {
      const empId = u.user_id;
      const heldAssets = employeeAssetsMap.get(empId) || [];
      const assetsCount = heldAssets.length;
      totalAssetsWithPeople += assetsCount;

      const totalCA = heldAssets.reduce((sum, item) => sum + item.carrying_amount, 0);

      const status: EmployeeClearanceStatus = clearanceStates.statusByUserId.get(empId) ?? "Active";
      const latestCr = clearanceStates.latestRequestByUserId.get(empId);
      const reactivations = clearanceStates.reactivationsByUserId.get(empId) || [];
      const latestReactivationRaw = reactivations[0] || null;

      let lastDay: string | null = null;
      let clearanceReason: string | null = null;
      let clearedAt: string | null = null;
      let reqId: number | null = null;

      if (latestCr && status !== "Active") {
        const resig = latestCr.resignation_id
          ? resigMap.get(Number(latestCr.resignation_id))
          : undefined;
        const rawDate =
          latestCr.last_day || latestCr.effective_date || resig?.resignation_date || null;
        lastDay = rawDate ? String(rawDate).split("T")[0] : null;
        clearanceReason = latestCr.reason
          ? String(latestCr.reason)
          : resig?.reason
          ? String(resig.reason)
          : null;
        clearedAt = latestCr.cleared_at
          ? String(latestCr.cleared_at)
          : latestCr.confirmed_at
          ? String(latestCr.confirmed_at)
          : null;
        reqId = Number(latestCr.id);
      }

      const priorClearedRows = clearanceStates.priorClearedByUserId.get(empId) || [];
      const priorClearances: PriorClearanceRecord[] = priorClearedRows
        .filter((p) => Number(p.id) !== reqId)
        .map((p) => {
          const resig = p.resignation_id ? resigMap.get(Number(p.resignation_id)) : undefined;
          const rawDate = p.last_day || p.effective_date || resig?.resignation_date || null;
          return {
            clearance_request_id: Number(p.id),
            last_day: rawDate ? String(rawDate).split("T")[0] : null,
            reason: p.reason ? String(p.reason) : resig?.reason ? String(resig.reason) : null,
            cleared_at: p.cleared_at
              ? String(p.cleared_at)
              : p.confirmed_at
              ? String(p.confirmed_at)
              : null,
            processed_lines: linesByRequestId.get(Number(p.id)) || [],
          };
        });

      if (status === "In clearance") inClearanceCount++;
      if (status === "Cleared") clearedCount++;

      const effectiveDeptId =
        status === "Active" && latestReactivationRaw?.department_id
          ? latestReactivationRaw.department_id
          : u.department_id || null;
      const deptName = effectiveDeptId ? deptMap.get(effectiveDeptId) || "General" : "Unassigned";
      const fullName = `${u.user_fname} ${u.user_lname}`.trim();

      // PDF §16: From "In clearance" onward the employee cannot be selected as a holder anywhere
      if (status === "Active") {
        activeUsers.push({
          user_id: empId,
          user_name: fullName,
          department_id: effectiveDeptId,
          department_name: deptName,
        });
      }

      const processedLines = reqId ? linesByRequestId.get(reqId) || [] : [];
      const pendingApprovalsCount = processedLines.filter(
        (l) => l.approval_status === "Pending approval"
      ).length;
      const rejectedApprovalsCount = processedLines.filter(
        (l) => l.approval_status === "Rejected"
      ).length;

      if (
        assetsCount > 0 ||
        status === "In clearance" ||
        status === "Cleared" ||
        priorClearances.length > 0 ||
        Boolean(latestCr) ||
        (resolvedRequestedEmpId !== null && empId === resolvedRequestedEmpId)
      ) {
        records.push({
          employee_id: empId,
          employee_name: fullName,
          department_id: effectiveDeptId,
          department_name: deptName,
          assets_held_count: assetsCount,
          total_carrying_amount: totalCA,
          status,
          last_day: lastDay,
          clearance_reason: clearanceReason,
          cleared_at: clearedAt,
          clearance_request_id: reqId,
          assets: heldAssets,
          processed_lines: processedLines,
          pending_approvals_count: pendingApprovalsCount,
          rejected_approvals_count: rejectedApprovalsCount,
          prior_clearances: priorClearances,
          latest_reactivation:
            status === "Active" && latestReactivationRaw
              ? {
                  effective_date: latestReactivationRaw.effective_date,
                  department_id: latestReactivationRaw.department_id,
                  department_name: latestReactivationRaw.department_id
                    ? deptMap.get(latestReactivationRaw.department_id) || "General"
                    : deptName,
                  reason: latestReactivationRaw.reason,
                  reactivated_at: latestReactivationRaw.reactivated_at,
                }
              : null,
        });
      }
    });

    // Sort: In clearance first, then Active with most assets, then Cleared
    records.sort((a, b) => {
      const rank = (s: EmployeeClearanceStatus) =>
        s === "In clearance" ? 0 : s === "Active" ? 1 : 2;
      if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
      return b.assets_held_count - a.assets_held_count;
    });

    const payload: EmployeeClearanceData = {
      kpis: {
        totalEmployees: records.length,
        inClearanceCount,
        clearedCount,
        assetsWithPeople: totalAssetsWithPeople,
      },
      employees: records,
      departments: depts.map((d) => ({
        department_id: d.department_id,
        department_name: d.department_name,
      })),
      conditions: conditions.map((c) => ({
        id: c.id,
        condition_name: c.condition_name,
      })),
      activeUsers,
    };

    return NextResponse.json(payload);
  } catch (error: unknown) {
    console.error("GET /api/fm/asset-management/employee-clearance error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
