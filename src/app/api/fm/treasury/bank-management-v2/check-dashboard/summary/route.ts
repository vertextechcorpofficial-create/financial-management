import { NextResponse } from "next/server";
import { z } from "zod";

import { defaultPeriod } from "@/modules/financial-management/treasury/bank-management-v2/check-dashboard/period";
import {
  buildSummary,
  describeDashboardError,
} from "@/modules/financial-management/treasury/bank-management-v2/check-dashboard/services/dashboard.service";

export const dynamic = "force-dynamic";

const Query = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional(),
  bankId: z.coerce.number().int().positive().optional(),
  status: z.string().trim().min(1).max(40).optional(),
});

/** Aggregates for one period and filter: KPIs, monthly flow, status mix, banks and the scatter sample. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = Query.safeParse({
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
    bankId: params.get("bankId") ?? undefined,
    status: params.get("status") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid filters.", fieldErrors: parsed.error.flatten().fieldErrors }, { status: 400 });
  }

  const fallback = defaultPeriod();
  const from = parsed.data.from ?? fallback.from;
  const to = parsed.data.to ?? fallback.to;
  if (from > to) {
    return NextResponse.json({ success: false, error: "The start date is after the end date." }, { status: 400 });
  }

  try {
    const data = await buildSummary({ from, to, bankId: parsed.data.bankId, status: parsed.data.status });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const failure = describeDashboardError(error, "[check-dashboard] summary failed");
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
