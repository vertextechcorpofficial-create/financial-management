import "server-only";

import { z } from "zod";
import type { FundChange } from "../master-types";
import { countCents, countMoney } from "./cash-count-command";
import { cashCountDetails } from "./cash-count-history";
import { pettyCashCompany } from "../../server/company-identity";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { pettyCashMasterFundPosition } from "./fund-position-report";
import { replenishmentTimestamp } from "./replenishment-reads";
import { reportNow } from "./report-filters";

const Key = z.object({ id: directusId });
const Money = z.union([z.string(), z.number().transform(String)]).transform(value => countMoney(countCents(value)));
const Person = z.object({ user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const Voucher = Key.extend({ doc_no: z.string(), state: z.string(), paid_net_cash: Money,
  current_revision_id: z.object({ source_snapshot: z.object({ date: z.string().nullish(),
    payee: z.object({ name: z.string().nullish() }).nullish(),
  }) }),
});
const Journal = Key.extend({ je_no: z.string(), transaction_date: z.string(), description: z.string().nullable(),
  prepared_by: directusId.nullable(), status: z.string(),
});
const Detail = z.object({ aje_id: directusId, coa_id: z.object({ coa_id: directusId, gl_code: z.string().nullable(), account_title: z.string().nullable() }),
  debit: Money, credit: Money, department_id: directusId.nullable(),
});
const Audit = z.object({ action: z.string(), reason: z.string().nullable(), audit_timestamp_text: z.string(), actor_user_id: directusId });
const Change = Key.extend({ fund_id: directusId, doc_no: z.string(), change_type: z.string(), state: z.string(), version: z.coerce.number().int(),
  new_imprest: Money.nullable(), new_custodian_id: directusId.nullable(), reason: z.string().nullable(), requested_by: directusId,
  requested_timestamp_text: z.string(), decided_by: directusId.nullable(), decided_timestamp_text: z.string().nullable(), remarks: z.string().nullable(),
  request_snapshot: z.looseObject({ id: directusId }), decision_snapshot: z.looseObject({}).nullable(),
});
const eq = (value: number) => ({ _eq: value });
const oneOf = (values: number[]) => ({ _in: values });
const timestamp = (value: string | null) => value ? replenishmentTimestamp(value) : "";
const auditTimestamp = (value: string) => value.replace(" ", "T").replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
const personName = (person: z.output<typeof Person>) =>
  [person.user_fname, person.user_mname || null, person.user_lname].filter(value => value !== null).join(" ").trim();

function changeView(row: z.output<typeof Change>, name: (id: number | null) => string): FundChange {
  return { id: row.id, docNo: row.doc_no, fundId: row.fund_id, type: row.change_type, state: row.state,
    version: row.version, newImprest: row.new_imprest, newCustodianId: row.new_custodian_id, newCustodian: name(row.new_custodian_id),
    reason: row.reason ?? "", requestedBy: name(row.requested_by), requestedAt: timestamp(row.requested_timestamp_text),
    decidedBy: name(row.decided_by), decidedAt: timestamp(row.decided_timestamp_text), remarks: row.remarks ?? "",
    requestedFund: row.request_snapshot as FundChange["requestedFund"], decision: row.decision_snapshot ?? {},
  };
}

export async function pettyCashSavedFundChange(id: number, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_fund_changes", Change.extend({ count_id: directusId.nullable() }), {
    fields: Object.keys(Change.shape).join(",") + ",count_id", limit: "1", filter: JSON.stringify({ id: eq(id) }),
  }, signal);
  if (!row) return null;
  const ids = [...new Set([row.new_custodian_id, row.requested_by, row.decided_by].filter(value => value !== null))];
  const people = await readPettyCashRows("user", Person, {
    fields: Object.keys(Person.shape).join(","), filter: JSON.stringify({ user_id: oneOf(ids) }), limit: String(ids.length),
  }, signal);
  const names = new Map(people.map(person => [person.user_id, personName(person)]));
  return { change: changeView(row, user => user === null ? "" : names.get(user) ?? ""), countId: row.count_id,
    requestedTimestamp: row.requested_timestamp_text };
}

