/**
 * LGU dashboard: the figures the executive screen reports.
 * Owned by this feature. Nothing here is imported from another module.
 */

export interface LguDashboardKpis {
  /** Every record that still counts, which excludes disposed and transferred out. */
  totalAssets: number;
  officesWithAssets: number;
  /** The docx figure: cost decayed by elapsed life. */
  projectedValue: number;
  /** Percentage of counted records whose condition is serviceable. */
  goodPercent: number;
  totalCost: number;
  /** The GAM figure: straight line with the 5 percent residual floor. */
  bookValue: number;
  unassigned: number;
  disposed: number;
  unserviceable: number;
  missing: number;
}

export interface LguDashboardBucket {
  label: string;
  count: number;
  cost: number;
}

export interface LguDashboardCustodian {
  name: string;
  count: number;
}

export interface LguDashboardAssetRow {
  id: number;
  property_no: string;
  description: string;
  office: string;
  officer: string;
  cost: number;
  acquiredAt: string | null;
  monthsLeft: number | null;
}

export interface LguDashboardAlert {
  tone: "warning" | "info" | "urgent" | "count";
  message: string;
  href: string;
}

export interface LguDashboardData {
  asOfDate: string;
  kpis: LguDashboardKpis;
  byOffice: LguDashboardBucket[];
  byCondition: LguDashboardBucket[];
  byClass: LguDashboardBucket[];
  custodians: LguDashboardCustodian[];
  newest: LguDashboardAssetRow[];
  nearingEndOfLife: LguDashboardAssetRow[];
  alerts: LguDashboardAlert[];
}
