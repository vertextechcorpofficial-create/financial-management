import { NextResponse } from "next/server";
import { z } from "zod";

import { defaultPeriod } from "@/modules/financial-management/treasury/bank-management-v2/check-dashboard/period";
import {
  describeDashboardError,
  listChecks,
} from "@/modules/financial-management/treasury/bank-management-v2/check-dashboard/services/dashboard.service";

export const dynamic = "force-dynamic";

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

const Query = z.object({
  from: DATE.optional(),
  to: DATE.optional(),
  status: z.string().trim().max(40).optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM.").optional(),
  bankId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** One page of the register, narrowed by the dashboard's drilldown. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const raw = Object.fromEntries(
    [...params.entries()].map(([key, value]) => [key, value.trim() === "" ? undefined : value]),
  );

  const parsed = Query.safeParse(raw);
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
    const data = await listChecks({
      from,
      to,
      status: parsed.data.status,
      month: parsed.data.month,
      bankId: parsed.data.bankId,
      q: parsed.data.q,
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
    });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const failure = describeDashboardError(error, "[check-dashboard] checks failed");
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
