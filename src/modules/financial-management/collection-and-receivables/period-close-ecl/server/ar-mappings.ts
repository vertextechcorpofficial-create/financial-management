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
export const AR_REVENUE_MAPPING_KEYS = ["AR_SUBSCRIPTION_REVENUE", "AR_SERVICE_REVENUE"] as const;
type ArNamespaceKey = ArMappingKey | typeof AR_REVENUE_MAPPING_KEYS[number];

export const AR_INTERNAL_CODES: Record<ArNamespaceKey, string> = {
  AR_RECEIVABLE: "AR:4011",
  AR_PENALTY_INCOME: "AR:4200",
  AR_DEFERRED_REVENUE: "AR:2200",
  AR_SUBSCRIPTION_REVENUE: "AR:4101",
  AR_SERVICE_REVENUE: "AR:4102",
  AR_ECL_EXPENSE: "AR:6100",
  AR_ECL_ALLOWANCE: "AR:1109",
  AR_WRITEOFF_EXPENSE: "AR:6100",
  AR_WRITEOFF_RECEIVABLE: "AR:4011",
};

export type ArInternalMapping = { id: ArNamespaceKey; account: string; coaCode: string; companyId?: number; description?: string };

export function validateArNamespaceMappings(rows: readonly ArInternalMapping[], existing: readonly { id?: unknown; account?: unknown }[] = []) {
  if (new Set(rows.map(row => row.id)).size !== rows.length || AR_MAPPING_KEYS.some(key => !rows.some(row => row.id === key))) {
    throw new Error("AR namespace mappings must contain exactly one row for every required AR mapping key, with optional revenue mappings.");
  }
  const expected = new Set<ArNamespaceKey>([...AR_MAPPING_KEYS, ...AR_REVENUE_MAPPING_KEYS]);
  const codesByAccount = new Map<string, string>();
  for (const row of rows) {
    if (!expected.has(row.id) || row.account !== AR_INTERNAL_CODES[row.id] || !/^AR:\d{4}$/.test(row.account) || !row.coaCode.trim()) {
      throw new Error(`Invalid AR internal mapping for ${row.id}.`);
    }
    if (codesByAccount.has(row.account) && codesByAccount.get(row.account) !== row.coaCode) throw new Error(`AR account ${row.account} cannot reference conflicting chart codes.`);
    codesByAccount.set(row.account, row.coaCode);
  }
  const numericAccounts = new Set(existing.filter(row => typeof row.id === "string" && /^\d{4}$/.test(row.id)).map(row => String(row.account)));
  if (rows.some(row => numericAccounts.has(row.account))) throw new Error("AR internal account codes cannot collide with Investment account codes.");
  return true;
}
