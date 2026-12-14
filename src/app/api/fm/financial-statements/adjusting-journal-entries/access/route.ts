import { NextResponse } from "next/server";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requireAjeAccess();
    return NextResponse.json({ userId: actor.actorId, userName: actor.actorName });
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
