export type SceMapping = {
  cgl_account: string; main_coa_code?: string | null; sce_code: string; movement: string;
  sign: 1 | -1; generated: boolean; included: boolean;
};

export const defaultSceMappings: readonly SceMapping[] = [
  { cgl_account: "3000", sce_code: "3010", movement: "issued-share-capital", sign: 1, generated: false, included: true },
  { cgl_account: "3010", sce_code: "3010", movement: "subscribed-share-capital", sign: 1, generated: false, included: true },
  { cgl_account: "3020", sce_code: "3010", movement: "subscriptions-receivable", sign: -1, generated: false, included: true },
  { cgl_account: "3100", sce_code: "3110", movement: "additional-paid-in-capital", sign: 1, generated: false, included: true },
  { cgl_account: "3800", sce_code: "3210", movement: "retained-earnings", sign: 1, generated: false, included: true },
  { cgl_account: "DIVIDENDS", sce_code: "3510", movement: "dividends-declared", sign: -1, generated: false, included: true },
  { cgl_account: "NET_INCOME", sce_code: "3900", movement: "current-net-income", sign: 1, generated: true, included: true },
];

export function validateSceMappings(mappings: readonly SceMapping[]) {
  const errors: string[] = [];
  for (const row of mappings.filter(item => item.included && !item.generated)) {
    if (!row.main_coa_code?.trim()) errors.push(`${row.cgl_account}/${row.movement} has no approved main COA code.`);
    if (!row.sce_code.trim()) errors.push(`${row.cgl_account}/${row.movement} has no SCE presentation code.`);
  }
  if (mappings.some(row => row.generated && row.main_coa_code)) errors.push("Generated SCE lines cannot use a main COA code.");
  if (mappings.some(row => row.cgl_account === "3900" && row.included)) errors.push("CGL 3900 opening balance equity must remain excluded from current net income.");
  if (mappings.some(row => row.cgl_account === "3150" && row.included)) errors.push("CGL 3150 requires verified SEC equity classification before inclusion.");
  return errors;
}
