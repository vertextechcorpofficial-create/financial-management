import "server-only";

import { z } from "zod";
import { calculateDividendPreview, saveDividendAllocation } from "../allocation";
import { dividendWorkflowState } from "../workflow";
import type { DividendWorkflow } from "../types";
import { cooperativeAuditEvent, cooperativeAuditTime, readCooperativeAuditHistory } from "../../../server/audit";
import { getDividendBasis } from "./dividend-basis";
import { getDividendDraft } from "./dividend-drafts";
import { getDividendRun, requireUnpostedDividendYear } from "./dividend-runs";
import {
  createDividendApproval, readApprovalByDecisionKey, readApprovalByDraft, readApprovalByRequestKey,
  readLatestApproval, updateDividendApproval,
} from "./dividend-approval-store";
import { cooperativeDirectus } from "../../../server/directus";
import type { LoanActor } from "../../loans/server/loan-commands";
import { MemberError } from "../../members/server/member-errors";
import { todayManila } from "../../members/server/member-read";

const id = z.number().int().positive();

const submitInput = z.object({ expectedRevision: id, requestKey: z.uuid() });
const decisionInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), requestKey: z.uuid(), reason: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal("reject"), requestKey: z.uuid(), reason: z.string().trim().min(1, "Enter a reason.").max(500) }),
  z.object({ action: z.literal("revise"), requestKey: z.uuid(), reason: z.string().trim().min(1, "Enter a reason.").max(500) }),
]);

function auditSubject(year: number) {
  return { type: "DIVIDEND_DRAFT", id: year };
}

