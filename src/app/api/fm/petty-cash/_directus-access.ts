// Trusted shared access helper (Rule 2 exception, documented decision): stays in the Petty
// Cash API folder — do not promote app-wide; workspace routes may import this file.
import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { pettyCashAccess } from "@/modules/financial-management/petty-cash/server/access";
import { readPettyCashSession } from "@/modules/financial-management/petty-cash/server/session";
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
  let setCookies: readonly string[] = [];
  function withSessionCookies(response: Response) {
    if (!setCookies.length) return response;
    const headers = new Headers(response.headers);
    for (const cookie of setCookies) headers.append("Set-Cookie", cookie);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  function error(status: keyof typeof errors) {
    const [code, message] = errors[status];
    return withSessionCookies(NextResponse.json({ code, message, requestId }, { status, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }));
  }
  try {
    const session = await readPettyCashSession(request.signal);
    setCookies = session.setCookies;
    if (session.status !== 200) return error(session.status);
    const access = await pettyCashAccess(session.actorId, request.signal);
    if (access.status !== 200) return error(access.status);
    if (workspace && !access.context.workspaces.some(item => item.key === workspace)) return error(403);
    const data = await read(access);
    return withSessionCookies(data instanceof Response ? data : NextResponse.json(data, { headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }));
  } catch (cause) {
    // Domain errors carry {status, message, code}; preserve client errors instead of
    // collapsing every handler throw into a generic 503.
    const shaped = cause as { status?: unknown; message?: unknown; code?: unknown; fieldErrors?: unknown };
    if (typeof shaped?.status === "number" && shaped.status >= 400 && shaped.status < 500 && typeof shaped.message === "string") {
      return withSessionCookies(NextResponse.json(
        { code: typeof shaped.code === "string" ? shaped.code : "REQUEST_FAILED", message: shaped.message, requestId,
          ...(shaped.fieldErrors && typeof shaped.fieldErrors === "object" ? { fieldErrors: shaped.fieldErrors } : {}) },
        { status: shaped.status, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } },
      ));
    }
    return error(503);
  }
}
