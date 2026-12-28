import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";
import { ConsigneeFailure, query } from "./directus";

const flag = z.union([
  z.boolean(), z.literal(1), z.literal(0), z.null(),
  z.object({ type: z.literal("Buffer"), data: z.array(z.number()) }),
]).transform(value => {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  return value.data.some(byte => byte !== 0);
});
const id = z.number().int().positive();

export type ConsigneeWorkspace = "consignees" | "submissions" | "approvals";
const WORKSPACES = {
  consignees: { module: "consignment-consignees", path: "/fm/consignment/consignees", label: "Consignees" },
  submissions: { module: "consignment-my-submissions", path: "/fm/consignment/my-submissions", label: "My Submissions" },
  approvals: { module: "consignment-approvals", path: "/fm/consignment/approvals", label: "Approvals" },
} as const;

export async function authorizeConsignees(workspace: ConsigneeWorkspace = "consignees") {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  const labels = WORKSPACES[workspace];
  const denied = new ConsigneeFailure(403, labels.label + " access required.");
  const expired = new ConsigneeFailure(401, "Sign in again.");
  if (!token) throw expired;
  const base = process.env.SPRING_API_BASE_URL?.replace(/\/+$/, "");
  if (!base) throw new Error("Session service unavailable");
  const session = await fetch(base + "/auth/me", {
    headers: { Authorization: "Bearer " + token }, cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  if ([401, 403, 404].includes(session.status)) throw expired;
  if (!session.ok) throw new Error("Session service unavailable");
  const actor = id.parse((await session.json()).id);
  const { items: [user] } = await query("user", {
    user_id: id, role: z.string().nullable(), isAdmin: flag, is_deleted: flag, is_blocked: flag, separation_date: z.string().nullable(),
  }, { user_id: { _eq: actor } });
  if (!user || user.user_id !== actor || user.is_blocked || user.is_deleted || user.separation_date) throw expired;
  const admin = user.role === "ADMIN" || !!user.isAdmin;
  if (!admin && !decodeJwtPayload(token)?.subsystems?.includes("fm")) throw denied;
  const { items } = await query("modules", {
    id, slug: z.string(), parent_module_id: id.nullable(), base_path: z.string().nullable(),
  }, {
    subsystem_id: { slug: { _eq: "fm" }, status: { _eq: "active" } },
    status: { _eq: "active" }, slug: { _in: ["consignment", labels.module] },
  }, { pageSize: 3 });
  const parent = items.find(m => m.slug === "consignment" && m.parent_module_id === null);
  const child = items.find(m => m.slug === labels.module && m.base_path === labels.path);
  if (items.length !== 2 || !parent || !child || child.parent_module_id !== parent.id) throw denied;
  if (!admin) {
    const grants = await query("user_access_modules", { module_id: id }, {
      user_id: { _eq: actor }, module_id: { _eq: child.id },
    });
    if (!grants.items.length) throw denied;
  }
  return actor;
}

export async function withConsignees(run: (actor: number) => Promise<unknown>, workspace: ConsigneeWorkspace = "consignees") {
  const headers = { "Cache-Control": "no-store" };
  try {
    const result = await run(await authorizeConsignees(workspace));
    return result instanceof Response ? result : Response.json(result, { headers });
  } catch (error) {
    const failure = error instanceof ConsigneeFailure ? error : new ConsigneeFailure(503, "Consignee data is temporarily unavailable.");
    return Response.json({ message: failure.message, fieldErrors: failure.fieldErrors }, { status: failure.status, headers });
  }
}
