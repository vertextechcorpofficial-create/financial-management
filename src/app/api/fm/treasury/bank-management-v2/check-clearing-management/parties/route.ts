import { NextResponse } from "next/server";
import { z } from "zod";

import { currentUserId } from "../_lib/actor";
import { describeCheckError } from "@/modules/financial-management/treasury/bank-management-v2/check-clearing-management/services/checks.service";
import { createParty, searchParties, type PartyKind } from "@/modules/financial-management/treasury/bank-management-v2/check-clearing-management/services/parties.service";

export const dynamic = "force-dynamic";

const KIND = z.enum(["supplier", "customer"]);

/** Party options for the check dialog: suppliers for a payee, customers for a payor. */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = KIND.safeParse(url.searchParams.get("kind") ?? "");
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Ask for suppliers or customers." }, { status: 400 });
    }
    const parties = await searchParties(parsed.data as PartyKind, url.searchParams.get("q") ?? "");
    return NextResponse.json({ success: true, data: { parties } });
  } catch (error) {
    const failure = describeCheckError(error, "[bank-management-v2] party search failed");
    return NextResponse.json(failure.body, { status: failure.status });
  }
}

const bodySchema = z.object({
  kind: KIND,
  name: z.string().trim().min(1, "Enter a name.").max(160),
  code: z.string().trim().max(24).optional(),
  storeName: z.string().trim().max(160).optional(),
});

/** Quick-create from the check dialog, then the dialog selects the new party. */
export async function POST(request: Request) {
  try {
    const payload = bodySchema.parse(await request.json());
    const party = await createParty(payload, await currentUserId());
    return NextResponse.json({ success: true, data: { party } });
  } catch (error) {
    if (error instanceof z.ZodError) {
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of error.issues) {
        const key = issue.path.join(".") || "form";
        (fieldErrors[key] ??= []).push(issue.message);
      }
      return NextResponse.json(
        { success: false, error: "Some fields need attention.", fieldErrors },
        { status: 400 },
      );
    }
    const failure = describeCheckError(error, "[bank-management-v2] party create failed");
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
