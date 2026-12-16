// Trusted shared shell endpoint (Rule 2 exception, documented decision): stays in the Petty
// Cash API folder — do not promote app-wide; workspace routes may import the shared helpers.
import type { NextRequest } from "next/server";
import { withDirectusPettyCashAccess } from "../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: NextRequest) {
  return withDirectusPettyCashAccess(request, null, access => access.context);
}
