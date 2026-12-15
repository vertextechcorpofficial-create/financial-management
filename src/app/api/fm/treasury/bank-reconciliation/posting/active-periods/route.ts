import type { NextRequest } from "next/server";
import { requireWorkspace, referenceResponse } from "../../_references";
import { activePeriodPageSize, getActivePostingPeriods } from "@/modules/financial-management/treasury/bank-reconciliation/posting/server/active-periods";
import { BankReconciliationRequestError } from "@/modules/financial-management/treasury/bank-reconciliation/server/errors";

export function GET(request: NextRequest) {
  return referenceResponse(access => {
    requireWorkspace(access, "posting");
    const value = request.nextUrl.searchParams.get("page") ?? "1";
    const page = Number(value);
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(page * activePeriodPageSize)) {
      throw new BankReconciliationRequestError(400, "Invalid active periods page.");
    }
    return getActivePostingPeriods(page, request.signal);
  });
}
