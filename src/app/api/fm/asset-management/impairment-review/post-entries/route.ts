import { NextResponse } from "next/server";
import { appendAuditLog } from "@/modules/financial-management/asset-management/registration/services/asset";
import {
  resolveMakerUserId,
  shouldRequireApproval,
} from "@/app/api/fm/asset-management/_lib/approvalPolicy";
import {
  hasPas1654Warning,
  validateReviewLine,
} from "@/modules/financial-management/asset-management/impairment-review/validation";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

interface DirectusLineItem {
  id: number;
  review_id: number;
  asset_id: number;
  carrying_amount?: number | string | null;
  is_obsolete?: number | boolean | null;
  conclusion_id?: number | null;
  fvlcd?: number | string | null;
  viu?: number | string | null;
  fvlcts?: number | string | null;
  cgu_name?: string | null;
  new_remaining_months?: number | null;
  new_residual_value?: number | string | null;
  event_id?: number | null;
  note?: string | null;
}

interface DirectusConclusionItem {
  id: number;
  code?: string;
  name: string;
  event_type_id?: number | null;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { review_id?: number };
    const reviewId = body.review_id;
    if (!reviewId) {
      return NextResponse.json({ error: "review_id is required" }, { status: 400 });
    }

    const validUserId = await resolveMakerUserId();

    let postedCount = 0;