async function recordAudit(event: ReturnType<typeof cooperativeAuditEvent>) {
  await cooperativeDirectus("/items/cooperative_audit_events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  }, 15_000).then(response => response.body?.cancel()).catch(() => undefined);
}

export async function getDividendWorkflow(year: number): Promise<DividendWorkflow> {
  const [run, draft, approval] = await Promise.all([
    getDividendRun(year), getDividendDraft(year), readLatestApproval(year),
  ]);
  const state = dividendWorkflowState({ posted: Boolean(run), draftId: draft?.id ?? null, approval });
  return { ...state, approval };
}

export async function submitDividendForApproval(year: number, actor: LoanActor, payload: unknown) {
  const parsed = submitInput.safeParse(payload);
  if (!parsed.success) {
    throw new MemberError(422, "Reload the dividend draft before submitting for approval.", "DIVIDEND_SUBMIT_INVALID");
  }
  const input = parsed.data;
  await requireUnpostedDividendYear(year);
  const draft = await getDividendDraft(year);
  if (!draft) throw new MemberError(422, "Save the allocation before submitting for approval.", "DIVIDEND_DRAFT_REQUIRED");
  if (draft.revision !== input.expectedRevision) {
    throw new MemberError(409, "A newer dividend draft was saved. Reload before submitting.", "DIVIDEND_DRAFT_CHANGED");
  }
  const prior = await readApprovalByRequestKey(input.requestKey);
  if (prior) {
    if (prior.draftId !== draft.id) {
      throw new MemberError(409, "This submission key belongs to a different draft.", "DIVIDEND_SUBMIT_CONFLICT");
    }
    return { approval: prior, workflow: { status: prior.status, approval: prior, resetValues: prior.status === "REJECTED" } };
  }
  const latest = await readLatestApproval(year);
  if (latest && (latest.status === "PENDING" || latest.status === "APPROVED")) {
    throw new MemberError(409, "This dividend year is already with the approver.", "DIVIDEND_ALREADY_SUBMITTED");
  }
  if (latest && latest.draftId === draft.id) {
    throw new MemberError(409, "Save a new revision after the decision before resubmitting.", "DIVIDEND_SUBMIT_STALE");
  }
  const approval = await createDividendApproval({
    year,
    draftId: draft.id,
    netSurplus: draft.values.netSurplus,
    submittedBy: actor.actorId,
    submittedByName: actor.actorName,
    submittedOn: todayManila(),
    submittedAt: cooperativeAuditTime(),
    requestKey: input.requestKey,
  });
  await recordAudit(cooperativeAuditEvent(actor, {
    subject: auditSubject(year),
    action: "DIVIDEND_SUBMITTED",
    before: { status: latest?.status ?? "DRAFT" },
    after: { status: "PENDING", draftId: draft.id, draftRevision: draft.revision, netSurplus: draft.values.netSurplus },
  }));
  return { approval, workflow: { status: "PENDING", approval, resetValues: false } };
}

export async function decideDividend(draftId: number, payload: unknown, actor: LoanActor) {
  const parsed = decisionInput.safeParse(payload);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    throw new MemberError(422, parsed.error.issues[0]?.message ?? "Check the dividend decision.", "DIVIDEND_DECISION",
      typeof field === "string" ? field : undefined);
  }
  const input = parsed.data;
  const approval = await readApprovalByDraft(draftId);
  if (!approval) throw new MemberError(404, "The dividend approval is unavailable.");
  const replayed = await readApprovalByDecisionKey(input.requestKey);
  if (replayed && replayed.id === approval.id) {
    return { approval: replayed, workflow: { status: replayed.status, approval: replayed, resetValues: replayed.status === "REJECTED" } };
  }
  if (replayed && replayed.id !== approval.id) {
    throw new MemberError(409, "This decision key belongs to another dividend request.", "DIVIDEND_DECISION_CONFLICT");
  }
  if (approval.status !== "PENDING") {
    throw new MemberError(409, "This dividend request is no longer awaiting approval.", "DIVIDEND_DECIDED");
  }
  const status = input.action === "approve" ? "APPROVED" : input.action === "reject" ? "REJECTED" : "REVISION";
  const updated = await updateDividendApproval(approval.id, {
    status,
    decided_by: actor.actorId,
    decided_by_name: actor.actorName.slice(0, 255),
    decided_at: cooperativeAuditTime(),
    decision_reason: input.reason?.trim() || null,
    decision_key: input.requestKey,
  });
  await recordAudit(cooperativeAuditEvent(actor, {
    subject: auditSubject(approval.year),
    action: status === "APPROVED" ? "DIVIDEND_APPROVED" : status === "REJECTED" ? "DIVIDEND_REJECTED" : "DIVIDEND_REVISION_REQUESTED",
    before: { status: "PENDING", draftId: approval.draftId },
    after: { status, draftId: approval.draftId, reason: input.reason?.trim() || null },
    reason: input.reason?.trim() || undefined,
  }));
  return { approval: updated, workflow: { status, approval: updated, resetValues: status === "REJECTED" } };
}

export async function getDividendApprovalDetail(draftId: number) {
  const approval = await readApprovalByDraft(draftId);
  if (!approval) throw new MemberError(404, "The dividend approval is unavailable.");
  const draft = await getDividendDraft(approval.year);
  if (!draft || draft.id !== approval.draftId) {
    throw new MemberError(409, "The submitted dividend draft is no longer current.", "DIVIDEND_DRAFT_CHANGED");
  }
  const [basis, history] = await Promise.all([
    getDividendBasis(approval.year),
    readCooperativeAuditHistory(auditSubject(approval.year)),
  ]);
  const allocation = saveDividendAllocation(calculateDividendPreview(draft.values, basis));
  return { approval, draft, basis, allocation, history: history.items };
}

export async function requireApprovedDividend(draftId: number) {
  const approval = await readApprovalByDraft(draftId);
  if (!approval || approval.status !== "APPROVED") {
    throw new MemberError(409, "Submit the dividend allocation for approval before posting.", "DIVIDEND_NOT_APPROVED");
  }
  return approval;
}

export async function markDividendPosted(draftId: number, actor: LoanActor, at: string) {
  const approval = await readApprovalByDraft(draftId);
  if (!approval || approval.status === "POSTED") return;
  await updateDividendApproval(approval.id, { status: "POSTED", posted_at: at, posted_by: actor.actorId });
}
