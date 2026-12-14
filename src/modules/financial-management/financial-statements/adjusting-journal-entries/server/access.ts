import "server-only";

import { NextResponse } from "next/server";
import { proxySpring } from "@/app/api/fm/financial-statements/adjusting-journal-entries/_spring";
import { directusItems, AdjustingEntriesDirectusError } from "./directus";

export const AJE_PATH = "/fm/financial-statements/adjusting-journal-entries";

export class AjeAccessError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fieldErrors?: Record<string, string>
  ) {
    super(message);
    this.name = "AjeAccessError";
  }
}

/** Shared JSON error shape for every rewired AJE read route: { message } (+ fieldErrors). */
export function ajeErrorResponse(error: unknown): NextResponse {
  if (error instanceof AjeAccessError) {
    return NextResponse.json(
      {
        message: error.message,
        ...(error.fieldErrors && Object.keys(error.fieldErrors).length
          ? { fieldErrors: error.fieldErrors }
          : {}),
      },
      { status: error.status }
    );
  }
  const status =
    error !== null && typeof error === "object" && "status" in error
      ? Number((error as { status: unknown }).status)
      : NaN;
  if (Number.isSafeInteger(status) && status >= 400 && status < 600 && error instanceof Error) {
    return NextResponse.json({ message: error.message }, { status });
  }
  console.error("AJE read failed.", error);
  return NextResponse.json(
    { message: "Adjusting Journal Entries service is unavailable. Please retry." },
    { status: 502 }
  );
}

type Row = Record<string, unknown>;

function enabled(value: unknown): boolean {
  if (value !== null && typeof value === "object") {
    const buffer = value as { type?: unknown; data?: unknown };
    if (buffer.type === "Buffer" && Array.isArray(buffer.data)) return buffer.data[0] === 1;
    return false;
  }
  return value === true || value === 1 || value === "1";
}

function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

const manilaToday = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export interface AjeActor {
  actorId: number;
  actorName: string;
}

/**
 * Fail-closed access for AJE reads, mirroring ERP AdjustingEntryAccessService +
 * the petty-cash / bank-reconciliation BFF patterns:
 * trusted session identity from Spring /auth/me, then the Directus `user` row
 * (deleted/blocked -> 401, separated -> 403), then admin bypass or an active
 * `modules` grant for this workspace (exact path or any child path).
 */
export async function requireAjeAccess(): Promise<AjeActor> {
  let session: Response;
  try {
    session = await proxySpring("/auth/me", undefined, undefined, 10_000);
  } catch {
    throw new AjeAccessError(503, "Unable to validate your session. Please retry.");
  }
  if (!session.ok) {
    if ([401, 403, 404].includes(session.status)) {
      throw new AjeAccessError(401, "Please sign in again.");
    }
    throw new AjeAccessError(503, "Unable to validate your session. Please retry.");
  }
  const identity = (await session.json().catch(() => null)) as Row | null;
  const actorId = Number(identity?.id);
  if (!identity || !Number.isSafeInteger(actorId) || actorId <= 0) {
    throw new AjeAccessError(401, "Please sign in again.");
  }

  let users: Row[];
  try {
    users = await directusItems<Row>(
      "user",
      new URLSearchParams({
        fields: "user_fname,user_mname,user_lname,role,isAdmin,is_deleted,is_blocked,separation_date",
        filter: JSON.stringify({ user_id: { _eq: actorId } }),
        limit: "1",
      })
    );
  } catch (error) {
    if (error instanceof AdjustingEntriesDirectusError) throw new AjeAccessError(503, "Unable to validate your session. Please retry.");
    throw error;
  }
  const user = users[0];
  if (!user || enabled(user.is_deleted) || enabled(user.is_blocked)) {
    throw new AjeAccessError(401, "An active ERP account is required. Please sign in again.");
  }
  const separationDate = text(user.separation_date).slice(0, 10);
  if (separationDate && separationDate <= manilaToday.format(new Date())) {
    throw new AjeAccessError(403, "This account is no longer active.");
  }

  const actorName =
    [user.user_fname, user.user_mname, user.user_lname].map(text).filter(Boolean).join(" ") ||
    [identity.firstName, identity.lastName].map(text).filter(Boolean).join(" ") ||
    text(identity.email) ||
    `User #${actorId}`;

  const admin = enabled(user.isAdmin) || text(user.role).toUpperCase() === "ADMIN";
  if (!admin) {
    const modules = await directusItems<Row>(
      "modules",
      new URLSearchParams({
        fields: "id,base_path",
        filter: JSON.stringify({
          status: { _eq: "active" },
          _or: [
            { base_path: { _eq: AJE_PATH } },
            { base_path: { _starts_with: `${AJE_PATH}/` } },
          ],
        }),
        limit: "-1",
      })
    );
    const moduleIds = modules.map((row) => Number(row.id)).filter((id) => Number.isSafeInteger(id) && id > 0);
    const grants =
      moduleIds.length === 0
        ? []
        : await directusItems<Row>(
            "user_access_modules",
            new URLSearchParams({
              fields: "module_id",
              filter: JSON.stringify({
                user_id: { _eq: actorId },
                module_id: { _in: moduleIds },
              }),
              limit: "-1",
            })
          );
    const allowed = new Set(grants.map((grant) => Number(grant.module_id)));
    if (!moduleIds.some((id) => allowed.has(id))) {
      throw new AjeAccessError(403, "You do not have access to Adjusting Journal Entries.");
    }
  }

  return { actorId, actorName };
}
