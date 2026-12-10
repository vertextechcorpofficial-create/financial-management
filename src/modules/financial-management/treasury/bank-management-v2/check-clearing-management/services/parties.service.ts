import "server-only";

import { directusFetch, type DirectusList } from "./directus";
import { ConflictError, ValidationError } from "./checks.service";

/**
 * Party masters behind the check's payee (a non-trade supplier) and payor (a
 * customer). Two separate tables with different shapes: a supplier is a name,
 * a customer carries a business key (`customer_code`) plus store fields the
 * masterlist expects on every row.
 */

export type PartyKind = "supplier" | "customer";

export type PartyOption = {
  id: number;
  label: string;
  /** Extra line under the name: the customer code, when there is one. */
  description: string | null;
};

type SupplierRow = { id: number; supplier_name: string | null };
type CustomerRow = {
  id: number;
  customer_code: string | null;
  customer_name: string | null;
  store_name: string | null;
};

const DEFAULT_LIMIT = 20;

function clean(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function supplierOption(row: SupplierRow): PartyOption {
  return { id: row.id, label: clean(row.supplier_name) || `Supplier #${row.id}`, description: null };
}

function customerOption(row: CustomerRow): PartyOption {
  const name = clean(row.customer_name) || clean(row.store_name) || `Customer #${row.id}`;
  return { id: row.id, label: name, description: clean(row.customer_code) || null };
}

export async function searchParties(kind: PartyKind, query: string, limit = DEFAULT_LIMIT): Promise<PartyOption[]> {
  const term = query.trim().replace(/[%,]/g, " ");
  const take = Math.min(Math.max(limit, 1), 50);

  if (kind === "supplier") {
    const params = new URLSearchParams({
      fields: "id,supplier_name",
      limit: String(take),
      sort: "supplier_name",
    });
    if (term) params.set("filter[supplier_name][_icontains]", term);
    const result = await directusFetch<DirectusList<SupplierRow>>(`/items/suppliers?${params.toString()}`);
    return (result.data ?? []).map(supplierOption).filter((option) => option.label.length > 0);
  }

  if (kind === "customer") {
    const params = new URLSearchParams({
      fields: "id,customer_code,customer_name,store_name",
      limit: String(take),
      sort: "customer_name",
    });
    if (term) {
      params.set("filter[_or][0][customer_name][_icontains]", term);
      params.set("filter[_or][1][customer_code][_icontains]", term);
    }
    const result = await directusFetch<DirectusList<CustomerRow>>(`/items/customer?${params.toString()}`);
    return (result.data ?? []).map(customerOption);
  }

  throw new ValidationError("Unknown party kind.");
}

export type CreatePartyInput = {
  kind: PartyKind;
  name: string;
  /** Customers need their business key; suppliers have none. */
  code?: string;
  storeName?: string;
};

export async function createParty(input: CreatePartyInput, actorId: number | null): Promise<PartyOption> {
  const name = input.name.trim();
  if (!name) throw new ValidationError("Enter a name.");

  if (input.kind === "supplier") {
    const created = await directusFetch<{ data: SupplierRow }>("/items/suppliers", {
      method: "POST",
      body: JSON.stringify({ supplier_name: name }),
    });
    return supplierOption(created.data);
  }

  if (input.kind === "customer") {
    const code = (input.code ?? "").trim();
    if (!code) throw new ValidationError("Enter the customer code, for example MAIN-31275.");
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{1,23}$/.test(code)) {
      throw new ValidationError("Customer codes are 2 to 24 letters, digits, dots, dashes or slashes.");
    }

    const existing = await directusFetch<DirectusList<CustomerRow>>(
      `/items/customer?fields=id,customer_code,customer_name,store_name&limit=1&filter[customer_code][_eq]=${encodeURIComponent(code)}`,
    );
    if ((existing.data ?? []).length > 0) {
      throw new ConflictError(`A customer with code ${code} already exists.`);
    }

    const storeName = (input.storeName ?? "").trim() || name;
    const created = await directusFetch<{ data: CustomerRow }>("/items/customer", {
      method: "POST",
      body: JSON.stringify({
        customer_code: code,
        customer_name: name,
        store_name: storeName,
        store_signage: name,
        store_type: 1000,
        encoder_id: actorId ?? 0,
        isActive: 1,
        isVAT: 0,
        isEWT: 0,
      }),
    });
    return customerOption(created.data);
  }

  throw new ValidationError("Unknown party kind.");
}
