import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Retired: legacy Bank Management can no longer move transfers through statuses. */
export async function PATCH() {
  return NextResponse.json(
    {
      error:
        "Bank Transfer processing has been retired. Use Bank Management V2 Cash & Bank Transactions for fund transfers.",
    },
    { status: 410 },
  );
}
