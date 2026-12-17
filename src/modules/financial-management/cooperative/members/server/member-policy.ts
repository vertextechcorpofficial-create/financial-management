import "server-only";

import { z } from "zod";
import { cooperativeAuditEvent, cooperativeAuditTime } from "../../server/audit";
import { cooperativeDirectus, readDirectusItems } from "../../server/directus";
import { MemberError } from "./member-errors";
import { listPolicyVersions, readPolicyVersion } from "../policies/server/policy-versions";
import type { MemberPolicyVersion } from "../types";
import type { PolicyVersionSummary as PolicyVersionRecord } from "../policies/policy-types";

const id = z.number().int().positive();
const membershipRow = z.object({
  id,
  user_id: id,
  status: z.enum(["ACTIVE", "SEPARATED"]),
  policy_revision: z.coerce.number().int().nonnegative(),
  policy_version_id: z.coerce.number().int().positive().nullable(),
  joined_at: z.string().nullable(),
});
type Membership = z.output<typeof membershipRow>;
type Actor = { actorId: number; actorName: string; actorRole: string | null };

const assignmentSchema = z.object({
  policyVersionId: id,
  expectedPolicyVersionId: id.nullable().optional(),
  reason: z.string().trim().max(500).optional(),
});
export const bulkAssignmentSchema = assignmentSchema.extend({
  userIds: z.array(id).min(1).max(500),
});

function toMemberVersion(version: PolicyVersionRecord | MemberPolicyVersion): MemberPolicyVersion {
  return {
    id: version.id,
    label: version.label,
    revision: version.revision,
    status: version.status,
    effectiveAt: version.effectiveAt,
    summary: version.summary,
    createdByName: version.createdByName,
  };
}

function assignmentError(error: z.ZodError): never {
  throw new MemberError(422, error.issues[0]?.message ?? "Choose a policy version.", "VALIDATION");
}

async function membershipForUser(userId: number) {
  const query = new URLSearchParams({
    fields: Object.keys(membershipRow.shape).join(","),
    limit: "1",
    filter: JSON.stringify({ user_id: { _eq: userId } }),
  });
  const { data } = z.object({ data: z.array(membershipRow).max(1) }).parse(await readDirectusItems("cooperative_memberships", query));
  return data[0];
}

async function membershipsForUsers(userIds: number[]) {
  if (!userIds.length) return [];
  const query = new URLSearchParams({
    fields: Object.keys(membershipRow.shape).join(","),
    limit: "-1",
    filter: JSON.stringify({ user_id: { _in: userIds } }),
  });
  return z.object({ data: z.array(membershipRow) }).parse(await readDirectusItems("cooperative_memberships", query)).data;
}

