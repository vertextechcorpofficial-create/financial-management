export const reviewItems = [
  "Capital raised and reconciliations",
  "Performance, fees and drift",
  "Gifting candidates",
  "Giving target and documents",
  "Policy and targets",
] as const;

export type ReviewEvidence = {
  note: string;
  reference: string;
  snapshot?: string;
};

export function emptyReviewEvidence(): ReviewEvidence[] {
  return reviewItems.map(() => ({ note: "", reference: "" }));
}

/** Keep legacy review events usable while presenting a fixed five-item shape. */
export function normalizeReviewEvidence(value: readonly Partial<ReviewEvidence>[] | null | undefined): ReviewEvidence[] {
  return reviewItems.map((_, index) => {
    const item = Array.isArray(value) ? value[index] : undefined;
    return {
      note: typeof item?.note === "string" ? item.note : "",
      reference: typeof item?.reference === "string" ? item.reference : "",
      snapshot: typeof item?.snapshot === "string" ? item.snapshot : undefined,
    };
  });
}

export type ReviewEvent = {
  fiscal_start: string;
  revision: number;
  actor: number;
  prepared_by: number;
  action: "draft" | "sign" | "reopen";
  checks: boolean[];
  reason: string | null;
  occurred_at: string;
  evidenceFingerprint?: string;
  evidence?: ReviewEvidence[];
  stale?: boolean;
};

/** Select the saved revision independently for each financial year. */
export function latestReviewEvents(events: readonly ReviewEvent[]): ReviewEvent[] {
  const latest = new Map<string, ReviewEvent>();
  for (const event of events) {
    const current = latest.get(event.fiscal_start);
    if (!current || event.revision >= current.revision) latest.set(event.fiscal_start, event);
  }
  return [...latest.values()].sort((a, b) => a.fiscal_start.localeCompare(b.fiscal_start));
}
