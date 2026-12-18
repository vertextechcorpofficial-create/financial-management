import type { PolicyDetail, PolicyReadiness } from "../types";

export function policyReadiness(p: Omit<PolicyDetail, "readiness">): PolicyReadiness {
  const blockers: PolicyReadiness["blockers"] = [];
  if (!p.warehouse?.eligible) blockers.push({ code: "WAREHOUSE_INVALID", field: "warehouseBranchId",
    message: "Choose an active source warehouse that is not a return or bad-stock branch." });
  for (const label of ["warehouse", "consignment"] as const) {
    const choice = p[`${label}Account`];
    const field = label + "AccountId";
    if (!choice) blockers.push({ code: "ACCOUNT_MISSING", field, message: "Select the " + label + " inventory account." });
    else if (!choice.eligible) blockers.push({ code: "ACCOUNT_NOT_READY", field, message: "The " + label + " inventory account is not ready: " + choice.reason });
  }
  if (p.warehouseAccountId !== null && p.warehouseAccountId === p.consignmentAccountId) {
    blockers.push({ code: "DUPLICATE_ACCOUNT", field: "consignmentAccountId", message: "Warehouse and consignment inventory accounts must be different." });
  }
  if (p.vatRate === null) blockers.push({ code: "VAT_RATE_MISSING", field: "vatRate", message: "Set the approved VAT rate." });
  if (p.ewtRate === null) blockers.push({ code: "EWT_RATE_MISSING", field: "ewtRate", message: "Set the approved EWT rate." });
  if (!p.defaultListingFeeTreatment) blockers.push({ code: "LISTING_FEE_TREATMENT_MISSING", field: "defaultListingFeeTreatment", message: "Choose the default listing-fee treatment." });
  blockers.push({ code: "VALUATION_UNVERIFIED", field: "valuation", message: "Valuation source and method await approval; shipment posting remains blocked." });
  return { ready: false, blockers };
}
