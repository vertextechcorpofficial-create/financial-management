import type { NextRequest } from "next/server";
import { withDirectusPettyCashAccess } from "../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: NextRequest) {
  return withDirectusPettyCashAccess(request, null, access => access.context);
}
