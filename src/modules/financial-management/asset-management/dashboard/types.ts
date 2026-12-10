export interface AssetDashboardMetrics {
  costValuation: number;
  accumulatedDepreciationAndImpairment: number;
  carryingAmountPPE: number;
  depreciationYTD: number;
  heldForSale: number | null;
  assetsInUse: number;
}

export interface ClassCarryingAmount {
  className: string;
  carryingAmount: number;
  percentage: number;
}

export interface ComplianceAlert {
  id: string;
  type: "warning" | "approval" | "impairment" | "info" | "urgent" | "count";
  message: string;
  badge?: string;
  assetTag?: string;
}

export interface RecentAccountingEventAssetDetails {
  assetTag: string;
  itemName: string;
  classification: string;
  condition: string;
  status: string;
  dateAcquired: string | null;
  usefulLifeMonths: number;
  acquisitionCost: number;
  accumulatedDepAndImp: number;
  carryingAmount: number;
}

export interface RecentAccountingEvent {
  id: string | number;
  date: string;
  assetTag: string;
  assetId: number | string;
  event: string;
  eventType?: string;
  remarks?: string | null;
  basis: string;
  amount: number;
  assetDetails?: RecentAccountingEventAssetDetails;
}

export interface MonthlyDepreciationPoint {
  ym: string;
  monthLabel: string;
  yearLabel?: string;
  fullLabel: string;
  isForecast: boolean;
  total: number;
  byClass: Record<string, number>;
}

export interface ClassFinancialBreakdown {
  className: string;
  assetsInUse: number;
  costValuation: number;
  carryingAmount: number;
  accumulatedDepreciation: number;
  accumulatedImpairment: number;
  remainingPct: number;
  depreciatedPct: number;
  impairedPct: number;
}

export interface RemainingLifeBucket {
  bucket: string;
  count: number;
  isFullyDepreciated: boolean;
  tags: string[];
}

export interface DepartmentConditionRow {
  departmentName: string;
  total: number;
  goodNew: number;
  fair: number;
  poor: number;
  damaged: number;
}

export interface AssetDashboardData {
  asOfDate: string;
  standard: string;
  currency: string;
  metrics: AssetDashboardMetrics;
  carryingByClass: ClassCarryingAmount[];
  complianceAlerts: ComplianceAlert[];
  recentEvents: RecentAccountingEvent[];
  monthlyDepreciation: MonthlyDepreciationPoint[];
  depreciationClassKeys: string[];
  classBreakdown: ClassFinancialBreakdown[];
  remainingLifeBuckets: RemainingLifeBucket[];
  conditionByDepartment: DepartmentConditionRow[];
}
