import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";
import { ShipmentFailure, query } from "./directus";

const flag = z.union([
  z.boolean(), z.literal(1), z.literal(0), z.null(),
  z.object({ type: z.literal("Buffer"), data: z.array(z.number()) }),
]).transform(value => {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  return value.data.some(byte => byte !== 0);
});
const id = z.number().int().positive();
const WORKSPACE = { module: "consignment-shipments", path: "/fm/consignment/shipments", label: "Shipments" } as const;

export async function authorizeShipments() {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  const denied = new ShipmentFailure(403, WORKSPACE.label + " access required.");
  const expired = new ShipmentFailure(401, "Sign in again.");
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
    status: { _eq: "active" }, slug: { _in: ["consignment", WORKSPACE.module] },
  }, { pageSize: 3 });
  const parent = items.find(module => module.slug === "consignment" && module.parent_module_id === null);
  const child = items.find(module => module.slug === WORKSPACE.module && module.base_path === WORKSPACE.path);
  if (items.length !== 2 || !parent || !child || child.parent_module_id !== parent.id) throw denied;
  if (!admin) {
    const grants = await query("user_access_modules", { module_id: id }, {
      user_id: { _eq: actor }, module_id: { _eq: child.id },
    });
    if (!grants.items.length) throw denied;
  }
  return actor;
}

export async function withShipments(run: (actor: number) => Promise<unknown>) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const result = await run(await authorizeShipments());
    return result instanceof Response ? result : Response.json(result, { headers });
  } catch (error) {
    const failure = error instanceof ShipmentFailure ? error : new ShipmentFailure(503, "Shipment data is temporarily unavailable.");
    return Response.json({ message: failure.message, fieldErrors: failure.fieldErrors, preview: failure.preview }, { status: failure.status, headers });
  }
}
