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
  invoices: FollowUpInvoiceRecord[];
}

export interface FollowUpInvoiceRecord {
  invoiceId: number;
  invoiceNo: string;
  openAmountCents: number;
  dueDate: string | null;
  daysOverdue: number;
}

export interface CollectionFollowUpRecord {
  id: string;
  invoiceId: number | null;
  invoiceNo: string;
  customerCode: string;
  commitmentDate: string;
  commitmentType: string;
  status: string;
  committedAmountCents: number;
  assignedTo: number | null;
  createdAt: string | null;
  resolvedAt: string | null;
  noteCount: number;
  channel: string;
  contactPerson: string;
  outcome: string;
  noteText: string;
}

export interface CollectionFollowUpsData {
  available: true;
  actor: WorkflowActorView;
  businessDate: string;
  customers: FollowUpCustomerRecord[];
  followUps: CollectionFollowUpRecord[];
  capabilities: { canLog: boolean; reason: string };
}

export interface AgingRecord {
  invoiceId?: number;
  customerId?: number;
  penaltyEligible?: boolean;
  penaltyRateBps?: number;
  penaltyAssessedPeriod?: string;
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
  sourceBlockers: string[];
  recognition: {
    schedules: import("../period-close-ecl/domain/recognition").RevenueSchedule[];
    dueCents: number;
    blockers: string[];
    canManage: boolean;
  };
  writeoffs: import("../period-close-ecl/server/period-close-ecl").ArWriteoff[];
  writeoffsAvailable: boolean;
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
