import { z } from "zod";
import type { PolicyDetail } from "../types";
import { PolicyFailure, query } from "./directus";
import { selectedChoices } from "./policy-choices";
import { policyReadiness } from "./policy-readiness";

const policy = {
  version: z.coerce.number().int(), warehouse_branch_id: z.number().nullable(),
  vat_rate: z.coerce.number().nullable(), ewt_rate: z.coerce.number().nullable(),
  default_listing_fee_treatment: z.enum(["CONTRA_REVENUE", "DISTINCT_SERVICE_EXPENSE"]).nullable(),
  updated_by_user_id: z.number().nullable(), updated_at: z.string().nullable(),
};

export async function readPolicy(): Promise<PolicyDetail> {
  const [{ items: [row] }, mappings] = await Promise.all([
    query("consignment_policy_settings", policy, { policy_id: { _eq: 1 } }),
    query("consignment_account_mapping", { mapping_key: z.string(), coa_id: z.number().nullable() },
      { mapping_key: { _in: ["WAREHOUSE_INVENTORY", "CONSIGNMENT_INVENTORY"] } }),
  ]);
  if (!row) throw new PolicyFailure(409, "Policies are not initialized. Apply the policy settings migration.");
  const mapped = (key: string) => mappings.items.find(m => m.mapping_key === key)?.coa_id ?? null;
  const warehouseAccountId = mapped("WAREHOUSE_INVENTORY");
  const consignmentAccountId = mapped("CONSIGNMENT_INVENTORY");
  const choices = await selectedChoices(row.warehouse_branch_id, [warehouseAccountId, consignmentAccountId].filter(id => id !== null));
  const detail = {
    version: row.version, warehouseBranchId: row.warehouse_branch_id, warehouseAccountId, consignmentAccountId,
    vatRate: row.vat_rate, ewtRate: row.ewt_rate, defaultListingFeeTreatment: row.default_listing_fee_treatment,
    warehouse: choices.warehouse, warehouseAccount: choices.account(warehouseAccountId),
    consignmentAccount: choices.account(consignmentAccountId), valuationStatus: "PRODUCT_MASTER_PROVISIONAL",
    updatedBy: row.updated_by_user_id, updatedAt: row.updated_at,
  };
  return { ...detail, readiness: policyReadiness(detail) };
}
