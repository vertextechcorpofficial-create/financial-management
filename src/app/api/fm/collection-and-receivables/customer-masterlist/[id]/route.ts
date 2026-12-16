import { NextRequest, NextResponse } from "next/server";
import {
  authenticateCustomerMasterlistActor,
  CustomerMasterlistHttpError,
} from "@/modules/financial-management/collection-and-receivables/customer-masterlist/server/directusClient";
import {
  getCustomerProfile,
  toggleCustomerStatus,
  updateCustomer,
} from "@/modules/financial-management/collection-and-receivables/customer-masterlist/server/customerMasterlist.service";
import {
  CustomerStatusToggleSchema,
  CustomerUpdateSchema,
} from "@/modules/financial-management/collection-and-receivables/customer-masterlist/schemas/customerMasterlist.schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseCustomerId(raw: string): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0 || num > 2_147_483_647) {
    throw new CustomerMasterlistHttpError("Invalid customer ID.", 400);
  }
  return num;
}

function handleApiError(err: unknown, context: string): NextResponse {
  if (err instanceof CustomerMasterlistHttpError) {
    return NextResponse.json(
      { ok: false, error: err.message, message: err.message },
      { status: err.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[CustomerMasterlist Item API ${context} Error]:`, msg);
  return NextResponse.json(
    { ok: false, error: "Internal server error while accessing customer record." },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { config, actor } = await authenticateCustomerMasterlistActor();
    const { id } = await context.params;
    const customerId = parseCustomerId(id);

    const profile = await getCustomerProfile(config, actor, customerId);
    return NextResponse.json(
      { ok: true, data: profile },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return handleApiError(err, "GET");
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { config, actor } = await authenticateCustomerMasterlistActor();
    const { id } = await context.params;
    const customerId = parseCustomerId(id);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { ok: false, error: "Invalid JSON request body." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    if (
      rawBody &&
      typeof rawBody === "object" &&
      "action" in rawBody &&
      ((rawBody as { action?: unknown }).action === "deactivate" ||
        (rawBody as { action?: unknown }).action === "reactivate")
    ) {
      const parsedToggle = CustomerStatusToggleSchema.safeParse(rawBody);
      if (!parsedToggle.success) {
        return NextResponse.json(
          {
            ok: false,
            error:
              parsedToggle.error.issues[0]?.message ||
              "Invalid status update request.",
          },
          { status: 422, headers: { "Cache-Control": "no-store" } },
        );
      }

      const toggled = await toggleCustomerStatus(
        config,
        actor,
        customerId,
        parsedToggle.data,
      );
      return NextResponse.json(
        { ok: true, data: toggled },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }

    const parsedUpdate = CustomerUpdateSchema.safeParse(rawBody);
    if (!parsedUpdate.success) {
      const firstIssue = parsedUpdate.error.issues[0];
      return NextResponse.json(
        {
          ok: false,
          error: firstIssue?.message || "Invalid customer update payload.",
          fieldPath: firstIssue?.path?.join(".") || null,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } },
      );
    }

    const updated = await updateCustomer(
      config,
      actor,
      customerId,
      parsedUpdate.data,
    );
    return NextResponse.json(
      { ok: true, data: updated },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return handleApiError(err, "PATCH");
  }
}
