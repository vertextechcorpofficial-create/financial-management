import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { runPostPouch } from "@/modules/financial-management/treasury/collection-posting/treasury/server/post-pouch";

export const runtime = "nodejs";

const ARRIVAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = (await cookies()).get("vos_access_token")?.value;
  if (!token) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  let arrivalDate: string | undefined;
  const rawBody = await request.text().catch(() => "");
  if (rawBody.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const value = (parsed as Record<string, unknown>).arrivalDate;
      if (value !== undefined && value !== null && value !== "") {
        if (typeof value !== "string" || !ARRIVAL_DATE_PATTERN.test(value)) {
          return NextResponse.json(
            { message: "arrivalDate must be a valid YYYY-MM-DD date." },
            { status: 400 },
          );
        }
        arrivalDate = value;
      }
    }
  }

  return runPostPouch(token, id, arrivalDate ? { arrivalDate } : {});
}
