import type {
  CustomerFullProfile,
  CustomerListFilters,
  CustomerMasterlistListResponse,
  CustomerStatus,
} from "../types";
import type { CustomerFormValues } from "../schemas/customerMasterlist.schema";

const BASE_API = "/api/fm/collection-and-receivables/customer-masterlist";

export class ApiClientError extends Error {
  status: number;
  fieldPath: string | null;

  constructor(message: string, status: number, fieldPath: string | null = null) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.fieldPath = fieldPath;
  }
}

async function parseEnvelope<T>(res: Response, fallbackMsg: string): Promise<T> {
  const ct = res.headers.get("content-type") || "";
  let json: Record<string, unknown> | null = null;
  if (ct.includes("application/json")) {
    json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  } else {
    const text = await res.text().catch(() => "");
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      json = { error: text };
    }
  }

  if (!res.ok || (json && json.ok === false)) {
    const msg =
      (typeof json?.error === "string" && json.error) ||
      (typeof json?.message === "string" && json.message) ||
      fallbackMsg;
    const fieldPath =
      typeof json?.fieldPath === "string" ? json.fieldPath : null;
    throw new ApiClientError(msg, res.status || 400, fieldPath);
  }

  if (json && "data" in json && json.data !== undefined) {
    return json.data as T;
  }
  return json as unknown as T;
}

export async function fetchCustomerMasterlist(
  filters: CustomerListFilters,
  includeLookups = false,
  signal?: AbortSignal,
): Promise<CustomerMasterlistListResponse> {
  const params = new URLSearchParams({
    search: filters.search,
    status: filters.status,
    billingType: filters.billingType,
    vatRegistration: filters.vatRegistration,
    withOverdue: String(filters.withOverdue),
    page: String(filters.page),
    pageSize: String(filters.pageSize),
    includeLookups: String(includeLookups),
  });

  const res = await fetch(`${BASE_API}?${params.toString()}`, {
    method: "GET",
    cache: "no-store",
    signal,
  });

  return parseEnvelope<CustomerMasterlistListResponse>(
    res,
    "Failed to load customer masterlist.",
  );
}

export async function fetchCustomerProfile(
  customerId: number,
  signal?: AbortSignal,
): Promise<CustomerFullProfile> {
  const res = await fetch(`${BASE_API}/${customerId}`, {
    method: "GET",
    cache: "no-store",
    signal,
  });

  return parseEnvelope<CustomerFullProfile>(
    res,
    "Failed to load customer profile.",
  );
}

export async function createCustomerApi(
  payload: CustomerFormValues,
): Promise<{
  customerId: number;
  customerCode: string;
  draftSubscriptionNo: string | null;
}> {
  const res = await fetch(BASE_API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  return parseEnvelope(res, "Failed to register customer.");
}

export async function updateCustomerApi(
  customerId: number,
  payload: CustomerFormValues,
): Promise<{ customerId: number; changesCount: number }> {
  const res = await fetch(`${BASE_API}/${customerId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  return parseEnvelope(res, "Failed to update customer.");
}

export async function toggleCustomerStatusApi(
  customerId: number,
  action: "deactivate" | "reactivate",
  reason?: string,
): Promise<{ customerId: number; status: CustomerStatus }> {
  const res = await fetch(`${BASE_API}/${customerId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, reason }),
    cache: "no-store",
  });

  return parseEnvelope(
    res,
    action === "deactivate"
      ? "Failed to deactivate customer."
      : "Failed to reactivate customer.",
  );
}
