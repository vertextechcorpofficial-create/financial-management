// Trusted shared kernel (Rule 2 exception, documented decision): stays in the Petty Cash
// feature folder — do not promote app-wide; sibling workspaces may import this file.
import "server-only";

import { cookies } from "next/headers";
import { z } from "zod";
import { COOKIE_NAME, REFRESH_COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";
import { proxySpring, refreshedAccessToken } from "@/app/api/fm/financial-statements/adjusting-journal-entries/_spring";

const Actor = z.object({ id: z.number().int().positive() });

function readVosAccessClaims(token: string) {
  if (token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  const claims = decodeJwtPayload(token);
  if (!claims || typeof claims.iat !== "number" || typeof claims.exp !== "number"
    || !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)) return null;
  // VOS issues standard and Remember Me access tokens without a token-use claim.
  // Classify the token here and leave signature and expiration verification to VOS.
  const lifetime = claims.exp - claims.iat;
  return [86400, 2592000].some(seconds => lifetime === seconds || lifetime === seconds + 1)
    ? { iat: claims.iat, exp: claims.exp }
    : null;
}

export async function readPettyCashSession(signal: AbortSignal, tokenOverride?: string) {
  const cookieStore = await cookies();
  const token = tokenOverride ?? cookieStore.get(COOKIE_NAME)?.value;
  const setCookies: string[] = [];
  if (token ? !readVosAccessClaims(token) : !cookieStore.get(REFRESH_COOKIE_NAME)?.value)
    return { status: 401, setCookies } as const;

  const session = await proxySpring("/auth/me", { signal }, token, 10_000);
  setCookies.push(...session.headers.getSetCookie());
  if ([401, 403, 404].includes(session.status)) return { status: 401, setCookies } as const;
  if (!session.ok) return { status: 503, setCookies } as const;

  const verifiedToken = refreshedAccessToken(session) ?? token;
  const claims = verifiedToken ? readVosAccessClaims(verifiedToken) : null;
  const now = Math.floor(Date.now() / 1000);
  if (!claims || claims.iat > now || claims.exp <= now) return { status: 401, setCookies: [] } as const;
  const actor = Actor.safeParse(await session.json().catch(() => null));
  if (!actor.success) return { status: 503, setCookies } as const;
  return { status: 200, actorId: actor.data.id, setCookies } as const;
}
