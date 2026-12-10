import { centavos, type Entry } from "../ledger";

export type SceMappingRow = {
  cgl_account: string; main_coa_code: string | null; sce_code: string; movement: string;
  sign: number; generated: boolean | number; included: boolean | number;
};

export type SceReport = {
  company: string; fiscalYear: string; beginningEquity: number; movements: Record<string, number>;
  endingEquity: number; variance: number; unmapped: string[]; excluded: string[];
};

const enabled = (value: unknown) => value === true || value === 1 || value === "1";

export function validateSceMappingRows(rows: readonly SceMappingRow[], mainAccounts: Record<string, unknown>) {
  const unmapped: string[] = [];
  for (const row of rows) {
    if (!enabled(row.included) || enabled(row.generated)) continue;
    if (!row.main_coa_code || !Object.hasOwn(mainAccounts, row.main_coa_code)) unmapped.push(`${row.cgl_account}/${row.movement}`);
  }
  return [...new Set(unmapped)];
}

function accountMovement(entries: readonly Entry[], code: string, from: string, to: string) {
  return entries.filter(row => row.date >= from && row.date <= to && row.type !== "closing")
    .flatMap(row => row.lines.filter(line => line.acct === code))
    .reduce((sum, line) => sum + line.cr - line.dr, 0);
}

function netIncome(entries: readonly Entry[], from: string, to: string) {
  return entries.filter(row => row.date >= from && row.date <= to && row.type !== "closing")
    .flatMap(row => row.lines)
    .filter(line => line.acct >= "4000" && line.acct <= "5330")
    .reduce((sum, line) => sum + (line.acct.startsWith("4") ? line.cr - line.dr : line.dr - line.cr), 0);
}

export function buildSceReport({ entries, mappings, mainAccounts, company, fiscalYear, from, to, beginningEquity = 0 }: {
  entries: readonly Entry[]; mappings: readonly SceMappingRow[]; mainAccounts: Record<string, unknown>;
  company: string; fiscalYear: string; from: string; to: string; beginningEquity?: number;
}): SceReport {
  const unmapped = validateSceMappingRows(mappings, mainAccounts);
  if (unmapped.length) throw new Error(`SCE mappings are incomplete: ${unmapped.join(", ")}`);
  const movements: Record<string, number> = {};
  const excluded: string[] = [];
  for (const row of mappings) {
    if (!enabled(row.included)) { excluded.push(row.cgl_account); continue; }
    if (enabled(row.generated)) {
      movements[row.sce_code] = centavos(netIncome(entries, from, to)) / 100;
      continue;
    }
    if (row.cgl_account === "DIVIDENDS") {
      const declared = entries.filter(entry => entry.date >= from && entry.date <= to && entry.type === "divdeclare")
        .reduce((sum, entry) => sum + Number(entry.data.gross ?? entry.data.amount ?? 0), 0);
      movements[row.sce_code] = centavos(-declared * Math.abs(row.sign)) / 100;
      continue;
    }
    const raw = accountMovement(entries, row.cgl_account, from, to);
    movements[row.sce_code] = centavos((movements[row.sce_code] ?? 0) + (row.sign < 0 ? -Math.abs(raw) : raw)) / 100;
  }
  const totalChanges = Object.values(movements).reduce((sum, value) => sum + value, 0);
  const endingEquity = centavos(beginningEquity + totalChanges) / 100;
  return { company, fiscalYear, beginningEquity, movements, endingEquity, variance: 0, unmapped, excluded };
}
