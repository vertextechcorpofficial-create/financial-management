import { PROPOSED_RULES } from "../policy-seed";
import type { DummyApprovalLevel, IndependentExpenseEvent, IndependentExpenseSnapshot } from "../independentTypes";
import { specialRuleProblems } from "./filingSpecialRules";
import { centavos as moneyToCentavos } from "./validatePolicyRules";

export type DummyTier = "DH" | "GM" | "CFO" | "CEO";
export interface DummyConfig {
  kind: "DUMMY_WORKFLOW_CONFIG"; origin: string; enabled: boolean; companyId: number; companyName: string;
  // Legacy role IDs remain readable in existing configuration snapshots only.
  financeId?: number; officers: Record<DummyTier, number>; perRequestBudget?: string;
  policyVersion: "MEMO_FIXTURE_V1"; routing: "DIRECT_TO_TIER_TEST";
  administrators?: number[]; auditors?: number[];
}
export interface DummyReview {
  reviewerId: number; reviewedAt: string; fingerprint: string; configRevision: number;
  companyId: number; companyName: string; department: string; evidence: string; budgetEvidence?: string;
  availableFunds?: string; requiredTier: DummyTier; officerId: number;
  quotations: "NOT_REQUIRED" | "THREE_CHECKED" | "EXCEPTION_CHECKED";
}
export type DummyAction = "APPROVE" | "REJECT" | "RETURN";
export interface DummyCommand {
  action: DummyAction; reason: string;
  review?: { department: string; evidence: string; quotations: DummyReview["quotations"]; documentsChecked: boolean; companyChecked: boolean; categoryChecked: boolean; specialRulesChecked: boolean; };
}
export function dummyAssignment(snapshot: Pick<IndependentExpenseSnapshot, "category" | "amount" | "status">, config: DummyConfig) {
  if (snapshot.status === "NEEDS_FINANCE_REVIEW") {
    return { stage: "FINANCE_DISBURSEMENT" as const, label: "Finance / Disbursement", approverId: config.financeId || null };
  }
  const tier = dummyTier(snapshot.category, snapshot.amount);
  return { stage: "AUTHORITY" as const, label: `${tier} approval`, approverId: config.officers[tier] };
}
function daysBetween(start: string, end: string) {
  return Math.max(0, Math.floor((Date.parse(end) - Date.parse(start)) / 86_400_000));
}
export function approvalHistoryFor(current: IndependentExpenseEvent, config: DummyConfig): DummyApprovalLevel[] {
  if (current.snapshot.dummyApprovalHistory?.length) return current.snapshot.dummyApprovalHistory;
  const assignment = dummyAssignment(current.snapshot, config);
  if (!assignment.approverId) return [];
  return [{ stage: assignment.stage, label: assignment.label, approverId: assignment.approverId, enteredAt: current.created_at, completedAt: null, status: "PENDING" }];
}
export function approvalAge(level: DummyApprovalLevel, now = new Date().toISOString()) {
  return daysBetween(level.enteredAt, level.completedAt || now);
}
function closePendingLevel(history: DummyApprovalLevel[], status: "APPROVED" | "RETURNED" | "REJECTED", now: string) {
  return history.map(level => level.status === "PENDING" ? { ...level, status, completedAt: now } : level);
}
export function dummyTier(category: string, amount: string): DummyTier {
  const rule = PROPOSED_RULES.find(row => row.code === category);
  if (!rule) throw Error("Unknown category.");
  const value = moneyToCentavos(amount);
  if (rule.departmentHead !== null && value <= moneyToCentavos(rule.departmentHead)) return "DH";
  if (value <= moneyToCentavos(rule.generalManager)) return "GM";
  if (value <= moneyToCentavos(rule.cfo)) return "CFO";
  return "CEO";
}
export function dummyTransition(current: IndependentExpenseEvent, actorId: number, input: DummyCommand, config: DummyConfig, configRevision: number, now: string): IndependentExpenseSnapshot {
  const s = current.snapshot;
  if (s.executionMode !== "DUMMY") throw Error("Only explicitly Dummy-marked requests may use test decisions.");
  if (input.reason.trim().length < 5) throw Error("A meaningful reason is required for every action.");
  if (actorId === current.requester_id) throw Error("Requesters cannot review or decide their own request.");
  if (!["APPROVE", "REJECT", "RETURN"].includes(input.action)) throw Error("Separate Finance review actions have been removed. The assigned approver reviews and decides directly.");
  const requiredTier = dummyTier(s.category, s.amount);
  const assignment = dummyAssignment(s, config);
  if (!assignment.approverId) throw Error("A Finance / Disbursement approver is not configured.");
  if (!["AWAITING_DECISION", "NEEDS_FINANCE_REVIEW", "ESCALATED"].includes(s.status)) throw Error("Request is not awaiting an approver decision.");
  if (actorId !== assignment.approverId) throw Error("Only the personally assigned approver may review and decide.");
  const history = approvalHistoryFor(current, config);
  if (input.action === "RETURN") return { ...s, status: "NEEDS_CORRECTION", dummyLastOfficerId: actorId, dummyApprovalHistory: closePendingLevel(history, "RETURNED", now), dummyReview: undefined };
  if (input.action === "REJECT") return { ...s, status: "REJECTED", dummyLastOfficerId: actorId, dummyApprovalHistory: closePendingLevel(history, "REJECTED", now) };
  const finding = input.review;
  if (!finding || !finding.documentsChecked || !finding.companyChecked || !finding.categoryChecked || !finding.specialRulesChecked) throw Error("The approver must check company, category, documents and applicable special requirements before approval.");
  if (!finding.department.trim()) throw Error("The assigned approver must have a department on the request.");
  const problems = specialRuleProblems(s.category, s.specialDetails || {}, s.attachments.map(file => file.id));
  if (problems.length) throw Error(problems.join(" "));
  if (finding.quotations === "THREE_CHECKED") {
    const ids = ["quotation1", "quotation2", "quotation3"].map(key => s.specialDetails?.[key]);
    if (ids.some(id => !id || !s.attachments.some(file => file.id === id)) || new Set(ids).size !== 3) throw Error("Three distinct attached supplier quotations are required.");
  }
  if (finding.quotations === "EXCEPTION_CHECKED" && (!s.specialDetails?.purchaseException || !s.attachments.some(file => file.id === s.specialDetails?.purchaseExceptionEvidence))) throw Error("An exception claim and supporting evidence are required.");
  const completedHistory = closePendingLevel(history, "APPROVED", now);
  if (assignment.stage === "AUTHORITY") {
    if (!config.financeId) throw Error("A Finance / Disbursement approver is not configured.");
    return { ...s, status: "NEEDS_FINANCE_REVIEW", dummyLastOfficerId: actorId, dummyApprovalHistory: [...completedHistory, { stage: "FINANCE_DISBURSEMENT", label: "Finance / Disbursement", approverId: config.financeId, enteredAt: now, completedAt: null, status: "PENDING" }], dummyReview: { ...finding, reviewerId: actorId, reviewedAt: now, fingerprint: s.fingerprint, configRevision, companyId: config.companyId, companyName: config.companyName, requiredTier, officerId: actorId } };
  }
  return { ...s, status: "APPROVED", dummyLastOfficerId: actorId, dummyApprovalHistory: completedHistory, dummyReview: { ...finding, reviewerId: actorId, reviewedAt: now, fingerprint: s.fingerprint, configRevision, companyId: config.companyId, companyName: config.companyName, requiredTier, officerId: actorId }, dummyHandoff: { id: `dummy:${current.case_id}`, state: "RECORDED_NOT_DISBURSED", amount: s.amount } };
}
