import "server-only";

import { z } from "zod";
import type { ReportTable } from "../report-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { reportNow, reportScope } from "./report-filters";

const money = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/))
  .transform(value => {
    const [whole, fraction = ""] = value.split(".");
    return whole + "." + fraction.padEnd(2, "0");
  });
const snapshot = z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()])
  .pipe(z.object({ counter: z.string().nullish(), witness: z.string().nullish() }));
const Count = z.object({
  id: directusId, doc_no: z.string(), recorded_at: z.string(), fund_id: z.object({ doc_no: z.string() }),
  count_type: z.string(), expected_cash: money, counted_cash: money, variance: money, snapshot_json: snapshot,
});
const Summary = z.object({
  count: z.coerce.number().int().nonnegative(),
  sum: z.object({ expected_cash: money.nullable(), counted_cash: money.nullable(), variance: money.nullable() }),
});
const columns: ReportTable["columns"] = [
  { key: "document", label: "Count", kind: "text" }, { key: "date", label: "Date", kind: "text" },
  { key: "fund", label: "Fund", kind: "text" }, { key: "type", label: "Type", kind: "text" },
  { key: "expected", label: "Expected", kind: "money" }, { key: "counted", label: "Counted", kind: "money" },
  { key: "variance", label: "Variance", kind: "money" }, { key: "countedBy", label: "Counted by", kind: "text" },
  { key: "witness", label: "Witness", kind: "text" },
];

export async function pettyCashCountReport(query: URLSearchParams, full: boolean, signal: AbortSignal): Promise<{ report: ReportTable; companyId: number | null }> {
  const { page, size, fundId, companyId, fundLabel, labels, dateFilter, hasDates } = await reportScope(query, full, signal);
  const filter = JSON.stringify({
    ...(fundId !== null ? { fund_id: { _eq: fundId } } : companyId !== null ? { fund_id: { company_id: { _eq: companyId } } } : {}),
    ...(hasDates ? { recorded_at: dateFilter } : {}),
  });
  const args = { fields: "id,doc_no,recorded_at,fund_id.doc_no,count_type,expected_cash,counted_cash,variance,snapshot_json", filter, sort: "-recorded_at,-id" };
  const [rows, [summary]] = await Promise.all([
    full ? readAllPettyCashRows("petty_cash_counts", Count, args, signal)
      : readPettyCashRows("petty_cash_counts", Count, { ...args, offset: String((page - 1) * size), limit: String(size) }, signal),
    readPettyCashRows("petty_cash_counts", Summary, { filter, "aggregate[count]": "*", "aggregate[sum]": "expected_cash,counted_cash,variance" }, signal),
  ]);
  const items = rows.map(row => ({
    id: row.id, document: row.doc_no, date: row.recorded_at.replace("T", " ").slice(0, 19), fund: row.fund_id.doc_no,
    type: row.count_type, expected: row.expected_cash, counted: row.counted_cash, variance: row.variance,
    countedBy: row.snapshot_json.counter ?? null, witness: row.snapshot_json.witness ?? null,
  }));
  const totals = { expected: summary.sum.expected_cash ?? "0.00", counted: summary.sum.counted_cash ?? "0.00", variance: summary.sum.variance ?? "0.00" };
  return { companyId, report: { kind: "counts", title: "Cash counts", columns, items, total: full ? items.length : summary.count,
    page, pageSize: full ? items.length : size, totals, appliedFilters: { ...(fundLabel ? { Fund: fundLabel } : {}), ...labels },
    scope: "Fund and recorded dates; immutable count snapshots.", asOf: reportNow() } };
}
