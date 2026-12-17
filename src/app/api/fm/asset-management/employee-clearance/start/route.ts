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
      lastDay?: string;
      reason?: string;
    };

    const employeeId = Number(body.employeeId);
    const lastDay = String(body.lastDay || "").trim();
    const reason = String(body.reason || "").trim();

    if (!employeeId) {
      return NextResponse.json({ error: "employeeId is required." }, { status: 400 });
    }
    if (!lastDay) {
      return NextResponse.json({ error: "Clearance Date is required." }, { status: 400 });
    }
    if (!reason) {
      return NextResponse.json({ error: "Clearance reason is required." }, { status: 400 });
    }

    const [users, recorderId] = await Promise.all([fetchUsers(), getDefaultUserId()]);
    const targetUser = users.find((u) => u.user_id === employeeId);
    const empName = targetUser
      ? `${targetUser.user_fname} ${targetUser.user_lname}`.trim()
      : `Employee #${employeeId}`;

    // 1. Check live clearance status (allow Active employees, including cancelled/reactivated; block In clearance or Cleared)
    const states = await getEmployeeClearanceStates();
    const currentStatus = states.statusByUserId.get(employeeId) ?? "Active";
    if (currentStatus === "In clearance") {
      return NextResponse.json(
        { error: `${empName} is already in clearance.` },
        { status: 409 }
      );
    }
    if (currentStatus === "Cleared") {
      return NextResponse.json(
        { error: `${empName} is already cleared. Reactivate the employee first before starting a new clearance.` },
        { status: 409 }
      );
    }

    // 2. Find or create a valid resignation_request (required FK resignation_id on clearance_request)
    let resignationId: number | null = null;
    const existingResigRes = await fetch(
      `${API_BASE_URL}/items/resignation_request?filter[user_id][_eq]=${employeeId}&sort=-id&limit=1`,
      { headers: AUTH_HEADERS, cache: "no-store" }
    );
    if (existingResigRes.ok) {
      const existingResigJson = (await existingResigRes.json()) as {
        data?: Array<{ id?: number; status?: string }>;
      };
      const latestResig = existingResigJson.data?.[0];
      if (latestResig?.id && String(latestResig.status || "").toLowerCase() !== "cleared") {
        resignationId = Number(latestResig.id);
        await fetch(`${API_BASE_URL}/items/resignation_request/${resignationId}`, {
          method: "PATCH",
          headers: AUTH_HEADERS,
          body: JSON.stringify({
            resignation_date: lastDay,
            reason,
            status: "clearance_ongoing",
            updated_by: recorderId,
          }),
        }).catch(() => null);
      }
    }

    if (!resignationId) {
      const nowIso = new Date().toISOString().slice(0, 19);
      const createResigRes = await fetch(`${API_BASE_URL}/items/resignation_request`, {
        method: "POST",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          user_id: employeeId,
          resignation_date: lastDay,
          reason,
          status: "clearance_ongoing",
          filed_at: nowIso,
          created_by: recorderId,
        }),
      });
      const createResigJson = (await createResigRes.json().catch(() => ({}))) as {
        data?: { id?: number };
      };
      if (!createResigRes.ok || !createResigJson.data?.id) {
        return NextResponse.json(
          {
            error: extractError(
              createResigJson,
              "Failed to create resignation record for clearance."
            ),
          },
          { status: 400 }
        );
      }
      resignationId = Number(createResigJson.data.id);
    }

    // 3. Fetch default clearance_template (required FK template_id on clearance_request)
    let templateId = 4;
    let templateCode = "qa-baseline-clearance";
    let templateTitle = "Baseline Clearance";
    const tplRes = await fetch(`${API_BASE_URL}/items/clearance_template?sort=id&limit=5`, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    });
    if (tplRes.ok) {
      const tplJson = (await tplRes.json()) as {
        data?: Array<{ id: number; code?: string; title?: string }>;
      };
      const preferred =
        tplJson.data?.find((t) => (t.title || "").toLowerCase().includes("baseline")) ||
        tplJson.data?.[0];
      if (preferred) {
        templateId = Number(preferred.id);
        templateCode = preferred.code || templateCode;
        templateTitle = preferred.title || templateTitle;
      }
    }

    // 4. Create clearance_request in Directus
    const createRes = await fetch(`${API_BASE_URL}/items/clearance_request`, {
      method: "POST",
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        user_id: employeeId,
        resignation_id: resignationId,
        template_id: templateId,
        template_code_snapshot: templateCode,
        template_title_snapshot: templateTitle,
        status: "in_clearance",
        created_by: recorderId,
      }),
    });

    const createJson = (await createRes.json().catch(() => ({}))) as {
      data?: { id?: number };
    };

    if (!createRes.ok || !createJson.data?.id) {
      return NextResponse.json(
        { error: extractError(createJson, "Failed to create clearance request in database.") },
        { status: 400 }
      );
    }

    const clearanceRequestId = Number(createJson.data.id);

    // Append audit log: 12 = CLEARANCE_STARTED
    await appendAuditLog({
      action_id: 12,
      asset_id: null,
      user_id: recorderId,
      details: `Started employee clearance for ${empName} (Clearance Date: ${lastDay}). Reason: ${reason}`,
    });

    return NextResponse.json({
      success: true,
      clearance_request_id: clearanceRequestId,
      resignation_id: resignationId,
    });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/employee-clearance/start error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to start clearance." },
      { status: 500 }
    );
  }
}
