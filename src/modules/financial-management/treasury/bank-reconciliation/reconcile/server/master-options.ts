import { directusItems } from "../../server/directus";

interface DirectusLookupRow {
  id?: unknown;
  bsis_code?: unknown;
  account_name?: unknown;
  balance_name?: unknown;
}

function positiveId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

function lookup(rows: DirectusLookupRow[], label: "bsis_code" | "account_name" | "balance_name") {
  return rows.flatMap(row => {
    const id = positiveId(row.id);
    const name = text(row[label]);
    return id && name ? [{ id, name }] : [];
  });
}

export async function getBankReconciliationMasterOptions(signal?: AbortSignal) {
  const [bsis, accountTypes, balanceTypes] = await Promise.all([
    directusItems<DirectusLookupRow>("bsis_types", {
      fields: "id,bsis_code",
      sort: "id",
      limit: "-1"
    }, { signal }),
    directusItems<DirectusLookupRow>("account_types", {
      fields: "id,account_name",
      sort: "id",
      limit: "-1"
    }, { signal }),
    directusItems<DirectusLookupRow>("balance_type", {
      fields: "id,balance_name",
      sort: "id",
      limit: "-1"
    }, { signal })
  ]);

  return {
    bsis: lookup(bsis, "bsis_code"),
    accountTypes: lookup(accountTypes, "account_name"),
    balanceTypes: lookup(balanceTypes, "balance_name")
  };
}
