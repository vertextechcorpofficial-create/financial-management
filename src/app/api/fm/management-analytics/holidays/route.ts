import { handleRouteError, ok } from "../_lib/http";
import { listItems } from "@/modules/financial-management/management-analytics/analytics-overview/services/directus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return value == null ? "" : String(value).trim();
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const rawYear = url.searchParams.get("year") ?? "";
    const year = /^\d{4}$/.test(rawYear) ? rawYear : String(new Date().getFullYear());
    const rows = await listItems<Record<string, unknown>>("ma_holiday", {
      fields: ["holiday_date", "name", "kind"],
      sort: "holiday_date",
      limit: 400,
    });
    const holidays = rows.rows
      .map((row) => ({
        date: text(row.holiday_date).slice(0, 10),
        name: text(row.name),
        type: text(row.kind),
      }))
      .filter((row) => row.date.startsWith(`${year}-`) && row.name.length > 0);
    return ok({ year: Number(year), country: "PH", holidays });
  } catch (error) {
    return handleRouteError(error, "holidays", "The holiday calendar could not be read.");
  }
}
