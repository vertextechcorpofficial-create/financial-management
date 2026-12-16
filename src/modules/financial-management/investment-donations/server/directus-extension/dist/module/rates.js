export const statutoryRateKeys = [
    "sttRate", "sttRateOld", "divFwt", "intFwt", "cgtUnlisted", "dstIssue", "dstIssueOld",
    "dstTransfer", "divWhtInd", "divWhtNr", "donorRate", "deductCap", "marginalRate", "vatRate", "pseFee", "sccpFee",
];
const LEGACY_CUTOFF = "2025-07-01";
function legacyRate(policy, key, date) {
    if (key === "sttRate" && date < LEGACY_CUTOFF)
        return policy.sttRateOld;
    if (key === "dstIssue" && date < LEGACY_CUTOFF)
        return policy.dstIssueOld;
    return policy[key];
}
/** Resolve a statutory rate without mutating the legacy flat policy fields. */
export function rateEffectiveOn(policy, key, date) {
    const history = (policy.rateHistory?.[key] ?? [])
        .filter(row => row && typeof row.effectiveDate === "string" && Number.isFinite(row.rate))
        .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
    if (history.length) {
        const applicable = history.filter(row => row.effectiveDate <= date).at(-1);
        const value = applicable?.rate ?? history[0]?.rate;
        if (typeof value === "number" && Number.isFinite(value))
            return value;
    }
    const value = legacyRate(policy, key, date);
    if (typeof value !== "number" || !Number.isFinite(value))
        throw new Error(`No effective ${key} rate is configured.`);
    return value;
}
export const effectiveRate = rateEffectiveOn;
export function rateHistoryFor(policy, key) {
    return [...(policy.rateHistory?.[key] ?? [])]
        .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
}
