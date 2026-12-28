import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { COOKIE_NAME } from "@/lib/auth-utils";
import { sanitizeErpPayload } from "../_lib/sanitizeErp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function resolveErpBaseUrl(): string | null {
  const configured = (process.env.SPRING_API_BASE_URL || "").trim().replace(/\/+$/, "");
  return configured || null;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const period = (url.searchParams.get("period") ?? "").trim();

  if (!PERIOD_RE.test(period)) {
    return NextResponse.json(
      {
        success: false,
        error: "Some fields need attention.",
        fieldErrors: { period: ["Use a month like 2026-11."] },
      },
      { status: 400 },
    );
  }

  const cookieStore = await cookies();
  const bearerToken = cookieStore.get(COOKIE_NAME)?.value;
  if (!bearerToken) {
    return NextResponse.json(
      { success: false, error: "Sign in to load live ERP KPI readings." },
      { status: 401 },
    );
  }

  const baseUrl = resolveErpBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      { success: false, error: "SPRING_API_BASE_URL is not configured." },
      { status: 500 },
    );
  }
  const companyCode = (url.searchParams.get("companyCode") ?? "").trim();
  const qs = new URLSearchParams({ period });
  if (companyCode) qs.set("companyCode", companyCode);
  const targetUrl = `${baseUrl}/api/management-analytics/kpi-readings?${qs.toString()}`;

  try {
    const upstream = await fetch(targetUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${bearerToken}`,
      },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });

    if (upstream.status === 401 || upstream.status === 403) {
      return NextResponse.json(
        {
          success: false,
          error:
            upstream.status === 401
              ? "Your ERP_SERVER session has expired. Sign in again to read live inputs."
              : "ERP_SERVER refused this session for management analytics KPI readings.",
        },
        { status: upstream.status },
      );
    }

    const body = (await upstream.json().catch(() => null)) as {
      success?: boolean;
      data?: unknown;
      error?: string;
      fieldErrors?: Record<string, string[]>;
    } | null;

    if (!upstream.ok || !body?.success) {
      return NextResponse.json(
        {
          success: false,
          error: body?.error || `The ERP KPI readings could not be worked out (${upstream.status}).`,
          ...(body?.fieldErrors ? { fieldErrors: body.fieldErrors } : {}),
        },
        { status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 500 },
      );
    }

    return NextResponse.json({ success: true, data: sanitizeErpPayload(body.data) });
  } catch (error) {
    console.error("[management-analytics/erp-readings]", error);
    return NextResponse.json(
      {
        success: false,
        error: "Could not reach ERP_SERVER for live KPI inputs right now.",
      },
      { status: 502 },
    );
  }
}
