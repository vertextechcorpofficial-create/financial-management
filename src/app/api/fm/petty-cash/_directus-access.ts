import "server-only";

import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { COOKIE_NAME } from "@/lib/auth-utils";
import { pettyCashAccess } from "@/modules/financial-management/petty-cash/server/access";
import { verifyPettyCashSession } from "@/modules/financial-management/petty-cash/server/session";
import type { PettyCashWorkspaceKey } from "@/modules/financial-management/petty-cash/types";

const errors = {
  401: ["UNAUTHENTICATED", "Your session expired. Please sign in again."],
  403: ["ACCESS_DENIED", "You do not have access to this Petty Cash workspace."],
  503: ["FOUNDATION_UNAVAILABLE", "The Petty Cash data service is temporarily unavailable. Please retry."],
} as const;

export async function withDirectusPettyCashAccess(
  request: NextRequest,
  workspace: PettyCashWorkspaceKey | null,
  read: (access: Extract<Awaited<ReturnType<typeof pettyCashAccess>>, { status: 200 }>) => unknown | Promise<unknown>,
) {
  const requestId = crypto.randomUUID();
  function error(status: keyof typeof errors) {
    const [code, message] = errors[status];
    return NextResponse.json({ code, message, requestId }, { status, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
  }
  try {
    const token = (await cookies()).get(COOKIE_NAME)?.value;
    const actorId = verifyPettyCashSession(token);
    if (!actorId) return error(401);
    const access = await pettyCashAccess(actorId, request.signal);
    if (access.status !== 200) return error(access.status);
    if (workspace && !access.context.workspaces.some(item => item.key === workspace)) return error(403);
    const data = await read(access);
    return data instanceof Response ? data : NextResponse.json(data, { headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } });
  } catch {
    return error(503);
  }
}
