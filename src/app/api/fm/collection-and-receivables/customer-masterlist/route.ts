import { NextRequest, NextResponse } from "next/server";
import {
  authenticateCustomerMasterlistActor,
  CustomerMasterlistHttpError,
} from "@/modules/financial-management/collection-and-receivables/customer-masterlist/server/directusClient";
import {
  createCustomer,
  listCustomers,
} from "@/modules/financial-management/collection-and-receivables/customer-masterlist/server/customerMasterlist.service";
import {
  CustomerCreateSchema,
  CustomerListQuerySchema,
} from "@/modules/financial-management/collection-and-receivables/customer-masterlist/schemas/customerMasterlist.schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function handleApiError(err: unknown, context: string): NextResponse {
  if (err instanceof CustomerMasterlistHttpError) {
    return NextResponse.json(
      { ok: false, error: err.message, message: err.message },
      { status: err.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[CustomerMasterlist API ${context} Error]:`, msg);
  return NextResponse.json(
    { ok: false, error: "Internal server error while processing customer masterlist." },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request: NextRequest) {
  try {
    const { config, actor } = await authenticateCustomerMasterlistActor();
    const { searchParams } = new URL(request.url);
    const parsedQuery = CustomerListQuerySchema.safeParse(
      Object.fromEntries(searchParams.entries()),
    );

    if (!parsedQuery.success) {
      return NextResponse.json(
        {
          ok: false,
          error:
            parsedQuery.error.issues[0]?.message ||
            "Invalid customer masterlist filter parameters.",
        },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const { includeLookups, ...filters } = parsedQuery.data;
    const data = await listCustomers(config, actor, filters, includeLookups);

    return NextResponse.json(
      { ok: true, data },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return handleApiError(err, "GET");
  }
}

export async function POST(request: NextRequest) {
  try {
    const { config, actor } = await authenticateCustomerMasterlistActor();

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { ok: false, error: "Invalid JSON request body." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const parsedBody = CustomerCreateSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      const firstIssue = parsedBody.error.issues[0];
      return NextResponse.json(
        {
          ok: false,
          error: firstIssue?.message || "Invalid customer registration payload.",
          fieldPath: firstIssue?.path?.join(".") || null,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } },
      );
    }

    const created = await createCustomer(config, actor, parsedBody.data);

    return NextResponse.json(
      { ok: true, data: created },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return handleApiError(err, "POST");
  }
}
