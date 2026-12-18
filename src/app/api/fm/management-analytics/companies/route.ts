import { handleRouteError, ok } from "../_lib/http";
import { listItems } from "@/modules/financial-management/management-analytics/analytics-overview/services/directus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return value == null ? "" : String(value).trim();
}

function active(value: unknown): boolean {
  return value === undefined || value === true || value === 1 || value === "1";
}

export async function GET() {
  try {
    const rows = await listItems<Record<string, unknown>>("ma_company", {
      fields: ["id", "code", "name", "sort", "is_active"],
      sort: "sort",
      limit: 100,
    });
    const companies = rows.rows
      .filter((row) => active(row.is_active) && text(row.code).toLowerCase() !== "grp")
      .map((row) => ({
        id: Number(row.id) || 0,
        code: text(row.code).toLowerCase(),
        name: text(row.name) || text(row.code),
      }))
      .filter((row) => row.code.length > 0);
    return ok({ companies });
  } catch (error) {
    return handleRouteError(error, "companies", "The company directory could not be read.");
  }
}
