export type ListingFeeTreatment = "CONTRA_REVENUE" | "DISTINCT_SERVICE_EXPENSE";

export interface PolicyChoice {
  id: number;
  code: string;
  name: string;
  status: string;
  classification: string;
  eligible: boolean;
  reason: string | null;
}

export interface PolicyReadiness {
  ready: boolean;
  blockers: { code: string; field: string; message: string }[];
}

export interface PolicyDetail {
  version: number;
  warehouseBranchId: number | null;
  warehouseAccountId: number | null;
  consignmentAccountId: number | null;
  vatRate: number | null;
  ewtRate: number | null;
  defaultListingFeeTreatment: ListingFeeTreatment | null;
  warehouse: PolicyChoice | null;
  warehouseAccount: PolicyChoice | null;
  consignmentAccount: PolicyChoice | null;
  valuationStatus: string;
  updatedBy: number | null;
  updatedAt: string | null;
  readiness: PolicyReadiness;
}

export interface PolicyDraft {
  version: number;
  warehouseBranchId: number | null;
  warehouseAccountId: number | null;
  consignmentAccountId: number | null;
  vatRate: number | null;
  ewtRate: number | null;
  defaultListingFeeTreatment: ListingFeeTreatment | null;
}

export interface PolicyChoices {
  items: PolicyChoice[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PolicyHistoryChange {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

export interface PolicyHistoryEntry {
  id: number;
  occurredAt: string;
  actorId: number | null;
  actorName: string | null;
  action: string;
  referenceType: string;
  referenceId: string | null;
  version: number | null;
  changes: PolicyHistoryChange[];
}

export interface PolicyHistoryPage {
  items: PolicyHistoryEntry[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}
