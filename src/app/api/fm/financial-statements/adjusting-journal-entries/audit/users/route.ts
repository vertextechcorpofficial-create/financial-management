import { NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { auditUsers } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAjeAccess();
    return NextResponse.json(await auditUsers());
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
