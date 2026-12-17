import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COOKIE_NAME = "vos_access_token";

function getSpringBaseUrl(): string | null {
  const base = process.env.SPRING_API_BASE_URL?.trim().replace(/\/$/, "");
  return base || null;
}

async function readUpstreamPayload(upstream: Response): Promise<unknown> {
  const contentType = upstream.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      return await upstream.json();
    } catch {
      return null;
    }
  }
  const text = await upstream.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;

  if (!token) {
    return NextResponse.json(
      { ok: false, message: "Unauthorized: Missing access token" },
      { status: 401 },
    );
  }

  const base = getSpringBaseUrl();
  if (!base) {
    return NextResponse.json(
      { ok: false, message: "SPRING_API_BASE_URL is not configured." },
      { status: 500 },
    );
  }

  const { searchParams } = new URL(request.url);
  const date = searchParams.get("date");

  const query = new URLSearchParams();
  if (date) query.set("date", date);

  const targetUrl = `${base}/api/ar-collections/daily-collections${
    query.toString() ? `?${query.toString()}` : ""
  }`;

  try {
    const upstream = await fetch(targetUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });

    const data = await readUpstreamPayload(upstream);

    if (!upstream.ok) {
      const msg =
        (data &&
        typeof data === "object" &&
        "message" in data &&
        typeof (data as { message?: unknown }).message === "string"
          ? (data as { message: string }).message
          : null) || `Upstream request failed (${upstream.status}).`;

      return NextResponse.json(
        { ok: false, status: upstream.status, message: msg, data },
        { status: upstream.status },
      );
    }

    return NextResponse.json(data);
  } catch (error: unknown) {
    console.error(
      "[DailyCollections API GET Error]:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { ok: false, message: "Gateway Error" },
      { status: 502 },
    );
  }
}
