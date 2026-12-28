export interface DashboardKpiSummary {
  openAr: number;
  openInvoiceCount: number;
  activeDebtorCount: number;
  pastDueAr: number;
  overdueInvoiceCount: number;
  overdueCustomerCount: number;
  pastDueSharePct: number;
  collectionsThisMonth: number;
  collectionsCashBankAmount: number;
  collectionsCwtAmount: number;
  monthlyReceiptCount: number;
  checksOnHandAmount: number;
  checksOnHandCount: number;
  datedCheckCount: number;
  postDatedCheckCount: number;
}

export type DashboardAgingBucketKey =
  | "current"
  | "days1To30"
  | "days31To60"
  | "days61To90"
  | "over90";

export interface DashboardAgingBucket {
  key: DashboardAgingBucketKey;
  label: string;
  amount: number;
  invoiceCount: number;
  sharePct: number;
}

export interface DashboardMonthlyBillingCollectionPoint {
  monthKey: string;
  monthLabel: string;
  billedAmount: number;
  collectedAmount: number;
}

export interface DashboardTopOverdueCustomer {
  customerId: number | null;
  customerCode: string;
  customerName: string;
  pastDueAmount: number;
  totalOpenAmount: number;
  overdueInvoiceCount: number;
  oldestOverdueDays: number;
  shareOfPastDuePct: number;
}

export type DashboardAlertKey =
  | "pending_approvals"
  | "unposted_drafts"
  | "needs_follow_up"
  | "credit_hold";

export type DashboardAlertSeverity = "critical" | "warning" | "info" | "clear";

export interface DashboardActionAlert {
  key: DashboardAlertKey;
  title: string;
  subtitle: string;
  count: number;
  amount: number | null;
  href: string;
  actionLabel: string;
  severity: DashboardAlertSeverity;
}

export interface ARCollectionsDashboardData {
  businessDate: string;
  currentMonthLabel: string;
  kpis: DashboardKpiSummary;
  agingBuckets: DashboardAgingBucket[];
  billingVsCollections: DashboardMonthlyBillingCollectionPoint[];
  topOverdueCustomers: DashboardTopOverdueCustomer[];
  alerts: DashboardActionAlert[];
}
