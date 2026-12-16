import "server-only";

import { z } from "zod";
import type { ReportTable } from "../report-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readGlReconciliationProjection } from "../../server/directus";
import { reportNow, reportScope, reportVoucherFilters } from "./report-filters";

const money = z.string().regex(/^-?\d+(?:\.\d{1,2})?$/).transform(countCents);
const Balance = z.object({
  id: directusId, fund: z.string(), name: z.string(), status: z.enum(["ACTIVE", "CLOSED"]),
  imprest: money, cash: money, vouchers: money, unposted: money, glBalance: money,
  accruals: money, accountGl: money, allocatedGl: money,
});
const Balances = z.union([z.array(Balance), z.string().transform(value => JSON.parse(value) as unknown).pipe(z.array(Balance))]);
const totalColumns = {
  imprest: "Authorized imprest", cash: "Operational cash", vouchers: "Paid open vouchers",
  unposted: "Approved unposted over/(short)", operationalBridge: "Cash + vouchers - unposted variance",
  glBalance: "Fund-linked GL", accruals: "Unreversed accruals", difference: "Reconciliation difference",
};
const columns: ReportTable["columns"] = [
  { key: "fund", label: "Fund", kind: "text" },
  { key: "name", label: "Name", kind: "text" },
  { key: "status", label: "Status", kind: "status" },
  ...Object.entries(totalColumns).map(([key, label]) => ({ key, label, kind: "money" as const })),
  { key: "accountGl", label: "Full account GL", kind: "money" },
  { key: "unallocated", label: "Account GL outside tagged fund postings", kind: "money" },
];

export async function pettyCashGlReconciliationReport(query: URLSearchParams, full: boolean, signal: AbortSignal) {
  const { fundId, companyId, fundLabel, labels, page, size } = await reportScope(query, full, signal);
  await reportVoucherFilters(query, signal);
  const asOf = reportNow();
  const balances = Balances.parse(await readGlReconciliationProjection(asOf.slice(0, 10), fundId, companyId, signal));
  balances.sort((a, b) => a.fund.localeCompare(b.fund, "en", { sensitivity: "base" }) || a.id - b.id);
  const totals = new Map(Object.keys(totalColumns).map(key => [key, 0n]));
  const rows = balances.map(({ id, fund, name, status, imprest, cash, vouchers, unposted, glBalance, accruals, accountGl, allocatedGl }) => {
    const operationalBridge = cash + vouchers - unposted;
    const difference = glBalance + accruals - operationalBridge;
    const amounts = Object.entries({ imprest, cash, vouchers, unposted, operationalBridge, glBalance, accruals, difference });
    for (const [key, value] of amounts) totals.set(key, (totals.get(key) ?? 0n) + value);
    return { id, fund, name, status,
      ...Object.fromEntries(amounts.map(([key, value]) => [key, countMoney(value)])),
      accountGl: countMoney(accountGl), allocatedGl: Number(countMoney(allocatedGl)), unallocated: countMoney(accountGl - allocatedGl),
    };
  });
  const offset = (page - 1) * size;
  const report: ReportTable = {
    kind: "gl-reconciliation", title: "GL Reconciliation", columns, items: full ? rows : rows.slice(offset, offset + size),
    total: rows.length, page, pageSize: full ? rows.length : size, asOf,
    totals: Object.fromEntries([...totals].map(([key, value]) => [key, countMoney(value)])),
    appliedFilters: { ...(fundLabel ? { Fund: fundLabel } : {}), ...(labels.Company ? { Company: labels.Company } : {}) },
    scope: "Current position; fund filter only. Full-account columns repeat when funds share a COA and are not totaled. Unallocated account entries require separate GL review.",
  };
  return { report, companyId };
}
