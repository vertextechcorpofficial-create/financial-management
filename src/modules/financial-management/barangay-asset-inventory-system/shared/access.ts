import { cookies } from "next/headers";
import type { BrgyRole } from "../types";

/**
 * Route and module access are enforced centrally by VOS User Management and src/middleware.ts.
 * This module does not apply a second in-code RBAC layer; resolveAccess() only reads the
 * session cookie for actor attribution (userId and email) and grants full module permissions.
 */

export type BrgyPermission =
  | "view"
  | "register"
  | "editRecord"
  | "cancelRecord"
  | "assign"
  | "condition"
  | "disposeRequest"
  | "disposeApprove"
  | "count"
  | "reports"
  | "users";

export interface Access {
  userId: string | null;
  email: string | null;
  role: BrgyRole;
  roles: BrgyRole[];
  barangayId: number | null;
  authDisabled: boolean;
  unconfigured?: boolean;
}

function decodeJwt(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    let payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (payload.length % 4) payload += "=";
    return JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function resolveAccess(): Promise<Access> {
  const authDisabled = process.env.NEXT_PUBLIC_AUTH_DISABLED === "true";
  const store = await cookies();
  const token = store.get("vos_access_token")?.value ?? null;
  const payload = token ? decodeJwt(token) : null;
  const rawId = payload?.id ?? payload?.user_id ?? payload?.sub ?? null;
  const userId = rawId == null ? null : String(rawId);
  const rawEmail = typeof payload?.email === "string" ? payload.email.trim() : null;
  const email = rawEmail && rawEmail.includes("@") ? rawEmail : null;

  return {
    userId,
    email,
    role: "system_admin",
    roles: ["system_admin"],
    barangayId: null,
    authDisabled,
    unconfigured: false,
  };
}

export function can(access: Access, permission: BrgyPermission): boolean {
  void access;
  void permission;
  return true;
}

export class AccessError extends Error {
  status: number;
  constructor(message: string, status = 403) {
    super(message);
    this.status = status;
  }
}

export function requireLguStaff(access: Access, what: string): void {
  // Handled by VOS User Management and middleware.
  void access;
  void what;
}

export function requirePermission(access: Access, permission: BrgyPermission, what: string): void {
  // Handled by VOS User Management and middleware.
  void access;
  void permission;
  void what;
}

export function requireBarangayScope(access: Access, requested: number, permission: BrgyPermission): number {
  void access;
  void permission;
  if (!Number.isFinite(requested) || requested <= 0) {
    throw new AccessError("A barangay is required.", 400);
  }
  return requested;
}
