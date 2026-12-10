import "server-only";

import { z } from "zod";
import type { ReportTable } from "../report-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { reportNow, reportScope, reportVoucherFilters } from "./report-filters";

const Money = z.union([z.string(), z.number().transform(String)]).transform(countCents);
const Snapshot = z.object({ fund: z.object({ custodian: z.string().nullish(), imprest: Money.nullish() }).nullish() });
const Decision = z.object({ role: z.string().nullish(), account: z.object({ code: z.string().nullish(), name: z.string().nullish() }).nullish() });
const Count = z.object({
  id: directusId, doc_no: z.string(), recorded_at: z.string(), fund_id: z.object({ doc_no: z.string() }),
  custodian_id: directusId.nullable(), expected_cash: Money, counted_cash: Money, open_vouchers: Money,
  variance: Money, state: z.string(), snapshot_json: Snapshot, decision_snapshot: Decision.nullable(), decided_at: z.string().nullable(),
});
const Resolution = z.object({ count_id: directusId, event_id: directusId, resolved_at: z.string() });
const Event = z.object({ id: directusId, replenishment_id: directusId.nullable() });
const Replenishment = z.object({ id: directusId, doc_no: z.string(), snapshot_json: z.object({ reimbursement: Money.nullish() }) });
const Journal = z.object({ event_id: directusId, journal_id: z.object({ je_no: z.string().nullable() }) });
const text = (key: string, label: string) => ({ key, label, kind: "text" as const });
const money = (key: string, label: string) => ({ key, label, kind: "money" as const });
const status = (label: string) => ({ key: "status", label, kind: "status" as const });
const time = (value: string | null | undefined) => value?.replace("T", " ").slice(0, 19) ?? null;
const amount = (value: bigint | null | undefined) => value == null ? null : countMoney(value);
const liquidationColumns = [
  text("document", "Count"), text("date", "Count date / time"), text("fund", "Fund"), text("custodian", "Custodian"),
  money("imprest", "Imprest snapshot"), money("expected", "Expected cash at count"), money("counted", "Physical cash counted"),
  money("vouchers", "Paid open vouchers at count"), money("observed", "Observed over/(short)"), money("shortage", "Approved shortage"),
  money("overage", "Approved overage"), money("unposted", "Approved, awaiting posting"), status("Status"),
  text("replenishment", "Replenishment"), money("replenishmentAmount", "Replenishment / (return)"), text("journals", "GL journals"),
];
const accountabilityColumns = [
  text("document", "Count"), text("date", "Count date / time"), text("fund", "Fund"), text("custodianId", "Custodian ID"),
  text("custodian", "Custodian at count"), text("accountRole", "Classification"), text("account", "Approved account"),
  money("dueFrom", "Recognized Due from Custodian"), money("dueTo", "Recognized Due to Custodian"),
  money("unposted", "Approved, awaiting posting"), status("Posting status"), text("approvedAt", "Approved at"), text("postedAt", "Posted at"),
  text("journals", "GL journals"),
];