async function writeAssignment(membership: Membership, target: { id: number; label: string; revision: number }, actor: Actor, reason?: string) {
  const at = cooperativeAuditTime();
  const response = await cooperativeDirectus(`/items/cooperative_memberships/${membership.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      policy_version_id: target.id,
      policy_revision: target.revision,
      policy_version_assigned_at: at,
      policy_version_assigned_by: actor.actorId,
      policy_version_assigned_by_name: actor.actorName.slice(0, 255),
    }),
  }, 30_000);
  await response.body?.cancel();
  const audit = cooperativeAuditEvent(actor, {
    subject: { type: "MEMBERSHIP", id: membership.id },
    action: "MEMBER_POLICY_ASSIGNED",
    before: { policyVersionId: membership.policy_version_id, policyRevision: membership.policy_revision },
    after: { policyVersionId: target.id, policyVersionLabel: target.label, policyRevision: target.revision },
    reason: reason || undefined,
    userAgent: "Cooperative Members policy assignment",
  });
  // The assignment is already committed. A failed audit write must not turn a
  // successful reassignment into a reported failure.
  await cooperativeDirectus("/items/cooperative_audit_events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...audit, policy_version_id: target.id }),
  }, 15_000).then(saved => saved.body?.cancel()).catch(() => undefined);
}

const dayOf = (value: string) => value.slice(0, 10);

/**
 * An active version is always selectable. An archived version is only selectable
 * for the members it applies to: those already assigned to it, or those who
 * joined on or before its effective date (so newer archived versions took effect
 * during their membership). Newer members never see older archived versions.
 */
function versionEligibleForMember(
  membership: Membership,
  version: Pick<PolicyVersionRecord, "id" | "status" | "effectiveAt">,
) {
  if (version.status === "ACTIVE") return true;
  if (membership.policy_version_id === version.id) return true;
  return Boolean(membership.joined_at) && dayOf(version.effectiveAt) >= dayOf(membership.joined_at!);
}

export async function getMemberPolicyVersions(userIds: number[] = []) {
  const versions = await listPolicyVersions();
  const active = versions.filter(version => version.status === "ACTIVE");
  const ids = [...new Set(userIds)];
  if (!ids.length) return { items: active.map(toMemberVersion) };
  const memberships = await membershipsForUsers(ids);
  if (!memberships.length) return { items: active.map(toMemberVersion) };
  return {
    items: versions
      .filter(version => memberships.every(membership => versionEligibleForMember(membership, version)))
      .map(toMemberVersion),
  };
}

export async function assignMemberPolicyVersion(userId: number, payload: unknown, actor: Actor) {
  const parsed = assignmentSchema.safeParse(payload);
  if (!parsed.success) assignmentError(parsed.error);
  const input = parsed.data;
  const membership = await membershipForUser(userId);
  if (!membership) throw new MemberError(404, "The member is unavailable.");
  if (membership.status !== "ACTIVE") {
    throw new MemberError(409, "Only active members can be reassigned to another policy version.", "MEMBER_INACTIVE");
  }
  const target = await readPolicyVersion(input.policyVersionId);
  if (!target) throw new MemberError(404, "Choose a published policy version.", "POLICY_VERSION_NOT_FOUND");
  if (input.expectedPolicyVersionId != null && membership.policy_version_id !== input.expectedPolicyVersionId) {
    throw new MemberError(409, "The member's policy version changed. Review it before saving.", "STALE_POLICY_VERSION");
  }
  if (membership.policy_version_id === target.id) {
    return { changed: false, version: toMemberVersion(target) };
  }
  if (!versionEligibleForMember(membership, target)) {
    throw new MemberError(
      409,
      "Archived policy versions are only available to members who were already governed by them.",
      "POLICY_VERSION_ARCHIVED",
    );
  }
  await writeAssignment(membership, target, actor, input.reason);
  return { changed: true, version: toMemberVersion(target) };
}

export async function assignMemberPolicyVersions(payload: unknown, actor: Actor) {
  const parsed = bulkAssignmentSchema.safeParse(payload);
  if (!parsed.success) assignmentError(parsed.error);
  const input = parsed.data;
  const target = await readPolicyVersion(input.policyVersionId);
  if (!target) throw new MemberError(404, "Choose a published policy version.", "POLICY_VERSION_NOT_FOUND");
  const userIds = [...new Set(input.userIds)];
  const memberships = await membershipsForUsers(userIds);
  const byUser = new Map(memberships.map(row => [row.user_id, row]));
  const updated: Array<{ userId: number; from: number | null; to: number }> = [];
  const skipped: Array<{ userId: number; reason: string }> = [];
  for (const userId of userIds) {
    const membership = byUser.get(userId);
    if (!membership) {
      skipped.push({ userId, reason: "not_member" });
      continue;
    }
    if (membership.status !== "ACTIVE") {
      skipped.push({ userId, reason: "member_inactive" });
      continue;
    }
    if (membership.policy_version_id === target.id) {
      skipped.push({ userId, reason: "already_assigned" });
      continue;
    }
    if (!versionEligibleForMember(membership, target)) {
      skipped.push({ userId, reason: "archived_ineligible" });
      continue;
    }
    try {
      await writeAssignment(membership, target, actor, input.reason);
      updated.push({ userId, from: membership.policy_version_id, to: target.id });
    } catch {
      skipped.push({ userId, reason: "write_failed" });
    }
  }
  return { updated, skipped, version: toMemberVersion(target) };
}