    if (API_BASE_URL) {
      // 1. Fetch review date
      const revRes = await fetch(`${API_BASE_URL}/items/asset_impairment_reviews/${reviewId}`, {
        headers: AUTH_HEADERS,
        cache: "no-store",
      });
      if (!revRes.ok) {
        return NextResponse.json({ error: "Impairment review not found in database." }, { status: 404 });
      }
      const revJson = (await revRes.json()) as { data?: { review_date?: string } };
      const reviewDate = revJson.data?.review_date
        ? revJson.data.review_date.split("T")[0]
        : new Date().toISOString().split("T")[0];

      // 2. Fetch conclusions to map event_type_id
      const conRes = await fetch(`${API_BASE_URL}/items/asset_impairment_conclusions`, {
        headers: AUTH_HEADERS,
        cache: "no-store",
      });
      const conJson = (await conRes.json()) as { data?: DirectusConclusionItem[] };
      const conMap = new Map<number, DirectusConclusionItem>();
      if (Array.isArray(conJson.data)) {
        conJson.data.forEach((c) => conMap.set(c.id, c));
      }

      // 3. Fetch concluded lines that have NOT been posted yet (event_id IS NULL prevents duplicates!)
      const lineRes = await fetch(
        `${API_BASE_URL}/items/asset_impairment_review_lines?filter[review_id][_eq]=${reviewId}&filter[conclusion_id][_nnull]=true&filter[event_id][_null]=true&limit=500`,
        { headers: AUTH_HEADERS, cache: "no-store" }
      );
      const lineJson = (await lineRes.json()) as { data?: DirectusLineItem[] };

      if (Array.isArray(lineJson.data)) {
        for (const line of lineJson.data) {
          if (!line.conclusion_id || line.event_id) continue;
          const con = conMap.get(line.conclusion_id);
          const eventTypeId = con?.event_type_id;
          if (!eventTypeId) continue;

          const carryingAmount = Number(line.carrying_amount || 0);
          const fvlcd = line.fvlcd !== null && line.fvlcd !== undefined ? Number(line.fvlcd) : null;
          const viu = line.viu !== null && line.viu !== undefined ? Number(line.viu) : null;
          const fvlcts = line.fvlcts !== null && line.fvlcts !== undefined ? Number(line.fvlcts) : null;
          const newRemainingMonths =
            line.new_remaining_months !== null && line.new_remaining_months !== undefined
              ? Number(line.new_remaining_months)
              : null;
          const newResidualValue =
            line.new_residual_value !== null && line.new_residual_value !== undefined
              ? Number(line.new_residual_value)
              : null;

          // Strict Validation Alignment: Never post a row that fails validation
          const validation = validateReviewLine(
            {
              conclusion_id: line.conclusion_id,
              conclusion_code: con?.code || null,
              event_id: line.event_id ?? null,
              carrying_amount: carryingAmount,
              is_obsolete: Boolean(line.is_obsolete),
              fvlcd,
              viu,
              fvlcts,
              cgu_name: line.cgu_name || null,
              new_remaining_months: newRemainingMonths,
              new_residual_value: newResidualValue,
              notes: line.note || null,
            },
            con?.code || null
          );
          if (!validation.isValid) {
            return NextResponse.json(
              {
                error: `Validation failed on asset #${line.asset_id}: ${validation.errors[0] || "Incomplete or invalid conclusion."}`,
              },
              { status: 400 }
            );
          }

          // Compute actual IAS 36 / IAS 16 financial impact
          let impact = 0;
          if (eventTypeId === 1) {
            const recoverable = Math.max(fvlcd ?? 0, viu ?? 0);
            // If recoverable >= carrying amount -> No impairment loss; no accounting entry is required
            if (recoverable >= carryingAmount) {
              continue;
            }
            impact = Number((recoverable - carryingAmount).toFixed(2));
          } else if (eventTypeId === 5) {
            impact = Number(Math.min(0, (fvlcts ?? carryingAmount) - carryingAmount).toFixed(2));
          } else if (eventTypeId === 6) {
            impact = Number((-carryingAmount).toFixed(2));
          }

          const needsApproval = await shouldRequireApproval(eventTypeId, impact);
          const statusId = needsApproval ? 1 : 2; // 1 = PENDING, 2 = APPROVED
          const pas1654Note =
            eventTypeId === 3 &&
            hasPas1654Warning(
              { carrying_amount: carryingAmount, new_residual_value: newResidualValue },
              "REVISE_ESTIMATE"
            )
              ? " [PAS 16.54: Depreciation halted while residual >= carrying amount]"
              : "";

          const evBody: Record<string, unknown> = {
            asset_id: line.asset_id,
            event_type_id: eventTypeId,
            event_source_id: 5, // IMPAIRMENT_REVIEW
            event_date: reviewDate,
            status_id: statusId,
            carrying_amount_before: carryingAmount,
            impact,
            remarks: `${line.note || `Impairment review: ${con?.name || "Concluded"}`}${pas1654Note}`,
            maker_id: validUserId,
            row_version: 0,
          };

          if (fvlcd !== null) evBody.fvlcd = fvlcd;
          if (viu !== null) evBody.viu = viu;
          if (fvlcts !== null) evBody.fvlcts = fvlcts;
          if (line.new_remaining_months) evBody.new_remaining_months = line.new_remaining_months;
          if (line.new_residual_value !== null && line.new_residual_value !== undefined) {
            evBody.new_residual_value = Number(line.new_residual_value);
          }

          const evRes = await fetch(`${API_BASE_URL}/items/asset_events`, {
            method: "POST",
            headers: AUTH_HEADERS,
            body: JSON.stringify(evBody),
          });

          if (!evRes.ok) {
            const errJson = (await evRes.json().catch(() => ({}))) as {
              errors?: Array<{ message?: string }>;
            };
            return NextResponse.json(
              {
                error:
                  errJson.errors?.[0]?.message ||
                  `Failed to create accounting event for asset #${line.asset_id}.`,
              },
              { status: 400 }
            );
          }

          const evData = (await evRes.json()) as { data?: { id: number } };
          const evId = evData.data?.id;
          if (evId) {
            await fetch(`${API_BASE_URL}/items/asset_impairment_review_lines/${line.id}`, {
              method: "PATCH",
              headers: AUTH_HEADERS,
              body: JSON.stringify({ event_id: evId }),
            });
          }
          postedCount++;
        }
      }

      if (postedCount > 0) {
        await appendAuditLog({
          action_id: 14, // IMPAIRMENT_REVIEW
          user_id: validUserId,
          details: `Posted ${postedCount} accounting event(s) from impairment review #${reviewId}`,
        });
      }
    }

    return NextResponse.json({ success: true, count: postedCount });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/impairment-review/post-entries error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
