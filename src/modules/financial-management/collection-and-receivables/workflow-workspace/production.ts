export type WorkflowModule =
  | "period-close-ecl"
  | "subscription-plans"
  | "collection-follow-ups";

export type WorkflowRole = "ADMIN" | "FM" | "AR" | "CSR" | "CASH" | "GM" | "USER";

export interface WorkflowActorView {
  id: number;
  name: string;
  role: WorkflowRole;
  companyId: number | null;
}

export interface SubscriptionPlanRecord {
  id: string;
  name: string;
  description: string;
  monthlyPriceCents: number | null;
  cycles: number[];
  status: "Active" | "Inactive";
}

export interface SubscriptionPlansData {
  available: true;
  actor: WorkflowActorView;
  businessDate: string;
  plans: SubscriptionPlanRecord[];
  capabilities: { canEdit: boolean };
}

export interface FollowUpCustomerRecord {
  id: string;
  code: string;
  name: string;
  email: string;
  phone: string;
  openAmountCents: number;
  overdueAmountCents: number;
  overdueInvoiceCount: number;
  oldestDueDate: string | null;
}

export interface CollectionFollowUpsData {
  available: true;
  actor: WorkflowActorView;
  businessDate: string;
  customers: FollowUpCustomerRecord[];
  followUps: [];
  capabilities: { canLog: false; reason: string };
}

export interface AgingRecord {
  invoiceNo: string;
  customerName: string;
  customerCode: string;
  dueDate: string | null;
  daysOverdue: number;
  openAmountCents: number;
}

export interface PeriodCloseEclData {
  available: true;
  actor: WorkflowActorView;
  businessDate: string;
  period: string;
  asOfDate: string;
  checks: { key: string; label: string; status: "passed" | "blocked" | "unknown"; detail: string }[];
  assessment?: {
    assessmentToken: string;
    rates: { minDays: number; maxDays: number | null; rateBps: number }[];
    totalEclCents: number;
    totalPenaltyCents: number;
    existingAllowanceCents: number | null;
    adjustmentCents: number | null;
    eclRows: (AgingRecord & { eclCents: number; eclRateBps: number | null })[];
    penaltyRows: (AgingRecord & { penaltyCents: number })[];
    journalPreview: { acct: string; dr: number; cr: number; tag: string }[];
  };
  aging: AgingRecord[];
  buckets: { label: string; openAmountCents: number }[];
  ecl: { configured: boolean; reason: string; rateCount: number };
  capabilities: {
    canAssess: boolean;
    canPost: boolean;
    canReopen: boolean;
    reason: string;
    blockers: string[];
    mappingTable: string | null;
    missingMappings: string[];
    latestClose: { id: string; status: string; period: string; closedThrough: string | null } | null;
    arMappingNamespace: "initialized" | "missing" | "partial";
    canInitializeArMappings: boolean;
  };
}

export type ProductionModuleData =
  | SubscriptionPlansData
  | CollectionFollowUpsData
  | PeriodCloseEclData;
