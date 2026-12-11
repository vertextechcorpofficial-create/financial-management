import { NextResponse } from "next/server";
import { appendAuditLog } from "@/modules/financial-management/asset-management/registration/services/asset";
import { resolveMakerUserId } from "@/app/api/fm/asset-management/_lib/approvalPolicy";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

interface DirectusLineRow {
  id: number;
  asset_id: number;
  is_obsolete?: number | boolean | null;
  conclusion_id?: number | null;
  event_id?: number | null;
  cgu_name?: string | null;
  note?: string | null;
}

interface DirectusConclusionRow {
  id: number;
  code: string;
  event_type_id?: number | null;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { review_id?: number };
    const reviewId = body.review_id;
    if (!reviewId) {
      return NextResponse.json({ error: "review_id is required" }, { status: 400 });
    }

    if (API_BASE_URL) {
      // Spec §19 Guard: Verify all indicator-flagged rows are fully concluded before allowing sign-off
      const [linesRes, conRes] = await Promise.all([
        fetch(
          `${API_BASE_URL}/items/asset_impairment_review_lines?filter[review_id][_eq]=${reviewId}&limit=500`,
          { headers: AUTH_HEADERS, cache: "no-store" }
        ),
        fetch(`${API_BASE_URL}/items/asset_impairment_conclusions`, {
          headers: AUTH_HEADERS,
          cache: "no-store",
        }),
      ]);

      const linesJson = linesRes.ok
        ? ((await linesRes.json()) as { data?: DirectusLineRow[] })
        : { data: [] };
      const conJson = conRes.ok
        ? ((await conRes.json()) as { data?: DirectusConclusionRow[] })
        : { data: [] };

      const lines = linesJson.data || [];
      const conMap = new Map<number, DirectusConclusionRow>();
      (conJson.data || []).forEach((c) => conMap.set(c.id, c));

      if (lines.length > 0) {
        const lineIds = lines.map((l) => l.id).join(",");
        const indRes = await fetch(
          `${API_BASE_URL}/items/asset_impairment_review_line_indicators?filter[line_id][_in]=${lineIds}&limit=1000`,
          { headers: AUTH_HEADERS, cache: "no-store" }
        );
        const indJson = indRes.ok
          ? ((await indRes.json()) as { data?: Array<{ line_id: number }> })
          : { data: [] };
        const flaggedLineIds = new Set<number>((indJson.data || []).map((i) => i.line_id));

        const incompleteCount = lines.filter((line) => {
          const isFlagged = flaggedLineIds.has(line.id) || Boolean(line.is_obsolete);
          if (!isFlagged) return false;
          if (!line.conclusion_id) return true;
          const con = conMap.get(line.conclusion_id);
          if (!con) return true;
          if (con.event_type_id) {
            return !line.event_id;
          }
          if (con.code === "CGU_NO_IMPAIRMENT") {
            return !line.cgu_name?.trim() || !line.note?.trim();
          }
          return !line.note?.trim();
        }).length;

        if (incompleteCount > 0) {
          return NextResponse.json(
            {
              error: `Cannot sign off review: ${incompleteCount} indicator-flagged asset(s) still need posted entries or completed judgment notes (Spec §19).`,
            },
            { status: 400 }
          );
        }
      }

      const userId = await resolveMakerUserId();
      const patchRes = await fetch(`${API_BASE_URL}/items/asset_impairment_reviews/${reviewId}`, {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          status_id: 2, // SIGNED
          signed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
          signed_by: userId,
        }),
      });

      if (!patchRes.ok) {
        const errJson = (await patchRes.json().catch(() => ({}))) as {
          errors?: Array<{ message?: string }>;
        };
        return NextResponse.json(
          {
            error:
              errJson.errors?.[0]?.message ||
              "Failed to sign off impairment review in database.",
          },
          { status: 400 }
        );
      }

      await appendAuditLog({
        action_id: 14, // IMPAIRMENT_REVIEW
        user_id: userId,
        details: `Signed off and froze impairment review #${reviewId}`,
      });
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/impairment-review/sign-off error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
