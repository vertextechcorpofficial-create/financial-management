import type { HandoffStatus, PayrollHandoffView } from "./components/types-handoff";
import type { EnrollmentEvidenceKind, LoanRequest, Page } from "./components/types-requests";

export const enrollmentReviewStatuses = ["ENROLLED", "RETURNED", "VERIFIED"] as const;
export const enrollmentWorkflowStatuses = [...enrollmentReviewStatuses, "ACTIVATING", "ACTIVE"] as const;
export const enrollmentStatuses = ["APPROVED", ...enrollmentWorkflowStatuses, "AGENCY_DECLINED"] as const;
export type EnrollmentStatus = typeof enrollmentStatuses[number];

export type EnrollmentTerms = {
  agencyReference: string;
  originalPrincipal: string;
  monthlyAmortization: string;
  installmentCount: number;
  installmentsPaid: number;
  firstDeductionMonth: string;
  priorLoanId: number | null;
  referenceConfirmed: boolean;
};

export type ExistingLoanForm = EnrollmentTerms & {
  employeeId: number;
  agencyId: number;
  program: string;
  transfer: boolean;
};

export type EnrollmentSnapshot = EnrollmentTerms & {
  origin: "REQUEST" | "EXISTING" | "TRANSFER";
  externalReferenceCheck: "VERIFIED" | "NEEDS_SOURCE";
  encodedBy: { id: number; name: string };
  encodedAt: string;
  payrollLoanId?: number | null;
  payrollWarnings?: string[];
  resubmittedBy?: { id: number; name: string };
  resubmittedAt?: string;
  returnReason?: string;
  verifiedBy?: { id: number; name: string };
  verifiedAt?: string;
};

export type ExistingLoanReview = {
  payrollLoanId: number | null;
  warnings: string[];
  token: string;
};

export type EnrollmentListItem = {
  id: number;
  reference: string;
  status: EnrollmentStatus;
  employeeName: string | null;
  agencyName: string | null;
  program: string;
  enrollment: EnrollmentSnapshot | null;
  evidenceSummary?: { required: number; onFile: number } | null;
};

export type EnrollmentSummary = Record<EnrollmentStatus, number>;
export type EnrollmentPage = Page<EnrollmentListItem> & { openMonth: string | null; summary: EnrollmentSummary; total: number; pageSize: number };

export const enrollmentSorts = {
  reference: "Loan",
  employee: "Employee",
  agency: "Agency",
  program: "Program",
  amortization: "Amortization",
  starts: "First deduction",
  status: "Status",
  updated: "Last updated",
} as const;
export type EnrollmentSort = keyof typeof enrollmentSorts;
export type EnrollmentEvidence = { kind: EnrollmentEvidenceKind; name: string };
export type EnrollmentDetail = EnrollmentListItem & {
  request: LoanRequest;
  evidence: EnrollmentEvidence[];
  payrollHandoff: PayrollHandoffView | null;
  successor: { enrollmentId: number; effectiveMonth: string; state: HandoffStatus } | null;
};
export type EnrollmentOutcome = { id: number; revision: number; status: "APPROVED" | "ENROLLED" | "AGENCY_DECLINED" };
export type PriorLoan = { id: number; program: string | null; reference: string | null };
