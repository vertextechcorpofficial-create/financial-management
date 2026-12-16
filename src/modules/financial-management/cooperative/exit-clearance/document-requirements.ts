export type ClearanceDocumentRequirement = { name: string };

/**
 * Every active clearance document is mandatory. The WARN/BLOCK value stays in
 * older policy snapshots for history, but a missing document always blocks
 * settlement.
 */
export function missingClearanceDocumentIssue(
  missing: readonly ClearanceDocumentRequirement[],
): string | null {
  if (!missing.length) return null;
  return `Attach all required documents before settlement. ${missing.map(rule => rule.name).join(", ")}`;
}
