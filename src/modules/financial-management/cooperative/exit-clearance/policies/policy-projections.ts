import type { DocumentRequirement, MemberPolicy } from "../members/types";
import type { PolicyState } from "./policy-types";

/**
 * The membership-facing projection of a stored policy snapshot. Pure, so the
 * archived-version behaviour can be tested without the Directus client.
 */
export function memberPolicyFromSnapshot(
  snapshot: PolicyState,
  version: { id: number; label: string } | null,
): MemberPolicy {
  if (!snapshot.settings) throw new Error("The policy version has no membership settings.");
  const documentTypes = new Map(
    snapshot.documentTypes.filter(type => type.isActive).map(type => [type.id, type.name]),
  );
  const requiredDocuments: DocumentRequirement[] = snapshot.documentRules
    .filter(rule => rule.scope === "MEMBERSHIP" && rule.isActive && documentTypes.has(rule.documentTypeId))
    .map(rule => ({
      documentTypeId: rule.documentTypeId,
      name: documentTypes.get(rule.documentTypeId)!,
      enforcement: rule.enforcement as DocumentRequirement["enforcement"],
    }));
  return {
    revision: snapshot.revision,
    policyVersionId: version?.id ?? null,
    policyVersionLabel: version?.label ?? null,
    membershipFee: snapshot.settings.membershipFee,
    minimumSavings: snapshot.settings.minimumSavings,
    maintainingBalance: snapshot.settings.maintainingBalance,
    floorMode: snapshot.settings.floorMode,
    floorFixedAmount: snapshot.settings.floorFixedAmount,
    floorPercent: snapshot.settings.floorPercent,
    requiredDocuments,
  };
}
