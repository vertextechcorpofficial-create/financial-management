import { cookies } from "next/headers";

import { COOKIE_NAME } from "@/lib/auth-utils";
import {
  fieldErrorsFromZod,
  gatewayPayoutBodySchema,
} from "@/modules/financial-management/treasury/bank-management-v2/cash-bank-transactions/schemas";
import {
  GatewayPayoutUpstreamError,
  getGatewayPayoutsOverview,
  submitGatewayPayoutToSpring,
  validateGatewayPayoutRequest,
} from "@/modules/financial-management/treasury/bank-management-v2/cash-bank-transactions/services/gateway-payouts.service";

import { fail, handleRouteError, ok, readJson } from "../_lib/http";

export const dynamic = "force-dynamic";

/** Unmatched gateway collection payments, posted payouts and the clearing summary. */
export async function GET() {
  try {
    return ok(await getGatewayPayoutsOverview());
  } catch (error) {
    return handleRouteError(error, "gateway payout list failed", "Could not load gateway payouts.");
  }
}

/** Records a payout through the ERP so the ERP posts the payout journal entry. */
export async function POST(request: Request) {
  const payload = await readJson(request);
  if (payload === undefined) return fail("Invalid JSON body.", 400);

  const parsed = gatewayPayoutBodySchema.safeParse(payload);
  if (!parsed.success) {
    return fail("Some fields need attention.", 400, { fieldErrors: fieldErrorsFromZod(parsed.error) });
  }

  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token) return fail("Unauthorized", 401);

  try {
    await validateGatewayPayoutRequest(parsed.data);
    const created = await submitGatewayPayoutToSpring(parsed.data, token);
    return ok(created, 201);
  } catch (error) {
    if (error instanceof GatewayPayoutUpstreamError) {
      console.error(`[cash-bank-transactions] gateway payout upstream error (${error.status}): ${error.message}`);
      return fail(error.message, error.status);
    }
    return handleRouteError(error, "gateway payout create failed", "The gateway payout could not be saved.");
  }
}
