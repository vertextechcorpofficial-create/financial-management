import "server-only";

import { z } from "zod";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import type { ApprovalDecision } from "../replenishment-types";
import type { Page } from "../onboarding-types";
import { cashCountDetails } from "./cash-count-history";
import { approvalRows, savedReplenishments } from "./replenishment-reads";
import { pettyCashDateRange, ReportFilterError } from "./report-filters";

const Person = z.object({
  user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable(),
}).nullish();
const Header = z.object({
  id: directusId, decided_at: z.string(), doc_no: z.string().nullable(), fund_id: directusId,
  created_by: Person, decided_by: Person, approver_id: Person,
});
const Fund = z.object({ id: directusId, doc_no: z.string(), name: z.string() });
const personFields = (relation: string) => Object.keys(Person.unwrap().unwrap().shape).map(field => relation + "." + field).join(",");
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const displayName = (row: z.output<typeof Person>) => [row?.user_fname, row?.user_mname, row?.user_lname].filter(Boolean).join(" ");

export async function approvalDecisionHistory(query: URLSearchParams, canViewJournal: boolean, signal: AbortSignal): Promise<Page<ApprovalDecision>> {
  const paging = z.object({ page: directusId, pageSize: directusId }).safeParse({
    page: query.get("page") ?? "1", pageSize: query.get("pageSize") ?? "25",
  });
  if (!paging.success || paging.data.page > 2_147_483_647 || paging.data.pageSize > 50) throw new ReportFilterError("Invalid page.");
  const { page, pageSize } = paging.data;
  const date = pettyCashDateRange(query.get("dateFrom"), query.get("dateTo"));
  const search = query.get("search")?.trim() ?? "";
  if (search.length > 200) throw new ReportFilterError("Use at most 200 search characters.");

  const fields = ["id,decided_at,doc_no,fund_id", personFields("decided_by"), personFields("approver_id")].join(",");
  const sort = "-decided_at,-id";
  const [counts, requests] = await Promise.all([
    readAllPettyCashRows("petty_cash_counts", Header, { fields, sort, filter: JSON.stringify({
      state: { _in: ["APPROVED", "REJECTED", "POSTED", "VOID"] }, decided_at: { _nnull: true, ...date },
    }) }, signal),
    readAllPettyCashRows("petty_cash_replenishments", Header, { fields: fields + "," + personFields("created_by"), sort, filter: JSON.stringify({
      state: { _in: ["POSTED", "REJECTED", "VOID"] }, decided_at: { _nnull: true, ...date },
    }) }, signal),
  ]);
  const merged = [...counts.map(row => ({ ...row, kind: "count" as const })), ...requests.map(row => ({ ...row, kind: "request" as const }))];
  const byFund = new Map<number, z.output<typeof Fund>>();
  if (search) {
    const ids = [...new Set(merged.map(row => row.fund_id))];
    for (let start = 0; start < ids.length; start += 50) {
      const batch = ids.slice(start, start + 50);
      const funds = await readPettyCashRows("petty_cash_funds", Fund, {
        fields: "id,doc_no,name", filter: JSON.stringify({ id: { _in: batch } }), limit: String(batch.length),
      }, signal);
      for (const fund of funds) byFund.set(fund.id, fund);
    }
  }
  const needle = normalize(search);
  const matching = search ? merged.filter(row => {
    const fund = byFund.get(row.fund_id);
    return [row.doc_no, fund?.doc_no, fund?.name, displayName(row.created_by), displayName(row.decided_by), displayName(row.approver_id)]
      .some(value => value && normalize(value).includes(needle));
  }) : merged;
  matching.sort((a, b) => b.decided_at.localeCompare(a.decided_at) || b.id - a.id || a.kind.localeCompare(b.kind));
  const start = (page - 1) * pageSize;
  const slice = matching.slice(start, start + pageSize);
  const [countDetails, requestDetails] = await Promise.all([
    cashCountDetails(slice.filter(row => row.kind === "count").map(row => row.id), signal),
    savedReplenishments(slice.filter(row => row.kind === "request").map(row => row.id), signal)
      .then(rows => approvalRows(rows, canViewJournal, signal)),
  ]);
  const countById = new Map(countDetails.map(row => [row.id, row]));
  const requestById = new Map(requestDetails.map(row => [row.request.id, row]));
  const items: ApprovalDecision[] = [];
  for (const { kind, id } of slice) {
    if (kind === "count") {
      const count = countById.get(id);
      if (count) items.push({ kind, count });
    } else {
      const row = requestById.get(id);
      if (row) items.push({ kind, row });
    }
  }
  return { items, total: matching.length, page, pageSize };
}
