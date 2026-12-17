import { z } from "zod";
import type { PolicyChoice, PolicyChoices } from "../types";
import { pagination, PolicyFailure, query } from "./directus";

const flag = z.union([z.boolean(), z.literal(0), z.literal(1), z.null()]);
const branch = { id: z.number(), branch_code: z.string().nullable(), branch_name: z.string(), isActive: flag, isReturn: flag, isBadStock: flag };
const account = {
  coa_id: z.number(), gl_code: z.string(), account_title: z.string(), status: z.string().nullable(),
  account_type: z.object({ account_name: z.string() }).nullable(), bsis_code: z.object({ bsis_code: z.string() }).nullable(),
};

async function branches(filter: object, page?: number, pageSize?: number) {
  const result = await query("branches", branch, filter, { sort: "branch_name,id", page, pageSize });
  return { total: result.total, items: result.items.map((row): PolicyChoice => {
    const eligible = !!row.isActive && !row.isReturn && !row.isBadStock;
    return { id: row.id, code: row.branch_code ?? "", name: row.branch_name, classification: "Warehouse branch",
      status: eligible ? "ACTIVE" : "INELIGIBLE", eligible, reason: eligible ? null : "Source branch is inactive, return or bad-stock." };
  }) };
}

async function accounts(filter: object, page?: number, pageSize?: number) {
  const result = await query("chart_of_accounts", account, filter, {
    fields: "coa_id,gl_code,account_title,status,account_type.account_name,bsis_code.bsis_code",
    sort: "gl_code,coa_id", page, pageSize,
  });
  return { total: result.total, items: result.items.map((row): PolicyChoice => {
    const status = row.status?.toLowerCase() ?? "";
    const classification = (row.bsis_code?.bsis_code ?? "null") + " / " + (row.account_type?.account_name ?? "null");
    const asset = classification === "BS / CURRENT ASSETS";
    const eligible = asset && ["pending", "approved"].includes(status);
    return { id: row.coa_id, code: row.gl_code, name: row.account_title, status, classification, eligible,
      reason: eligible ? null : !asset ? "Inventory mapping requires a balance-sheet Current Assets account."
        : "Account status is " + status + ". A Pending or Approved account is required for posting." };
  }) };
}

// Saved choices must remain visible even after losing eligibility.
export async function selectedChoices(branchId: number | null, ids: number[]) {
  const [warehouse, mapped] = await Promise.all([
    branchId ? branches({ id: { _eq: branchId } }) : null,
    ids.length ? accounts({ coa_id: { _in: ids } }) : null,
  ]);
  return { warehouse: warehouse?.items[0] ?? null, account: (id: number | null) => mapped?.items.find(a => a.id === id) ?? null };
}

export async function policyChoices(kind: string, params: URLSearchParams): Promise<PolicyChoices> {
  if (!["branches", "accounts"].includes(kind)) throw new PolicyFailure(400, "Unknown choice type.");
  const invalid = "Invalid choice pagination or search.";
  const { page, pageSize } = pagination(params, invalid);
  const search = params.get("search") ?? "";
  if (search.length > 100) throw new PolicyFailure(400, invalid);
  // Directus treats LIKE wildcards as patterns. The selector searches literal text.
  const term = { _icontains: search.trim().replace(/[\\%_]/g, "\\$&") };
  const result = kind === "branches" ? await branches({
    isActive: { _eq: 1 },
    _and: ["isReturn", "isBadStock"].map(key => ({ _or: [{ [key]: { _eq: 0 } }, { [key]: { _null: true } }] })),
    ...(search.trim() && { _or: [{ branch_name: term }, { branch_code: term }] }),
  }, page, pageSize) : await accounts({
    status: { _in: ["pending", "approved"] }, bsis_code: { bsis_code: { _eq: "BS" } },
    account_type: { account_name: { _eq: "CURRENT ASSETS" } },
    ...(search.trim() && { _or: [{ gl_code: term }, { account_title: term }] }),
  }, page, pageSize);
  return { ...result, page, pageSize };
}