export async function pettyCashCountVarianceReport(kind: "liquidation" | "custodian-accountability", query: URLSearchParams, full: boolean, signal: AbortSignal) {
  const scope = await reportScope(query, full, signal);
  await reportVoucherFilters(query, signal);
  const filter = JSON.stringify({
    ...(scope.fundId !== null ? { fund_id: { _eq: scope.fundId } } : scope.companyId !== null ? { fund_id: { company_id: { _eq: scope.companyId } } } : {}),
    ...(scope.hasDates ? { recorded_at: scope.dateFilter } : {}),
  });
  const counts = await readAllPettyCashRows("petty_cash_counts", Count, {
    fields: Object.keys(Count.shape).map(field => field === "fund_id" ? "fund_id.doc_no" : field).join(","),
    filter, sort: "-recorded_at,-id",
  }, signal);
  counts.sort((a, b) => b.recorded_at.slice(0, 19).localeCompare(a.recorded_at.slice(0, 19)) || b.id - a.id);
  const resolutions = new Map<number, z.output<typeof Resolution>>();
  for (let offset = 0; offset < counts.length; offset += 50) {
    const rows = await readPettyCashRows("petty_cash_count_resolutions", Resolution, {
      fields: Object.keys(Resolution.shape).join(","), limit: "50",
      filter: JSON.stringify({ count_id: { _in: counts.slice(offset, offset + 50).map(row => row.id) } }),
    }, signal);
    for (const row of rows) resolutions.set(row.count_id, row);
  }
  const from = (scope.page - 1) * scope.size, selected = full ? counts : counts.slice(from, from + scope.size);
  const eventIds = [...new Set(selected.flatMap(row => resolutions.get(row.id)?.event_id ?? []))];
  const events = new Map<number, number>(), replenishments = new Map<number, z.output<typeof Replenishment>>();
  const journals = new Map<number, string[]>();
  for (let offset = 0; offset < eventIds.length; offset += 50) {
    const ids = eventIds.slice(offset, offset + 50);
    const [eventRows, links] = await Promise.all([
      readPettyCashRows("petty_cash_events", Event, { fields: "id,replenishment_id", limit: "50", filter: JSON.stringify({ id: { _in: ids } }) }, signal),
      readAllPettyCashRows("petty_cash_journal_links", Journal, {
        fields: "event_id,journal_id.je_no", sort: "journal_role,id", filter: JSON.stringify({ event_id: { _in: ids } }),
      }, signal),
    ]);
    for (const event of eventRows) if (event.replenishment_id !== null) events.set(event.id, event.replenishment_id);
    for (const link of links) {
      if (link.journal_id.je_no === null) continue;
      const list = journals.get(link.event_id) ?? [];
      list.push(link.journal_id.je_no);
      journals.set(link.event_id, list);
    }
  }
  const repIds = [...new Set(events.values())];
  for (let offset = 0; offset < repIds.length; offset += 50) {
    const rows = await readPettyCashRows("petty_cash_replenishments", Replenishment, {
      fields: "id,doc_no,snapshot_json", limit: "50", filter: JSON.stringify({ id: { _in: repIds.slice(offset, offset + 50) } }),
    }, signal);
    for (const row of rows) replenishments.set(row.id, row);
  }
  const varianceAmounts = (row: z.output<typeof Count>) => {
    const observed = row.variance, posted = resolutions.has(row.id), approved = row.state === "APPROVED";
    const role = row.decision_snapshot?.role ?? (posted && observed !== 0n ? "CASH_OVER_SHORT" : "");
    return { role, shortage: (approved || posted) && observed < 0n ? -observed : 0n,
      overage: (approved || posted) && observed > 0n ? observed : 0n, unposted: approved && !posted ? observed : 0n,
      dueFrom: posted && role === "DUE_FROM_CUSTODIAN" ? -observed : 0n, dueTo: posted && role === "DUE_TO_CUSTODIAN" ? observed : 0n,
      status: posted ? "POSTED" : approved ? (observed === 0n ? "BALANCED" : "AWAITING_POSTING") : row.state };
  };
  const liquidation = kind === "liquidation";
  const sums = { shortage: 0n, overage: 0n, unposted: 0n, dueFrom: 0n, dueTo: 0n };
  const totalKeys = liquidation ? ["shortage", "overage", "unposted"] as const : ["dueFrom", "dueTo", "unposted"] as const;
  for (const row of counts) {
    const data = varianceAmounts(row);
    for (const key of totalKeys) sums[key] += data[key];
  }
  const items = selected.map(row => {
    const resolution = resolutions.get(row.id), eventId = resolution?.event_id;
    const repId = eventId === undefined ? undefined : events.get(eventId);
    const rep = repId === undefined ? undefined : replenishments.get(repId);
    const data = varianceAmounts(row), account = row.decision_snapshot?.account;
    const liquidationAmount = (value: bigint | null | undefined) => {
      const formatted = amount(value);
      return liquidation || formatted === null ? formatted : Number(formatted);
    };
    const accountabilityAmount = (value: bigint) => liquidation ? Number(countMoney(value)) : countMoney(value);
    return {
      id: row.id, document: row.doc_no, date: time(row.recorded_at), fund: row.fund_id.doc_no, custodianId: row.custodian_id,
      custodian: row.snapshot_json.fund?.custodian ?? null, imprest: liquidationAmount(row.snapshot_json.fund?.imprest),
      expected: liquidationAmount(row.expected_cash), counted: liquidationAmount(row.counted_cash), vouchers: liquidationAmount(row.open_vouchers),
      observed: liquidationAmount(row.variance), shortage: liquidationAmount(data.shortage), overage: liquidationAmount(data.overage),
      unposted: countMoney(data.unposted), dueFrom: accountabilityAmount(data.dueFrom), dueTo: accountabilityAmount(data.dueTo),
      accountRole: data.role, account: [account?.code, account?.name].filter(value => value != null).join(" - "),
      status: data.status, replenishment: rep?.doc_no ?? "", replenishmentAmount: liquidationAmount(rep?.snapshot_json.reimbursement),
      journals: eventId === undefined ? "" : (journals.get(eventId) ?? []).join(", "),
      approvedAt: time(row.decided_at), postedAt: time(resolution?.resolved_at),
    };
  });
  const report: ReportTable = { kind, title: liquidation ? "Petty Cash Liquidation" : "Custodian Accountability",
    columns: liquidation ? liquidationColumns : accountabilityColumns, items, total: counts.length, page: scope.page,
    pageSize: full ? counts.length : scope.size, totals: Object.fromEntries(totalKeys.map(key => [key, countMoney(sums[key])])),
    appliedFilters: { ...(scope.fundLabel ? { Fund: scope.fundLabel } : {}), ...scope.labels }, asOf: reportNow(),
    scope: "Fund and count dates. Balance columns are immutable count snapshots; totals cover approved variance amounts only. Custodian amounts show recognition, not collections or repayments.",
  };
  return { report, companyId: scope.companyId };
}
