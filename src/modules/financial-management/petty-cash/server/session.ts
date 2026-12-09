import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const JwtHeader = z.object({ alg: z.string() });
const JwtClaims = z.object({
  sub: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(Number.MAX_SAFE_INTEGER)),
  iat: z.number().int(),
  exp: z.number().int(),
  nbf: z.number().int().optional(),
  iss: z.string().optional(),
});
const jwtPart = /^[A-Za-z0-9_-]+$/;

export function verifyPettyCashSession(token: string | undefined, now = Math.floor(Date.now() / 1000)): number | null {
  if (!token || token.length > 8192) return null;
  const secret = process.env.PETTY_CASH_VOS_JWT_SECRET;
  const durations = process.env.PETTY_CASH_VOS_ACCESS_TOKEN_LIFETIMES?.split(",").map(value => Number(value.trim()));
  const keyLength = Buffer.byteLength(secret ?? "");
  if (!secret || keyLength < 32 || !durations?.length
    || !durations.every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new Error("Petty Cash session verification is not configured.");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every(part => jwtPart.test(part))) return null;
  const [encodedHeader, encodedClaims, encodedSignature] = parts;
  // Match the HMAC algorithm selected by JJWT for the configured UTF-8 key.
  const bits = keyLength >= 64 ? 512 : keyLength >= 48 ? 384 : 256;
  try {
    const header = JwtHeader.parse(JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8")));
    if (header.alg !== `HS${bits}`) return null;
    const signature = Buffer.from(encodedSignature, "base64url");
    const expected = createHmac(`sha${bits}`, secret).update(`${encodedHeader}.${encodedClaims}`).digest();
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return null;
    const claims = JwtClaims.parse(JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8")));
    const issuer = process.env.PETTY_CASH_VOS_JWT_ISSUER?.trim() || undefined;
    if (claims.iss !== issuer || claims.exp <= now || claims.iat > now || (claims.nbf ?? 0) > now) return null;
    // The existing issuer does not carry a token-use claim. Require the deployed access
    // lifetimes, which must be different from the refresh-token lifetime.
    const lifetime = claims.exp - claims.iat;
    return durations.some(seconds => lifetime === seconds || lifetime === seconds + 1) ? claims.sub : null;
  } catch {
    return null;
  }
}
