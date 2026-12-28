import "server-only";

import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";
import {
  CustomerMasterlistHttpError,
  directusRequest,
  fetchDirectusRows,
  getDirectusConfig,
  parseFlag,
  type AuthenticatedActor,
  type DirectusConfig,
} from "../../customer-masterlist/server/directusClient";
import type { WorkflowActorView, WorkflowRole } from "../production";

export interface WorkflowAuth {
  config: DirectusConfig;
  actor: AuthenticatedActor & WorkflowActorView;
}

function roleName(value: unknown): WorkflowRole {
  const role = typeof value === "string" ? value.toUpperCase().replace(/[\s-]+/g, "_") : "";
  if (role === "ADMIN" || role.includes("ADMIN")) return "ADMIN";
  if (role.includes("GENERAL") || role === "GM") return "GM";
  if (role.includes("FINANCE") || role === "FM" || role.includes("MANAGER")) return "FM";
  if (role.includes("ACCOUNT") || role === "AR") return "AR";
  if (role.includes("CASH")) return "CASH";
  if (role.includes("CUSTOMER") || role === "CSR") return "CSR";
  return "USER";
}

function asPositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function authenticateWorkflowActor(modulePath: string): Promise<WorkflowAuth> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  const claims = token ? decodeJwtPayload(token) : null;
  const claimedUserId = asPositiveInt(claims?.id ?? claims?.user_id ?? claims?.sub);
  if (!claims || (claims.exp && claims.exp * 1000 <= Date.now())) {
    throw new CustomerMasterlistHttpError("Sign in again.", 401);
  }

  const config = getDirectusConfig();
  type DirectusUser = {
    user_id: number;
    user_fname?: string | null;
    user_lname?: string | null;
    user_email?: string | null;
    role?: string | null;
    isAdmin?: unknown;
    is_deleted?: unknown;
    is_blocked?: unknown;
    company_id?: number | string | null;
  };
  const userFields = "user_id,user_fname,user_lname,user_email,role,isAdmin,is_deleted,is_blocked,company_id";
  let users = claimedUserId
    ? await fetchDirectusRows<DirectusUser>(config, `items/user?fields=${userFields}&filter[user_id][_eq]=${claimedUserId}&limit=1`)
    : [];
  if (!users[0] && typeof claims.email === "string" && claims.email.trim()) {
    users = await fetchDirectusRows<DirectusUser>(
      config,
      `items/user?fields=${userFields}&filter[user_email][_eq]=${encodeURIComponent(claims.email.trim())}&limit=1`,
    );
  }
  const user = users[0];
  if (!user) throw new CustomerMasterlistHttpError("An active authoritative user record is required.", 403);
  const userId = asPositiveInt(user?.user_id) || claimedUserId;
  if (!userId) throw new CustomerMasterlistHttpError("Sign in again.", 401);
  if (user && (parseFlag(user.is_deleted) || parseFlag(user.is_blocked))) {
    throw new CustomerMasterlistHttpError("Account is inactive or blocked.", 403);
  }

  const isAdmin =
    roleName(user.role) === "ADMIN" || parseFlag(user.isAdmin);
  const moduleRows = await fetchDirectusRows<{ id: number }>(
    config,
    `items/modules?fields=id&filter[base_path][_eq]=${encodeURIComponent(modulePath)}&filter[status][_eq]=active&limit=1`,
  );
  if (!isAdmin && !moduleRows[0]) throw new CustomerMasterlistHttpError("An active module authorization is required.", 403);
  if (!isAdmin && moduleRows[0]) {
    const access = await fetchDirectusRows<{ module_id: number }>(
      config,
      `items/user_access_modules?fields=module_id&filter[module_id][_eq]=${moduleRows[0].id}&filter[user_id][_eq]=${userId}&limit=1`,
    );
    if (!access.length) throw new CustomerMasterlistHttpError("Module access is required.", 403);
  }

  const role = isAdmin ? "ADMIN" : roleName(user.role);
  const name =
    [user?.user_fname, user?.user_lname].filter((part): part is string => !!part?.trim()).join(" ") ||
    (typeof claims.email === "string" ? claims.email : user?.user_email) ||
    `User #${userId}`;
  const companyId = asPositiveInt(user?.company_id);
  return {
    config,
    actor: {
      userId,
      id: userId,
      userName: name,
      name,
      email: user?.user_email || (typeof claims.email === "string" ? claims.email : ""),
      companyId,
      isAdmin,
      role,
      businessDate: new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila" }).format(new Date()),
    },
  };
}

export function requireWorkflowRole(actor: WorkflowAuth["actor"], roles: WorkflowRole[]) {
  if (actor.isAdmin || roles.includes(actor.role)) return;
  throw new CustomerMasterlistHttpError("This action is not permitted for your role.", 403);
}

export function assertMutationOrigin(request: NextRequest) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new CustomerMasterlistHttpError("JSON request body required.", 415);
  }
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host && origin !== `https://${host}` && origin !== `http://${host}`) {
    throw new CustomerMasterlistHttpError("Invalid request origin.", 403);
  }
}

export function workflowError(error: unknown, fallback = "The live workflow is unavailable.") {
  const status = error instanceof CustomerMasterlistHttpError ? error.status : 503;
  const message = error instanceof CustomerMasterlistHttpError ? error.message : fallback;
  if (status >= 500 && !(error instanceof CustomerMasterlistHttpError)) {
    console.error("[collection-workflow]", error instanceof Error ? error.message : String(error));
  }
  const code = error instanceof CustomerMasterlistHttpError ? error.code : undefined;
  return NextResponse.json({ ok: false, error: message, ...(code ? { code } : {}) }, { status, headers: { "Cache-Control": "no-store" } });
}

export { directusRequest };
