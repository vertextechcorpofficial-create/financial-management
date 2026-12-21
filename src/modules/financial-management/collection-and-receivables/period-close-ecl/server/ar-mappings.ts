export const AR_MAPPING_KEYS = [
  "AR_RECEIVABLE",
  "AR_PENALTY_INCOME",
  "AR_DEFERRED_REVENUE",
  "AR_ECL_EXPENSE",
  "AR_ECL_ALLOWANCE",
  "AR_WRITEOFF_EXPENSE",
  "AR_WRITEOFF_RECEIVABLE",
] as const;

export type ArMappingKey = typeof AR_MAPPING_KEYS[number];

export const AR_INTERNAL_CODES: Record<ArMappingKey, string> = {
  AR_RECEIVABLE: "AR:4011",
  AR_PENALTY_INCOME: "AR:4200",
  AR_DEFERRED_REVENUE: "AR:2200",
  AR_ECL_EXPENSE: "AR:6100",
  AR_ECL_ALLOWANCE: "AR:1109",
  AR_WRITEOFF_EXPENSE: "AR:6100",
  AR_WRITEOFF_RECEIVABLE: "AR:4011",
};

export type ArInternalMapping = { id: ArMappingKey; account: string; coaCode: string; description?: string };

export function validateArNamespaceMappings(rows: readonly ArInternalMapping[], existing: readonly { id?: unknown; account?: unknown }[] = []) {
  if (rows.length !== AR_MAPPING_KEYS.length || new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new Error("AR namespace mappings must contain exactly one row for every required AR mapping key.");
  }
  const expected = new Set(AR_MAPPING_KEYS);
  for (const row of rows) {
    if (!expected.has(row.id) || row.account !== AR_INTERNAL_CODES[row.id] || !/^AR:\d{4}$/.test(row.account) || !row.coaCode.trim()) {
      throw new Error(`Invalid AR internal mapping for ${row.id}.`);
    }
  }
  const numericAccounts = new Set(existing.filter(row => typeof row.id === "string" && /^\d{4}$/.test(row.id)).map(row => String(row.account)));
  if (rows.some(row => numericAccounts.has(row.account))) throw new Error("AR internal account codes cannot collide with Investment account codes.");
  return true;
}
