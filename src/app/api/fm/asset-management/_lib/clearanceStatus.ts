import type { EmployeeClearanceStatus } from "@/modules/financial-management/asset-management/employee-clearance/types";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

export interface DirectusClearanceRequestRow {
  id: number;
  employee_id?: number | null;
  user_id?: number | null;
  resignation_id?: number | null;
  template_id?: number | null;
  status?: string | null;
  last_day?: string | null;
  effective_date?: string | null;
  reason?: string | null;
  cleared_at?: string | null;
  confirmed_at?: string | null;
  date_created?: string | null;
  created_at?: string | null;
}

export interface ReactivationMarker {
  employee_id: number;
  effective_date: string;
  department_id: number | null;
  reason: string;
  reactivated_at: string;
  prior_clearance_request_id: number | null;
}

export interface EmployeeClearanceStateSummary {
  statusByUserId: Map<number, EmployeeClearanceStatus>;
  latestRequestByUserId: Map<number, DirectusClearanceRequestRow>;
  priorClearedByUserId: Map<number, DirectusClearanceRequestRow[]>;
  reactivationsByUserId: Map<number, ReactivationMarker[]>;
}

export function mapRawClearanceStatus(rawStatus?: string | null): EmployeeClearanceStatus {
  const s = String(rawStatus || "").toLowerCase().trim();
  if (s === "cleared" || s === "completed" || s === "approved") return "Cleared";
  if (
    s === "cancelled" ||
    s === "canceled" ||
    s === "withdrawn" ||
    s === "reactivated" ||
    s === "rehired" ||
    s === "active"
  ) {
    return "Active";
  }
  return "In clearance";
}

function parseReactivationDetails(details: string, createdAt: string): ReactivationMarker | null {
  // Expected structured marker prefix: [CLEARANCE_REACTIVATED:empId|reqId|effectiveDate|deptId] Reason...
  const match = details.match(
    /\[CLEARANCE_REACTIVATED:(\d+)\|(\d*)\|([^|\]]*)\|(\d*)\]\s*(.*)$/
  );
  if (!match) return null;
  const employeeId = Number(match[1]);
  if (!employeeId) return null;
  const priorReqId = match[2] ? Number(match[2]) : null;
  const effectiveDate = match[3] || "";
  const departmentId = match[4] ? Number(match[4]) : null;
  const reason = match[5]?.trim() || "Rehired / Reactivated";
  return {
    employee_id: employeeId,
    effective_date: effectiveDate,
    department_id: departmentId,
    reason,
    reactivated_at: createdAt,
    prior_clearance_request_id: priorReqId,
  };
}

export async function getEmployeeClearanceStates(): Promise<EmployeeClearanceStateSummary> {
  const statusByUserId = new Map<number, EmployeeClearanceStatus>();
  const latestRequestByUserId = new Map<number, DirectusClearanceRequestRow>();
  const priorClearedByUserId = new Map<number, DirectusClearanceRequestRow[]>();
  const reactivationsByUserId = new Map<number, ReactivationMarker[]>();

  if (!API_BASE_URL) {
    return {
      statusByUserId,
      latestRequestByUserId,
      priorClearedByUserId,
      reactivationsByUserId,
    };
  }

  const [crRes, auditRes] = await Promise.all([
    fetch(`${API_BASE_URL}/items/clearance_request?fields=*&sort=-id&limit=-1`, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    }).catch(() => null),
    fetch(
      `${API_BASE_URL}/items/asset_audit_log?filter[details][_contains]=CLEARANCE_REACTIVATED&fields=id,details,created_at,date_created&sort=-id&limit=500`,
      {
        headers: AUTH_HEADERS,
        cache: "no-store",
      }
    ).catch(() => null),
  ]);

  if (auditRes && auditRes.ok) {
    const auditJson = (await auditRes.json().catch(() => ({}))) as {
      data?: Array<{ details?: string; created_at?: string; date_created?: string }>;
    };
    (auditJson.data || []).forEach((row) => {
      const marker = parseReactivationDetails(
        String(row.details || ""),
        String(row.created_at || row.date_created || "")
      );
      if (marker) {
        const list = reactivationsByUserId.get(marker.employee_id) || [];
        list.push(marker);
        reactivationsByUserId.set(marker.employee_id, list);
      }
    });
  }

  if (crRes && crRes.ok) {
    const crJson = (await crRes.json().catch(() => ({}))) as {
      data?: DirectusClearanceRequestRow[];
    };
    const rows = Array.isArray(crJson.data) ? crJson.data : [];

    rows.forEach((cr) => {
      const empId = Number(cr.employee_id ?? cr.user_id ?? 0);
      if (!empId) return;

      const mappedStatus = mapRawClearanceStatus(cr.status);

      if (mappedStatus === "Cleared") {
        const clearedList = priorClearedByUserId.get(empId) || [];
        clearedList.push(cr);
        priorClearedByUserId.set(empId, clearedList);
      }

      if (!latestRequestByUserId.has(empId)) {
        latestRequestByUserId.set(empId, cr);

        // If latest clearance_request is Cleared, check if a reactivation marker supersedes it
        if (mappedStatus === "Cleared") {
          const reactivations = reactivationsByUserId.get(empId) || [];
          const hasReactivationForThisClearance = reactivations.some(
            (r) => r.prior_clearance_request_id === Number(cr.id)
          );
          statusByUserId.set(empId, hasReactivationForThisClearance ? "Active" : "Cleared");
        } else {
          statusByUserId.set(empId, mappedStatus);
        }
      }
    });
  }

  return {
    statusByUserId,
    latestRequestByUserId,
    priorClearedByUserId,
    reactivationsByUserId,
  };
}

export async function assertEmployeeAssignable(
  userId: number | null | undefined,
  contextLabel = "assign an asset to this employee"
): Promise<void> {
  const id = Number(userId || 0);
  if (!id) return;

  const { statusByUserId } = await getEmployeeClearanceStates();
  const status = statusByUserId.get(id) ?? "Active";

  if (status === "In clearance") {
    throw new Error(
      `Cannot ${contextLabel}: employee is currently In clearance and blocked from receiving asset assignments.`
    );
  }
  if (status === "Cleared") {
    throw new Error(
      `Cannot ${contextLabel}: employee is Cleared and permanently blocked from asset assignments until reactivated.`
    );
  }
}
