// Trusted shared shell endpoint (Rule 2 exception, documented decision): stays in the Petty
// Cash API folder — do not promote app-wide; workspace routes may import the shared helpers.
import { NextRequest, NextResponse } from "next/server";
import { isPettyCashWorkspace } from "@/modules/financial-management/petty-cash/types";
import { withDirectusPettyCashAccess } from "../../_directus-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, { params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  if (!isPettyCashWorkspace(workspace)) return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Petty Cash workspace.", requestId: crypto.randomUUID() }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return withDirectusPettyCashAccess(request, workspace, access => access.context.workspaces.find(item => item.key === workspace));
}
