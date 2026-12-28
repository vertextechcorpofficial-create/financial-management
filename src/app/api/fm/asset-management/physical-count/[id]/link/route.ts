import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { appendAuditLog } from "@/modules/financial-management/asset-management/registration/services/asset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};
const COOKIE_NAME = "vos_access_token";

interface DirectusAsset {
  id: number;
  asset_tag?: string | null;
  rfid_code?: string | null;
  department?: number | null;
  record_status_id?: number | null;
  is_active?: number | boolean | null;
}

interface DirectusSession {
  id: number;
  name: string;
  count_date?: string | null;
  remarks?: string | null;
}

interface DirectusSessionDept {
  department_id: number;
}

interface DirectusRead {
  id: number;
  session_id: number;
  epc?: string | null;
  asset_id?: number | null;
}

interface DirectusEvent {
  asset_id: number;
  event_type_id: number;
  status_id: number;
}

function decodeJwtUser(token: string | undefined): { userId?: number; userName: string } {
  if (!token) return { userName: "Property Officer" };
  try {
    const parts = token.split(".");
    if (parts.length < 2) return { userName: "Property Officer" };
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<
      string,
      unknown
    >;
    const first = String(
      payload.Firstname || payload.FirstName || payload.firstName || payload.firstname || ""
    ).trim();
    const last = String(
      payload.LastName || payload.Lastname || payload.lastName || payload.lastname || ""
    ).trim();
    const email = String(payload.email || payload.Email || "").trim();
    const userName = [first, last].filter(Boolean).join(" ") || email || "Property Officer";
    const rawId = payload.user_id ?? payload.userId ?? payload.id;
    const userId = typeof rawId === "number" && Number.isFinite(rawId) ? rawId : undefined;
    return { userId, userName };
  } catch {
    return { userName: "Property Officer" };
  }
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

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!API_BASE_URL) {
      return NextResponse.json({ error: "Directus API URL not configured" }, { status: 500 });
    }

    const { id } = await params;
    const sessionId = Number(id);
    if (!Number.isFinite(sessionId) || sessionId <= 0) {
      return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
    }

    const body = (await req.json()) as {
      readId?: number | null;
      sourceEpc?: string | null;
      targetAssetId?: number;
      assignRfidEpc?: string | null;
      mode?: "link_untagged" | "link_and_assign_rfid" | "link_unknown_epc";
    };

    const targetAssetId = Number(body.targetAssetId);
    if (!Number.isFinite(targetAssetId) || targetAssetId <= 0) {
      return NextResponse.json({ error: "Please select a valid registered asset." }, { status: 400 });
    }

    const mode = body.mode || "link_untagged";
    const epcToAssign =
      mode === "link_unknown_epc"
        ? (body.sourceEpc || body.assignRfidEpc || "").trim()
        : mode === "link_and_assign_rfid"
        ? (body.assignRfidEpc || "").trim()
        : "";

    if ((mode === "link_unknown_epc" || mode === "link_and_assign_rfid") && !epcToAssign) {
      return NextResponse.json(
        { error: "RFID EPC is required when assigning an RFID tag." },
        { status: 400 }
      );
    }

    // Load session, scoped departments, all assets, all reads in this session, and disposal events
    const [sessionRes, sessionDepts, allAssets, sessionReads, events] = await Promise.all([
      fetch(`${API_BASE_URL}/items/asset_count_sessions/${sessionId}`, {
        headers: AUTH_HEADERS,
        cache: "no-store",
      }),
      safeList<DirectusSessionDept>(
        `/items/asset_count_session_departments?filter[session_id][_eq]=${sessionId}&limit=100`
      ),
      safeList<DirectusAsset>("/items/assets_and_equipment?limit=-1"),
      safeList<DirectusRead>(
        `/items/asset_count_reads?filter[session_id][_eq]=${sessionId}&limit=1000`
      ),
      safeList<DirectusEvent>("/items/asset_events?filter[status_id][_eq]=2&limit=1000"),
    ]);

    if (!sessionRes.ok) {
      return NextResponse.json({ error: "Count session not found." }, { status: 404 });
    }
    const sessionJson = (await sessionRes.json()) as { data?: DirectusSession };
    const session = sessionJson.data;
    if (!session) {
      return NextResponse.json({ error: "Count session not found." }, { status: 404 });
    }

    const derecognisedAssetIds = new Set<number>();
    for (const ev of events) {
      if (ev.event_type_id === 6 || ev.event_type_id === 5) {
        derecognisedAssetIds.add(Number(ev.asset_id));
      }
    }

    const isAssetVoidedOrRetired = (a: DirectusAsset) =>
      derecognisedAssetIds.has(a.id) || a.record_status_id === 2 || a.is_active === 0 || a.is_active === false;

    const targetAsset = allAssets.find((a) => a.id === targetAssetId);
    if (!targetAsset) {
      return NextResponse.json({ error: "Selected asset was not found in the register." }, { status: 404 });
    }

    const targetTag = targetAsset.asset_tag || `AST-${String(targetAsset.id).padStart(4, "0")}`;

    if (isAssetVoidedOrRetired(targetAsset)) {
      return NextResponse.json(
        { error: `Cannot link to voided or retired asset ${targetTag}.` },
        { status: 409 }
      );
    }

    // Rule 1: One-to-One Count Integrity — asset cannot be marked more than once in the same count
    const assetAlreadyCounted = sessionReads.some((r) => {
      if (body.readId && r.id === body.readId) return false;
      if (r.asset_id && Number(r.asset_id) === targetAssetId) return true;
      if (r.epc && targetAsset.rfid_code) {
        if (r.epc.trim().toLowerCase() === targetAsset.rfid_code.trim().toLowerCase()) return true;
      }
      if (r.epc && r.epc.trim().toLowerCase() === targetTag.trim().toLowerCase()) return true;
      return false;
    });

    if (assetAlreadyCounted) {
      return NextResponse.json(
        {
          error: `${targetTag} has already been counted in this session. Each asset can only be marked once per count.`,
        },
        { status: 409 }
      );
    }

    // Rule 1b: If linking an existing read row, verify it hasn't already been linked to another asset
    if (body.readId) {
      const existingRead = sessionReads.find((r) => r.id === Number(body.readId));
      if (existingRead && existingRead.asset_id && Number(existingRead.asset_id) !== targetAssetId) {
        return NextResponse.json(
          { error: "This scanned item has already been linked to another asset." },
          { status: 409 }
        );
      }
    }

    // Rule 2: No Tag Reuse — EPC must not belong to ANY active OR voided/retired asset
    if (epcToAssign) {
      if (targetAsset.rfid_code && targetAsset.rfid_code.trim()) {
        return NextResponse.json(
          {
            error: `${targetTag} already has an RFID tag assigned (${targetAsset.rfid_code}).`,
          },
          { status: 409 }
        );
      }

      const normalizedEpc = epcToAssign.toLowerCase();
      const conflictAsset = allAssets.find(
        (a) => a.id !== targetAssetId && a.rfid_code && a.rfid_code.trim().toLowerCase() === normalizedEpc
      );

      if (conflictAsset) {
        const conflictTag =
          conflictAsset.asset_tag || `AST-${String(conflictAsset.id).padStart(4, "0")}`;
        const isRetired = isAssetVoidedOrRetired(conflictAsset);
        return NextResponse.json(
          {
            error: isRetired
              ? `RFID tag ${epcToAssign} belongs to a voided/retired asset (${conflictTag}) and cannot be reused.`
              : `RFID tag ${epcToAssign} is already assigned to active asset ${conflictTag}.`,
          },
          { status: 409 }
        );
      }

      // Attach RFID EPC to the asset record
      const patchAssetRes = await fetch(
        `${API_BASE_URL}/items/assets_and_equipment/${targetAssetId}`,
        {
          method: "PATCH",
          headers: AUTH_HEADERS,
          body: JSON.stringify({ rfid_code: epcToAssign }),
        }
      );

      if (!patchAssetRes.ok) {
        const errText = await patchAssetRes.text();
        throw new Error(`Failed to assign RFID tag to asset: ${errText}`);
      }
    }

    const cookieStore = await cookies();
    const { userId, userName } = decodeJwtUser(cookieStore.get(COOKIE_NAME)?.value);
    const nowIso = new Date().toISOString();

    // Update or create the count read row
    if (body.readId) {
      const patchReadRes = await fetch(
        `${API_BASE_URL}/items/asset_count_reads/${Number(body.readId)}`,
        {
          method: "PATCH",
          headers: AUTH_HEADERS,
          body: JSON.stringify({
            asset_id: targetAssetId,
            epc: epcToAssign || targetAsset.rfid_code || null,
          }),
        }
      );
      if (!patchReadRes.ok) {
        const errText = await patchReadRes.text();
        throw new Error(`Failed to link count read: ${errText}`);
      }

      // Remove any duplicate unlinked reads for the same sourceEpc in this session (1-to-1 integrity)
      if (body.sourceEpc && body.sourceEpc.trim()) {
        const duplicateIds = sessionReads
          .filter(
            (r) =>
              r.id !== Number(body.readId) &&
              !r.asset_id &&
              r.epc &&
              r.epc.trim().toLowerCase() === body.sourceEpc!.trim().toLowerCase()
          )
          .map((r) => r.id);

        if (duplicateIds.length > 0) {
          await fetch(`${API_BASE_URL}/items/asset_count_reads`, {
            method: "DELETE",
            headers: AUTH_HEADERS,
            body: JSON.stringify(duplicateIds),
          }).catch(() => {});
        }
      }
    } else {
      const createReadRes = await fetch(`${API_BASE_URL}/items/asset_count_reads`, {
        method: "POST",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          session_id: sessionId,
          asset_id: targetAssetId,
          epc: epcToAssign || targetAsset.rfid_code || null,
          source_id: epcToAssign ? 1 : 2,
          untagged_description: null,
          read_by: userId || 24,
          read_at: nowIso,
        }),
      });
      if (!createReadRes.ok) {
        const errText = await createReadRes.text();
        throw new Error(`Failed to record linked asset read: ${errText}`);
      }
    }

    // Determine Found vs. Misplaced
    const scopedDeptIds = new Set(sessionDepts.map((sd) => Number(sd.department_id)));
    const isInScope =
      scopedDeptIds.size === 0 ||
      Boolean(targetAsset.department && scopedDeptIds.has(Number(targetAsset.department)));
    const classification: "found" | "misplaced" = isInScope ? "found" : "misplaced";

    // Rule 3: Asset History Logging
    const periodLabel = session.count_date ? session.count_date.slice(0, 7) : "";
    const countContext = periodLabel ? `${session.name} (${periodLabel})` : session.name;

    if (epcToAssign) {
      await appendAuditLog({
        action_id: 2,
        asset_id: targetAssetId,
        user_id: userId,
        user_name: userName,
        details: `RFID ${epcToAssign} assigned during ${countContext} count by ${userName} (marked ${classification})`,
        changes: [{ field: "rfid_code", from: targetAsset.rfid_code || null, to: epcToAssign }],
      });
    } else {
      await appendAuditLog({
        action_id: 2,
        asset_id: targetAssetId,
        user_id: userId,
        user_name: userName,
        details: `Untagged item linked during ${countContext} count by ${userName} (marked ${classification})`,
      });
    }

    return NextResponse.json({
      success: true,
      sessionId,
      targetAssetId,
      assetTag: targetTag,
      assignedRfid: epcToAssign || null,
      classification,
    });
  } catch (error: unknown) {
    console.error("POST /physical-count/[id]/link error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to link asset" },
      { status: 500 }
    );
  }
}
