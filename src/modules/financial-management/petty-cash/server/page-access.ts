// Trusted shared kernel (Rule 2 exception, documented decision): stays in the Petty Cash
// feature folder — do not promote app-wide; sibling workspaces may import this file.
import "server-only";

import { pettyCashAccess } from "./access";
import { readPettyCashSession } from "./session";
import type { PettyCashWorkspaceKey } from "../types";

/**
 * Server-side Petty Cash page gate (Rule 3): session + module access are verified
 * before any shell renders. 401 = unauthenticated/deleted/blocked (send to login),
 * 403 = separated or workspace not granted (no partial shell access).
 */
export async function pettyCashPageAccess(workspace?: PettyCashWorkspaceKey) {
  const signal = new AbortController().signal;
  try {
    const session = await readPettyCashSession(signal);
    if (session.status !== 200) return { status: 401 } as const;
    const access = await pettyCashAccess(session.actorId, signal);
    if (access.status !== 200) return access;
    if (workspace && !access.context.workspaces.some(item => item.key === workspace)) return { status: 403 } as const;
    if (!workspace && !access.context.workspaces.length) return { status: 403 } as const;
    return access;
  } catch {
    return { status: 503 } as const;
  }
}
