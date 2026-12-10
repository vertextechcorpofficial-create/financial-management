export const reviewItems = [
    "Capital raised and reconciliations",
    "Performance, fees and drift",
    "Gifting candidates",
    "Giving target and documents",
    "Policy and targets",
];
export function emptyReviewEvidence() {
    return reviewItems.map(() => ({ note: "", reference: "" }));
}
/** Keep legacy review events usable while presenting a fixed five-item shape. */
export function normalizeReviewEvidence(value) {
    return reviewItems.map((_, index) => {
        const item = Array.isArray(value) ? value[index] : undefined;
        return {
            note: typeof item?.note === "string" ? item.note : "",
            reference: typeof item?.reference === "string" ? item.reference : "",
            snapshot: typeof item?.snapshot === "string" ? item.snapshot : undefined,
        };
    });
}
/** Select the saved revision independently for each financial year. */
export function latestReviewEvents(events) {
    const latest = new Map();
    for (const event of events) {
        const current = latest.get(event.fiscal_start);
        if (!current || event.revision >= current.revision)
            latest.set(event.fiscal_start, event);
    }
    return [...latest.values()].sort((a, b) => a.fiscal_start.localeCompare(b.fiscal_start));
}
