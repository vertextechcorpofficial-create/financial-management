import { NextResponse } from "next/server";

import {
  describeCheckError,
  peekCheckNo,
} from "@/modules/financial-management/treasury/bank-management-v2/check-clearing-management/services/checks.service";

export const dynamic = "force-dynamic";

/** The next free number of the account's active series, for the issue form to show and the operator to edit. */
export async function GET(request: Request) {
  const accountId = Number(new URL(request.url).searchParams.get("bankAccountId"));
  if (!Number.isInteger(accountId) || accountId <= 0) {
    return NextResponse.json({ success: false, error: "Pick a bank account." }, { status: 400 });
  }

  try {
    return NextResponse.json({ success: true, data: await peekCheckNo(accountId) });
  } catch (error) {
    const failure = describeCheckError(error, "[bank-management-v2] next check number failed");
    return NextResponse.json(failure.body, { status: failure.status });
  }
}
