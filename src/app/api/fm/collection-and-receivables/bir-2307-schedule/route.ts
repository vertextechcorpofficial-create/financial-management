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
  const resource = searchParams.get("resource") || "schedule";
  const quarter = searchParams.get("quarter") || "";
  const customerId = searchParams.get("customerId") || "";

  if (resource === "customers") {
    try {
      const upstream = await fetch(`${base}/api/ar-collections/customers`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      });

      const data = await readUpstreamPayload(upstream);
      if (!upstream.ok) {
        return NextResponse.json(
          {
            ok: false,
            status: upstream.status,
            message: "Failed to load customers.",
            data,
          },
          { status: upstream.status },
        );
      }

      return NextResponse.json(data);
    } catch (error: unknown) {
      console.error(
        "[BIR2307Schedule API Customers Error]:",
        error instanceof Error ? error.message : String(error),
      );
      return NextResponse.json(
        { ok: false, message: "Gateway Error" },
        { status: 502 },
      );
    }
  }

  if (resource === "export-csv") {
    const query = new URLSearchParams();
    query.set("quarter", quarter);
    query.set("customerId", customerId);

    const targetUrl = `${base}/api/ar-collections/bir-2307-schedule/export.csv?${query.toString()}`;
    try {
      const upstream = await fetch(targetUrl, {
        method: "GET",
        headers: {
          Accept: "text/csv, text/plain, */*",
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      });

      if (!upstream.ok) {
        const errData = await readUpstreamPayload(upstream);
        return NextResponse.json(
          {
            ok: false,
            status: upstream.status,
            message: "Failed to export BIR 2307 schedule CSV.",
            data: errData,
          },
          { status: upstream.status },
        );
      }

      const csvText = await upstream.text();
      const contentDisposition =
        upstream.headers.get("content-disposition") ||
        'attachment; filename="bir-2307-schedule.csv"';

      return new NextResponse(csvText, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": contentDisposition,
          "Cache-Control": "no-store",
        },
      });
    } catch (error: unknown) {
      console.error(
        "[BIR2307Schedule API Export CSV Error]:",
        error instanceof Error ? error.message : String(error),
      );
      return NextResponse.json(
        { ok: false, message: "Gateway Error" },
        { status: 502 },
      );
    }
  }

  const query = new URLSearchParams();
  if (quarter) query.set("quarter", quarter);
  if (customerId) query.set("customerId", customerId);

  const targetUrl = `${base}/api/ar-collections/bir-2307-schedule${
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
      "[BIR2307Schedule API GET Error]:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { ok: false, message: "Gateway Error" },
      { status: 502 },
    );
  }
}

export async function POST(request: NextRequest) {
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

  let collectionNo = new URL(request.url).searchParams.get("collectionNo") || "";
  if (!collectionNo) {
    try {
      const body = (await request.json()) as { collectionNo?: unknown };
      if (typeof body?.collectionNo === "string") {
        collectionNo = body.collectionNo.trim();
      }
    } catch {
      // ignore empty body
    }
  }

  if (!collectionNo) {
    return NextResponse.json(
      { ok: false, message: "collectionNo is required." },
      { status: 400 },
    );
  }

  const targetUrl = `${base}/api/ar-collections/bir-2307-schedule/${encodeURIComponent(
    collectionNo,
  )}/verify`;

  try {
    const upstream = await fetch(targetUrl, {
      method: "POST",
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
          : null) ||
        (upstream.status === 409
          ? "Certificate is already verified or belongs to a voided/dishonored receipt."
          : `Verification failed (${upstream.status}).`);

      return NextResponse.json(
        { ok: false, status: upstream.status, message: msg, data },
        { status: upstream.status },
      );
    }

    return NextResponse.json(data ?? { ok: true });
  } catch (error: unknown) {
    console.error(
      "[BIR2307Schedule API POST Verify Error]:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { ok: false, message: "Gateway Error" },
      { status: 502 },
    );
  }
}
