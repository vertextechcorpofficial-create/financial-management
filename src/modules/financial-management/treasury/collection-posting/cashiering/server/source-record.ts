import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  REFRESH_PATH,
  getCookieOptions,
  pickTokenFromPayload,
} from "@/lib/auth-utils";

import { getSpringBaseUrl } from "@/modules/financial-management/treasury/server/spring";

type RefreshedToken = {
  accessToken: string;
  refreshToken?: string;
};

async function refreshAccessToken(refreshToken: string): Promise<RefreshedToken | null> {
  const refreshRes = await fetch(`${getSpringBaseUrl()}/auth/refresh`, {
    method: "POST",
    headers: {
      Cookie: `${REFRESH_COOKIE_NAME}=${refreshToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!refreshRes.ok) return null;

  const data = await refreshRes.json().catch(() => null) as Record<string, unknown> | null;
  const accessToken = pickTokenFromPayload(data);
  if (!accessToken) return null;

  const setCookies = refreshRes.headers.getSetCookie();
  const refreshCookieStr = setCookies.find((cookie) => cookie.startsWith(`${REFRESH_COOKIE_NAME}=`));
  const nextRefreshToken = refreshCookieStr?.split(";")[0]?.split("=")[1];

  return {
    accessToken,
    ...(nextRefreshToken ? { refreshToken: nextRefreshToken } : {}),
  };
}

function attachRefreshedCookies(response: NextResponse, refreshed: RefreshedToken | null) {
  if (!refreshed) return;

  response.cookies.set({
    name: COOKIE_NAME,
    value: refreshed.accessToken,
    ...getCookieOptions(true, "/"),
  });

  if (refreshed.refreshToken) {
    response.cookies.set({
      name: REFRESH_COOKIE_NAME,
      value: refreshed.refreshToken,
      ...getCookieOptions(true, REFRESH_PATH),
    });
  }
}

export async function readSpringCollectionSource(id: string, signal: AbortSignal) {
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE_NAME)?.value;
  let token = cookieStore.get(COOKIE_NAME)?.value;
  let refreshed: RefreshedToken | null = null;
  const query = new URLSearchParams({ type: "Collection", id });
  const url = `${getSpringBaseUrl()}/api/journal-entry/drill-down/source-record?${query}`;
  const readSource = (accessToken: string) => fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });

  try {
    if (!token && refreshToken) {
      refreshed = await refreshAccessToken(refreshToken);
      token = refreshed?.accessToken;
    }
    if (!token) return NextResponse.json({ message: "Please sign in to inspect this record." }, { status: 401 });

    let upstream = await readSource(token);
    if (upstream.status === 401 && refreshToken) {
      refreshed = await refreshAccessToken(refreshToken);
      if (refreshed?.accessToken) upstream = await readSource(refreshed.accessToken);
    }

    const body = await upstream.text();
    const response = new NextResponse(body || null, {
      status: upstream.status,
      headers: body ? { "Content-Type": upstream.headers.get("Content-Type") || "application/json" } : undefined,
    });
    const retryAfter = upstream.headers.get("Retry-After");
    if (retryAfter) response.headers.set("Retry-After", retryAfter);
    attachRefreshedCookies(response, refreshed);
    return response;
  } catch {
    return NextResponse.json({ message: "Unable to load the source record. Please retry." }, { status: 502 });
  }
}
