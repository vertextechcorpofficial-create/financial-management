import { NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { listAccounts } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAjeAccess();
    return NextResponse.json(await listAccounts());
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
