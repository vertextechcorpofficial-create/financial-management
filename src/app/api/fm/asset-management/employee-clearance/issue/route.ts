import { NextResponse } from "next/server";
import {
  appendAuditLog,
  fetchAssets,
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

export async function POST(req: Request) {
  try {
    if (!API_BASE_URL) {
      return NextResponse.json({ error: "Directus API URL is not configured." }, { status: 500 });
    }

    const body = (await req.json()) as {
      employeeId?: number;
      clearanceRequestId?: number | null;
    };

    const employeeId = Number(body.employeeId);
    if (!employeeId) {
      return NextResponse.json({ error: "employeeId is required." }, { status: 400 });
    }

    // PDF §16: "Issue clearance" is available only when the employee holds nothing
    const [assets, users, recorderId] = await Promise.all([
      fetchAssets(),
      fetchUsers(),
      getDefaultUserId(),
    ]);

    const remainingAssets = assets.filter(
      (a) => Number(a.employee) === employeeId && a.record_status === "active"
    );

    if (remainingAssets.length > 0) {
      return NextResponse.json(
        {
          error: `Cannot issue clearance: employee still holds ${remainingAssets.length} active asset(s). Process all items first.`,
        },
        { status: 400 }
      );
    }

    const targetUser = users.find((u) => u.user_id === employeeId);
    const empName = targetUser
      ? `${targetUser.user_fname} ${targetUser.user_lname}`.trim()
      : `Employee #${employeeId}`;

    // Locate clearance_request record
    let requestId = body.clearanceRequestId ? Number(body.clearanceRequestId) : null;
    let resignationId: number | null = null;
    if (!requestId) {
      const findRes = await fetch(
        `${API_BASE_URL}/items/clearance_request?filter[user_id][_eq]=${employeeId}&sort=-id&limit=1`,
        { headers: AUTH_HEADERS, cache: "no-store" }
      );
      if (findRes.ok) {
        const findJson = (await findRes.json()) as {
          data?: Array<{ id?: number; resignation_id?: number }>;
        };
        if (findJson.data?.[0]?.id) {
          requestId = Number(findJson.data[0].id);
          resignationId = findJson.data[0].resignation_id ? Number(findJson.data[0].resignation_id) : null;
        }
      }
    }

    const clearedAt = new Date().toISOString().slice(0, 19).replace("T", " ");

    if (requestId) {
      // Block clearance issuance if any processed clearance line has a write-off / disposition still pending approval or rejected
      const linesRes = await fetch(
        `${API_BASE_URL}/items/asset_clearance_lines?filter[clearance_request_id][_eq]=${requestId}&fields=id,asset_id,event_id&limit=-1`,
        { headers: AUTH_HEADERS, cache: "no-store" }
      );
      if (linesRes.ok) {
        const linesJson = (await linesRes.json()) as {
          data?: Array<{ id?: number; asset_id?: number; event_id?: number | null }>;
        };
        const eventIds = Array.from(
          new Set(
            (linesJson.data || [])
              .map((l) => (l.event_id ? Number(l.event_id) : 0))
              .filter((id) => id > 0)
          )
        );

        if (eventIds.length > 0) {
          const evRes = await fetch(
            `${API_BASE_URL}/items/asset_events?filter[id][_in]=${eventIds.join(",")}&fields=id,status_id&limit=-1`,
            { headers: AUTH_HEADERS, cache: "no-store" }
          );
          if (evRes.ok) {
            const evJson = (await evRes.json()) as {
              data?: Array<{ id?: number; status_id?: number }>;
            };
            const events = evJson.data || [];
            const pendingCount = events.filter((e) => Number(e.status_id) === 1).length;
            const rejectedCount = events.filter((e) => Number(e.status_id) === 3).length;

            if (pendingCount > 0) {
              return NextResponse.json(
                {
                  error: `Cannot issue clearance: ${pendingCount} asset write-off disposition(s) are still pending approval. All dispositions must be approved before issuing clearance.`,
                },
                { status: 409 }
              );
            }
            if (rejectedCount > 0) {
              return NextResponse.json(
                {
                  error: `Cannot issue clearance: ${rejectedCount} asset disposition(s) were rejected and must be resolved before issuing clearance.`,
                },
                { status: 409 }
              );
            }
          }
        }
      }

      let patchRes = await fetch(`${API_BASE_URL}/items/clearance_request/${requestId}`, {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          status: "cleared",
          confirmed_by: recorderId,
          confirmed_at: clearedAt,
          updated_by: recorderId,
        }),
      });

      if (!patchRes.ok) {
        patchRes = await fetch(`${API_BASE_URL}/items/clearance_request/${requestId}`, {
          method: "PATCH",
          headers: AUTH_HEADERS,
          body: JSON.stringify({ status: "cleared" }),
        });
      }

      if (!patchRes.ok) {
        const errJson = await patchRes.json().catch(() => ({}));
        return NextResponse.json(
          { error: extractError(errJson, "Failed to update clearance request status in database.") },
          { status: 400 }
        );
      }

      if (resignationId) {
        await fetch(`${API_BASE_URL}/items/resignation_request/${resignationId}`, {
          method: "PATCH",
          headers: AUTH_HEADERS,
          body: JSON.stringify({ status: "cleared", updated_by: recorderId }),
        }).catch(() => null);
      }
    } else {
      return NextResponse.json(
        { error: "No active clearance request found. Please start clearance first." },
        { status: 400 }
      );
    }

    // Append audit log: 13 = EMPLOYEE_CLEARED
    await appendAuditLog({
      action_id: 13,
      asset_id: null,
      user_id: recorderId,
      details: `Issued clearance for ${empName}. Status set to Cleared.`,
    });

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/employee-clearance/issue error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to issue clearance." },
      { status: 500 }
    );
  }
}
