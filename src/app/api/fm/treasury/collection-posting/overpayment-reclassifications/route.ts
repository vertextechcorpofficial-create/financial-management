import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

import {
    runOverpaymentReclassification,
} from "@/modules/financial-management/treasury/collection-posting/settlement/server/overpayment-reclassification";

export const runtime = "nodejs";

const MAX_APPROVAL_REFERENCE_LENGTH = 255;
const MAX_REASON_LENGTH = 1000;

export async function POST(request: NextRequest) {
    const token = (await cookies()).get("vos_access_token")?.value;
    if (!token) {
        return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
    }

    let payload: unknown;
    try {
        payload = await request.json();
    } catch {
        return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
    }

    const body = payload as Record<string, unknown>;
    const collectionDetailId = Number(body.collectionDetailId);
    if (!Number.isInteger(collectionDetailId) || collectionDetailId <= 0) {
        return NextResponse.json(
            { success: false, message: "collectionDetailId must be a positive integer." },
            { status: 400 },
        );
    }
    const approvalReference = typeof body.approvalReference === "string" ? body.approvalReference.trim() : "";
    if (!approvalReference) {
        return NextResponse.json(
            { success: false, message: "approvalReference is required." },
            { status: 400 },
        );
    }
    if (approvalReference.length > MAX_APPROVAL_REFERENCE_LENGTH) {
        return NextResponse.json(
            { success: false, message: `approvalReference must be at most ${MAX_APPROVAL_REFERENCE_LENGTH} characters.` },
            { status: 400 },
        );
    }
    let reason: string | null = null;
    if (body.reason !== undefined && body.reason !== null) {
        if (typeof body.reason !== "string") {
            return NextResponse.json(
                { success: false, message: "reason must be a string." },
                { status: 400 },
            );
        }
        const trimmed = body.reason.trim();
        if (trimmed.length > MAX_REASON_LENGTH) {
            return NextResponse.json(
                { success: false, message: `reason must be at most ${MAX_REASON_LENGTH} characters.` },
                { status: 400 },
            );
        }
        reason = trimmed || null;
    }

    return runOverpaymentReclassification(token, {
        collectionDetailId,
        approvalReference,
        reason,
    });
}
