import { policySchema, type Policies, type PolicyScope, type Portfolio } from "../types";

export type StoredPolicyEnvelope = { version: 1; defaultComponentSplit: Policies["componentSplit"]; scopes: PolicyScope[] };

export function decodePolicyEnvelope(raw: unknown, fallback: Policies) {
  if (!raw || Array.isArray(raw) || typeof raw !== "object") return { policies: policySchema.parse({ ...fallback, componentSplit: Array.isArray(raw) ? raw : fallback.componentSplit }), scopes: [] as PolicyScope[] };
  const value = raw as Partial<StoredPolicyEnvelope>;
  const scopes = Array.isArray(value.scopes) ? value.scopes.filter(scope => scope && typeof scope === "object") as PolicyScope[] : [];
  return { policies: policySchema.parse({ ...fallback, componentSplit: value.defaultComponentSplit ?? fallback.componentSplit }), scopes };
}

export function encodePolicyEnvelope(portfolio: Portfolio): StoredPolicyEnvelope {
  return { version: 1, defaultComponentSplit: portfolio.policies.componentSplit, scopes: portfolio.policyScopes ?? [] };
}

export function applyPolicyScope(base: Portfolio, submitted: Portfolio, scope: Pick<PolicyScope, "entityId" | "group">): Portfolio {
  const scopes = (base.policyScopes ?? []).filter(existing => !(existing.entityId === scope.entityId && existing.group.toLowerCase() === scope.group.toLowerCase()));
  return { ...submitted, policies: base.policies, policyScopes: [...scopes, { ...scope, policies: submitted.policies }] };
}