export async function pettyCashMasterFundRecord(id: number, canViewJournal: boolean, signal: AbortSignal) {
  const asOf = reportNow(), position = await pettyCashMasterFundPosition(id, asOf, signal);
  if (!position) return null;
  const fund = { fund_id: eq(id) }, event = { event_id: { context_fund_id: eq(id) } };
  const [vouchers, links, audit, counts, changes, company] = await Promise.all([
    readAllPettyCashRows("petty_cash_vouchers", Voucher, {
      fields: "id,doc_no,state,paid_net_cash,current_revision_id.source_snapshot", sort: "-id",
      filter: JSON.stringify({ ...fund, state: { _neq: "DISCARDED" }, current_revision_id: { _nnull: true } }),
    }, signal),
    readAllPettyCashRows("petty_cash_journal_links", z.object({ journal_id: Journal }), {
      fields: Object.keys(Journal.shape).map(field => "journal_id." + field).join(","), sort: "-journal_id.transaction_date,-journal_id.id",
      filter: JSON.stringify(event),
    }, signal),
    readAllPettyCashRows("petty_cash_audit_events", Audit, {
      fields: Object.keys(Audit.shape).join(","), sort: "-id", filter: JSON.stringify(event),
    }, signal),
    readAllPettyCashRows("petty_cash_counts", Key, { fields: "id", sort: "-recorded_at,-id", filter: JSON.stringify(fund) }, signal),
    readAllPettyCashRows("petty_cash_fund_changes", Change, {
      fields: Object.keys(Change.shape).join(","), sort: "-requested_timestamp_text,-id", filter: JSON.stringify(fund),
    }, signal),
    pettyCashCompany({ fundId: id }, signal),
  ]);
  const journalIds = links.map(link => link.journal_id.id);
  const users = [...new Set([...links.map(link => link.journal_id.prepared_by), ...audit.map(row => row.actor_user_id),
    ...changes.flatMap(row => [row.new_custodian_id, row.requested_by, row.decided_by])].filter(value => value !== null))];
  const detailByJournal = new Map<number, z.output<typeof Detail>[]>(), names = new Map<number, string>();
  for (let offset = 0; offset < Math.max(journalIds.length, users.length); offset += 50) {
    const journalBatch = journalIds.slice(offset, offset + 50), userBatch = users.slice(offset, offset + 50);
    const [details, people] = await Promise.all([
      journalBatch.length ? readAllPettyCashRows("adjusting_entry_details", Detail, {
        fields: "aje_id,coa_id.coa_id,coa_id.gl_code,coa_id.account_title,debit,credit,department_id", sort: "id",
        filter: JSON.stringify({ aje_id: oneOf(journalBatch) }),
      }, signal) : [],
      userBatch.length ? readPettyCashRows("user", Person, {
        fields: Object.keys(Person.shape).join(","), limit: "50", filter: JSON.stringify({ user_id: oneOf(userBatch) }),
      }, signal) : [],
    ]);
    for (const person of people) names.set(person.user_id, personName(person));
    for (const detail of details) {
      const lines = detailByJournal.get(detail.aje_id) ?? [];
      lines.push(detail);
      detailByJournal.set(detail.aje_id, lines);
    }
  }
  const name = (user: number | null) => user === null ? "" : names.get(user) ?? "";
  const countIds = counts.map(row => row.id), observations = await cashCountDetails(countIds, signal);
  const byId = new Map(observations.map(row => [row.id, row]));
  return {
    position, company: company.company ?? {}, asOf, canViewJournal,
    vouchers: vouchers.map(row => ({ id: row.id, docNo: row.doc_no, state: row.state, paidNetCash: row.paid_net_cash,
      date: row.current_revision_id.source_snapshot.date ?? null, payee: row.current_revision_id.source_snapshot.payee?.name ?? null })),
    journals: links.map(({ journal_id: row }) => ({ id: row.id, number: row.je_no, date: row.transaction_date.slice(0, 10),
      description: row.description, status: row.status, prepared_by: row.prepared_by, preparedBy: name(row.prepared_by),
      lines: (detailByJournal.get(row.id) ?? []).map(line => ({ accountId: line.coa_id.coa_id, code: line.coa_id.gl_code,
        name: line.coa_id.account_title, debit: line.debit, credit: line.credit, departmentId: line.department_id })),
    })),
    history: audit.map(row => ({ action: row.action, reason: row.reason, occurredAt: auditTimestamp(row.audit_timestamp_text),
      actorId: row.actor_user_id, actorName: name(row.actor_user_id) })),
    counts: countIds.flatMap(countId => byId.get(countId) ?? []),
    changes: changes.map(row => changeView(row, name)),
  };
}
