import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import {
    listOverpaymentReclassificationCandidates,
} from "@/modules/financial-management/treasury/collection-posting/settlement/server/overpayment-reclassification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
    const token = (await cookies()).get("vos_access_token")?.value;
    if (!token) {
        return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
    }
    try {
        const rows = await listOverpaymentReclassificationCandidates();
        return NextResponse.json({ success: true, data: rows });
    } catch (error) {
        console.error("[BFF GET Overpayment Reclassification Overages]", error);
        return NextResponse.json(
            { success: false, message: "Customer deposit overages could not be loaded. Please retry." },
            { status: 502 },
        );
    }
}
