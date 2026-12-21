import { cookies } from "next/headers";
import { getDefaultUserId } from "@/modules/financial-management/asset-management/registration/services/asset";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

export function extractUserIdFromJwt(token?: string | null): number | null {
  if (!token) return null;
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<
      string,
      unknown
    >;
    const raw = payload.user_id ?? payload.userId ?? payload.sub ?? payload.id;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

export async function getSessionUserId(): Promise<number | null> {
  try {
    const cookieStore = await cookies();
    return extractUserIdFromJwt(cookieStore.get("vos_access_token")?.value);
  } catch {
    return null;
  }
}

export async function resolveMakerUserId(): Promise<number> {
  const jwtUserId = await getSessionUserId();
  if (jwtUserId) return jwtUserId;
  return getDefaultUserId();
}

/**
 * Evaluates live Directus approval policy (asset_settings + asset_event_types):
 * An entry requires second-person approval (status_id = 1 PENDING) when
 * approval_enabled is ON AND:
 *   1) the event type is enabled in Settings ("Applies to": requires_approval = 1), AND
 *   2) |impact| >= approval_threshold.
 * Entries below the approval_threshold (or for event types not in "Applies to")
 * post automatically.
 */
export async function shouldRequireApproval(
  eventTypeId: number,
  impactAmount: number
): Promise<boolean> {
  if (!API_BASE_URL) return true;

  try {
    const [settingsRes, typeRes] = await Promise.all([
      fetch(`${API_BASE_URL}/items/asset_settings?fields=approval_enabled,approval_threshold&limit=1`, {
        headers: AUTH_HEADERS,
        cache: "no-store",
      }),
      fetch(
        `${API_BASE_URL}/items/asset_event_types/${eventTypeId}?fields=id,requires_approval`,
        {
          headers: AUTH_HEADERS,
          cache: "no-store",
        }
      ),
    ]);

    let approvalEnabled = true;
    let approvalThreshold = 50000;
    if (settingsRes.ok) {
      const sJson = (await settingsRes.json()) as {
        data?: Array<{ approval_enabled?: number | boolean | null; approval_threshold?: number | string | null }>;
      };
      const row = sJson.data?.[0];
      if (row) {
        approvalEnabled = row.approval_enabled !== 0 && row.approval_enabled !== false;
        if (row.approval_threshold !== undefined && row.approval_threshold !== null) {
          approvalThreshold = Number(row.approval_threshold);
        }
      }
    }

    if (!approvalEnabled) return false;

    let typeRequiresApproval = false;
    if (typeRes.ok) {
      const tJson = (await typeRes.json()) as { data?: { requires_approval?: number | boolean | null } };
      if (tJson.data) {
        typeRequiresApproval =
          tJson.data.requires_approval === 1 || tJson.data.requires_approval === true;
      }
    } else {
      // Default qualifying PFRS event types (1, 2, 4, 5, 6) require approval
      typeRequiresApproval = [1, 2, 4, 5, 6].includes(eventTypeId);
    }

    return typeRequiresApproval && Math.abs(Number(impactAmount || 0)) >= approvalThreshold;
  } catch {
    return true;
  }
}
