import "server-only";
import { execute } from "./records.js";
import { cookies } from "next/headers";
import { COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";

// The app middleware verifies this cookie with the sign-in service before matching these routes.
export async function command(
  path: string,
  method = "GET",
  query: unknown = {},
  body?: unknown,
) {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  const claims = token ? decodeJwtPayload(token) : null;
  const actor = Number(claims?.sub);
  if (
    process.env.NEXT_PUBLIC_AUTH_DISABLED === "true" ||
    !claims?.exp ||
    claims.exp * 1000 <= Date.now() ||
    !Number.isSafeInteger(actor) ||
    actor <= 0
  )
    return { status: 401, error: "Sign in again." };
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "");
  const key = process.env.DIRECTUS_STATIC_TOKEN;
  const unavailable = {
    status: 503,
    error: "Collection Posting is awaiting Directus pilot setup.",
  };
  if (!base || !key) return unavailable;

  async function request(resource: string, changes?: object, verb = "GET") {
    const response = await fetch(base + "/" + resource, {
      method: verb,
      redirect: "error",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: changes ? JSON.stringify(changes) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = payload.errors?.[0]?.extensions?.code;
      if (["RECORD_NOT_UNIQUE", "VALUE_NOT_UNIQUE"].includes(code))
        throw Object.assign(
          new Error(
            "Another request changed this record. Reload and try again.",
          ),
          { status: 409 },
        );
      throw Error("Directus request failed.");
    }
    return payload.data;
  }
  try {
    const data = await execute(request, actor, path, method, query, body);
    return { status: 200, data };
  } catch (e) {
    if (
      e instanceof Error &&
      "status" in e &&
      typeof e.status === "number" &&
      [401, 403, 404, 409, 422].includes(e.status)
    )
      return { status: e.status, error: e.message };
    return unavailable;
  }
}
