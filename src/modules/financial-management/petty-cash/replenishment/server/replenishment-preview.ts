import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { Choice } from "../onboarding-types";
import type { AccrualPreview, CountAdjustment, ReplenishmentFund, ReplenishmentLine, ReplenishmentPreview, ReplenishmentVoucher } from "../replenishment-types";
import { cashCountFinancialSource, cashSourceDigest, countCents, countMoney, legacyDecimal } from "./cash-count-command";
import { cashCountPeople } from "./cash-count-people";
import { pettyCashCompany } from "../../server/company-identity";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { pettyCashDateRange, reportNow } from "./report-filters";

const Money = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/));
const Json = z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()]);
const Person = z.object({ user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const Fund = z.object({
  id: directusId, doc_no: z.string(), name: z.string(), status: z.string(), version: z.coerce.number().int().nonnegative(),
  imprest_amount: Money, expected_cash: Money, department_id: directusId, company_id: directusId.nullable(), custodian_id: Person.extend({ user_id: directusId }).nullable(),
  account_snapshot: Json.pipe(z.object({ id: directusId.nullish() }).nullable()),
});
const Voucher = z.object({
  id: directusId, doc_no: z.string(), version: z.coerce.number().int().nonnegative(),
  paid_net_cash: Money, pending_revision_id: directusId.nullable(), accrued: z.union([z.boolean(), z.number(), z.string()]),
  current_revision_id: z.object({ id: directusId, source_snapshot: Json.pipe(z.object({
    date: z.string(), payee: z.object({ name: z.string() }), lines: z.array(z.object({ receiptNo: z.string() })),
    totals: z.object({ gross: Money, inputVat: Money, ewt: Money, netCash: Money }),
  })) }).nullable(),
});
const VoucherLine = z.object({ revision_id: directusId, department_id: directusId, expense_coa_id: directusId,
  expense_base: Money, input_vat: Money, ewt: Money });
export const ReplenishmentLedgerAccount = z.object({ coa_id: directusId, gl_code: z.string().nullable(), account_title: z.string().nullable(), status: z.string().nullable(),
  bsis_code: z.object({ bsis_code: z.string().nullable() }).nullable(), account_type: z.object({ account_name: z.string().nullable() }).nullable() });
export const replenishmentLedgerFields = "coa_id,gl_code,account_title,status,bsis_code.bsis_code,account_type.account_name";
const classifications: Record<string, readonly string[]> = {
  EXPENSE: ["IS / COST OF SALES", "IS / COST OF SERVICE", "IS / GENERAL AND ADMINISTRATIVE EXPENSES", "IS / FINANCE COST"],
  INPUT_VAT: ["BS / CURRENT ASSETS"], EWT_PAYABLE: ["BS / CURRENT LIABILITIES"],
  PETTY_CASH_FUND: ["BS / CURRENT ASSETS"], FUNDING_CASH: ["BS / CURRENT ASSETS"],
  DUE_FROM_CUSTODIAN: ["BS / CURRENT ASSETS"], DUE_TO_CUSTODIAN: ["BS / CURRENT LIABILITIES"],
  CASH_OVER_SHORT: ["IS / GENERAL AND ADMINISTRATIVE EXPENSES", "IS / OTHER INCOME"],
};
const dayAfter = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
const flag = (value: z.output<typeof Voucher>["accrued"]) => value === true || value === 1 || value === "1";

const exactDecimal = Symbol("exact decimal");
export function replenishmentTokenDecimal(value: string) {
  return { [exactDecimal]: value };
}

export function pettyCashCanonicalJson(node: unknown): string {
  if (typeof node === "number") return legacyDecimal(node);
  if (Array.isArray(node)) return "[" + node.map(pettyCashCanonicalJson).join(",") + "]";
  if (node !== null && typeof node === "object") {
    if (exactDecimal in node) return legacyDecimal((node as ReturnType<typeof replenishmentTokenDecimal>)[exactDecimal]);
    const fields = node as Record<string, unknown>;
    return "{" + Object.keys(fields).sort().map(key => JSON.stringify(key) + ":" + pettyCashCanonicalJson(fields[key])).join(",") + "}";
  }
  return JSON.stringify(node);
}
export function replenishmentPreviewToken(value: unknown): string {
  return createHash("sha256").update(pettyCashCanonicalJson(value)).digest("hex");
}

export function replenishmentAccountChoice(row: z.output<typeof ReplenishmentLedgerAccount>, role: string): Choice {
  const code = row.gl_code ?? "", name = row.account_title ?? "", status = row.status ?? "";
  const classification = `${row.bsis_code?.bsis_code ?? ""} / ${row.account_type?.account_name ?? ""}`;
  const suitable = classifications[role]?.includes(classification), fixture = /^(DMY-|QA-)|^(RTEST|TEST)$/i.test(code) || /dummy|test/i.test(name);
  let reason: string | null = null;
  if (!/^(approved|pending)$/i.test(status)) reason = `Account must be Pending or Approved; current status: ${status}.`;
  else if (role === "EXPENSE" && fixture) reason = "Test and dummy accounts cannot be used for petty cash expenses.";
  else if (role === "FUNDING_CASH" && fixture) reason = "Test and dummy accounts cannot be used for funding.";
  else if (["DUE_FROM_CUSTODIAN", "DUE_TO_CUSTODIAN"].includes(role) && fixture) reason = "Test and dummy accounts cannot be used for custodian balances.";
  else if (role === "PETTY_CASH_FUND" && (!suitable || fixture || !/petty cash|cash on hand|imprest/i.test(name)))
    reason = "Select a Petty Cash, Cash on Hand, or Imprest account under Current Assets.";
  else if (role === "FUNDING_CASH" && (!suitable || /petty cash/i.test(name) || !/cash in bank|cash on hand|cash at bank|bank account|checking|savings/i.test(name)))
    reason = "Select a cash in bank or cash on hand account under Current Assets.";
  else if (!suitable) reason = "Account classification is unsuitable for " + role.replaceAll("_", " ").toLowerCase() + ".";
  return { id: row.coa_id, code, name, status, classification, eligible: reason === null, reason, details: {} };
}

function add(lines: ReplenishmentLine[], account: Choice | null, departmentId: number, amount: bigint, debit: boolean) {
  if (account && amount > 0n) lines.push({ account, departmentId, debit: countMoney(debit ? amount : 0n), credit: countMoney(debit ? 0n : amount) });
}

function group(lines: ReplenishmentLine[]) {
  const grouped = new Map<string, ReplenishmentLine>();
  for (const line of lines) {
    const key = line.account.id + ":" + line.departmentId + ":" + (countCents(line.debit) > 0n);
    const previous = grouped.get(key);
    grouped.set(key, previous ? { ...previous, debit: countMoney(countCents(previous.debit) + countCents(line.debit)),
      credit: countMoney(countCents(previous.credit) + countCents(line.credit)) } : line);
  }
  return [...grouped.values()];
}

function balance(lines: ReplenishmentLine[], blockers: string[]) {
  const debit = lines.reduce((sum, row) => sum + countCents(row.debit), 0n), credit = lines.reduce((sum, row) => sum + countCents(row.credit), 0n);
  if (debit <= 0n || debit !== credit) blockers.push("The journal does not balance. Resolve the account mappings and voucher reconciliation before continuing.");
}

async function fundForPreview(id: string, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_funds", Fund, { limit: "1", filter: JSON.stringify({ id: { _eq: id } }),
    fields: "id,doc_no,name,status,version,imprest_amount,expected_cash,department_id,company_id,account_snapshot,custodian_id.user_id,custodian_id.user_fname,custodian_id.user_mname,custodian_id.user_lname",
  }, signal);
  if (!row) throw new FundCommandError(404, "NOT_FOUND", "Fund not found.");
  if (row.status !== "ACTIVE") throw new FundCommandError(409, "CONFLICT", "Select an Active fund.");
  const person = row.custodian_id;
  const fund: ReplenishmentFund = { id: row.id, docNo: row.doc_no, name: row.name, version: row.version,
    imprest: countMoney(countCents(row.imprest_amount)), expectedCash: countMoney(countCents(row.expected_cash)),
    custodian: [person?.user_fname, person?.user_mname, person?.user_lname].filter(Boolean).join(" ").trim(), calculationVersion: 3 };
  return { row, fund };
}

async function previewSources(fund: z.output<typeof Fund>, end: string | null, today: string, signal: AbortSignal) {
  const rows = await readAllPettyCashRows("petty_cash_vouchers", Voucher, {
    fields: "id,doc_no,version,paid_net_cash,pending_revision_id,accrued,current_revision_id.id,current_revision_id.source_snapshot", sort: "id",
    filter: JSON.stringify({ fund_id: { _eq: fund.id }, state: end === null ? { _eq: "UNREPLENISHED" } : { _in: ["UNREPLENISHED", "SUBMITTED"] },
      current_revision_id: { ...(end === null ? { _nnull: true } : { voucher_date: { _lte: end } }) }, ...(end === null ? {} : { accrued: { _eq: 0 } }) }),
  }, signal);
  const lines: ReplenishmentLine[] = [], blockers: string[] = [], vouchers: ReplenishmentVoucher[] = [];
  const linesByRevision = new Map<number, z.output<typeof VoucherLine>[]>();
  const reversalDates = new Map<number, string[]>();
  for (let offset = 0; offset < rows.length; offset += 50) {
    const batch = rows.slice(offset, offset + 50);
    const revisions = batch.flatMap(row => row.current_revision_id?.id ?? []);
    const accrued = end === null ? batch.filter(row => flag(row.accrued)).map(row => row.id) : [];
    const [details, prior] = await Promise.all([
      revisions.length ? readAllPettyCashRows("petty_cash_voucher_lines", VoucherLine, {
        fields: "revision_id,department_id,expense_coa_id,expense_base,input_vat,ewt", sort: "revision_id,line_no,id",
        filter: JSON.stringify({ revision_id: { _in: revisions }, active: { _eq: 1 } }),
      }, signal) : [],
      accrued.length ? readAllPettyCashRows("petty_cash_accrual_items", z.object({ voucher_id: directusId, accrual_id: z.object({ reversal_date: z.string() }) }), {
        fields: "voucher_id,accrual_id.reversal_date", sort: "id", filter: JSON.stringify({ voucher_id: { _in: accrued } }),
      }, signal) : [],
    ]);
    for (const line of details) {
      const existing = linesByRevision.get(line.revision_id) ?? [];
      existing.push(line); linesByRevision.set(line.revision_id, existing);
    }
    for (const priorItem of prior) {
      const dates = reversalDates.get(priorItem.voucher_id) ?? [];
      dates.push(priorItem.accrual_id.reversal_date); reversalDates.set(priorItem.voucher_id, dates);
    }
  }
  const mappings = await readPettyCashRows("petty_cash_account_mappings", z.object({ coa_id: directusId, role: z.string() }), {
    fields: "coa_id,role", sort: "coa_id", limit: "50",
    filter: JSON.stringify({ settings_id: { _eq: 1 }, is_current: { _eq: 1 }, role: { _in: ["INPUT_VAT", "EWT_PAYABLE", "DUE_FROM_CUSTODIAN", "DUE_TO_CUSTODIAN"] } }),
  }, signal);
  const ledger = new Map<number, z.output<typeof ReplenishmentLedgerAccount> | null>();
  const loadAccounts = async (ids: number[]) => {
    const unseen = [...new Set(ids)].filter(id => !ledger.has(id));
    for (let offset = 0; offset < unseen.length; offset += 50) {
      const batch = unseen.slice(offset, offset + 50);
      const results = await readPettyCashRows("chart_of_accounts", ReplenishmentLedgerAccount, { fields: replenishmentLedgerFields, limit: String(batch.length), filter: JSON.stringify({ coa_id: { _in: batch } }) }, signal);
      for (const id of batch) ledger.set(id, null);
      for (const row of results) ledger.set(row.coa_id, row);
    }
  };
  await loadAccounts([...(fund.account_snapshot?.id ? [fund.account_snapshot.id] : []), ...mappings.map(row => row.coa_id),
    ...[...linesByRevision.values()].flat().map(line => line.expense_coa_id)]);
  const lookup = (id: number | null, role: string) => {
    const row = id === null ? null : ledger.get(id);
    return row ? replenishmentAccountChoice(row, role) : null;
  };
  const account = (id: number | null, role: string) => {
    const selected = lookup(id, role);
    if (!selected?.eligible) blockers.push(selected ? `${selected.code}: ${selected.name}. ${selected.reason}`
      : `Configure a valid ${role.replaceAll("_", " ").toLowerCase()} account.`);
    return selected;
  };
  const mapped = (role: string) => {
    const options = mappings.filter(row => row.role === role);
    return account(options.length === 1 ? options[0].coa_id : null, role);
  };
  let vat: Choice | null = null, ewt: Choice | null = null;
  for (const row of rows) {
    const revision = row.current_revision_id;
    if (!revision) continue;
    const saved = revision.source_snapshot;
    if (row.pending_revision_id !== null) blockers.push(`${row.doc_no} has unfinished corrections. Resolve them in Disbursement first.`);
    if (end === null && flag(row.accrued)) {
      const dates = reversalDates.get(row.id) ?? [];
      if (dates.length !== 1 || dates[0] > today) blockers.push(`${row.doc_no} cannot be replenished until its accrual reversal is effective.`);
    }
    const paid = countCents(row.paid_net_cash);
    if (countCents(saved.totals.netCash) !== paid) blockers.push(`${row.doc_no} paid cash does not match its effective revision.`);
    vouchers.push({ id: row.id, version: row.version, revisionId: revision.id, docNo: row.doc_no, date: saved.date,
      payee: saved.payee.name, receipts: saved.lines.map(line => line.receiptNo), gross: saved.totals.gross,
      inputVat: saved.totals.inputVat, ewt: saved.totals.ewt, netCash: countMoney(paid) });
    for (const line of linesByRevision.get(revision.id) ?? []) {
      add(lines, account(line.expense_coa_id, "EXPENSE"), line.department_id, countCents(line.expense_base), true);
      const inputVat = countCents(line.input_vat), withholding = countCents(line.ewt);
      if (inputVat > 0n) { vat ??= mapped("INPUT_VAT"); add(lines, vat, line.department_id, inputVat, true); }
      if (withholding > 0n) { ewt ??= mapped("EWT_PAYABLE"); add(lines, ewt, line.department_id, withholding, false); }
    }
  }
  if (!vouchers.length) blockers.push(end === null ? "There are no paid, unreplenished vouchers."
    : "No eligible vouchers through this period end that have not already been accrued.");
  return { vouchers, lines, blockers, account, lookup, loadAccounts, mappings, amount: vouchers.reduce((sum, item) => sum + countCents(item.netCash), 0n) };
}

export async function previewPettyCashAccrual(id: string, periodEnd: string | null, signal: AbortSignal): Promise<AccrualPreview> {
  return (await reviewPettyCashAccrual(id, periodEnd, signal)).preview;
}

export async function reviewPettyCashAccrual(id: string, periodEnd: string | null, signal: AbortSignal) {
  const today = reportNow().slice(0, 10);
  if (periodEnd) pettyCashDateRange(periodEnd, null);
  if (!periodEnd || periodEnd > today) throw new FundCommandError(400, "VALIDATION_FAILED", "Choose a period end no later than today in Manila.");
  const { row, fund } = await fundForPreview(id, signal);
  const { vouchers, lines, blockers, amount, account } = await previewSources(row, periodEnd, today, signal);
  const preview: AccrualPreview = { fund, periodEnd, reversalDate: dayAfter(periodEnd), amount: countMoney(amount), vouchers,
    lines: [], blockers, ready: false, token: "" };
  if (!vouchers.length) return { preview: { ...preview, token: replenishmentPreviewToken({ preview, today }) }, cutoffVersion: null, today };
  add(lines, account(row.account_snapshot?.id ?? null, "PETTY_CASH_FUND"), row.department_id, amount, false);
  const cutoff = await readPettyCashRows("adjusting_entry_settings", z.object({ closed_through_date: z.string().nullable(), version: z.coerce.number() }), {
    fields: "closed_through_date,version", filter: JSON.stringify({ id: { _eq: 1 } }), limit: "1",
  }, signal);
  if (cutoff.length !== 1) blockers.push("The shared accounting cutoff is not configured.");
  else if (cutoff[0].closed_through_date && periodEnd <= cutoff[0].closed_through_date) blockers.push("The accrual or reversal accounting date is in a closed period.");
  const grouped = group(lines);
  balance(grouped, blockers);
  const value = { ...preview, lines: grouped, blockers: [...new Set(blockers)], ready: blockers.length === 0 };
  return { preview: { ...value, token: replenishmentPreviewToken({ preview: value, cutoff, today }) }, cutoffVersion: cutoff[0]?.version ?? null, today };
}

const CountHead = z.object({ id: directusId, doc_no: z.string(), recorded_timestamp_text: z.string(), counted_cash: Money, approved_digest: z.string().nullable() });
const Variance = CountHead.extend({ custodian_id: directusId, variance: Money,
  snapshot_json: Json.pipe(z.object({ fund: z.object({ custodian: z.string() }) })),
  decision_snapshot: Json.pipe(z.object({ role: z.string().nullish(), account: z.custom<Choice>().nullish(), deferredVariance: z.boolean().optional() }).nullable()),
});
const JournalLink = z.object({ journal_id: z.object({ id: directusId, status: z.string() }), event_id: z.object({ fund_id: directusId.nullable() }) });

function recordedAt(raw: string) {
  const value = raw.replace(" ", "T");
  const [base, fraction = ""] = value.split(".");
  if (!fraction || !Number(fraction)) return base.endsWith(":00") ? base.slice(0, -3) : base;
  return base + "." + (fraction.endsWith("000") ? fraction.slice(0, 3) : fraction);
}

export async function draftAccountingSources(fund: number, signal: AbortSignal) {
  const fund_id = { _eq: fund }, approved = { fund_id, state: { _eq: "APPROVED" } };
  const [counts, [last], resolutions, pendingRequests, pendingPayouts, pendingChanges, financial, links] = await Promise.all([
    readAllPettyCashRows("petty_cash_counts", Variance, { fields: "id,doc_no,recorded_timestamp_text,counted_cash,approved_digest,custodian_id,variance,snapshot_json,decision_snapshot",
      sort: "id", filter: JSON.stringify({ ...approved, variance: { _neq: 0 } }),
    }, signal),
    readPettyCashRows("petty_cash_counts", Variance, { fields: "id,doc_no,recorded_timestamp_text,counted_cash,approved_digest,custodian_id,variance,snapshot_json,decision_snapshot", sort: "-decided_at,-id", limit: "1", filter: JSON.stringify(approved) }, signal),
    readAllPettyCashRows("petty_cash_count_resolutions", z.object({ count_id: directusId }), { fields: "count_id", sort: "count_id", filter: JSON.stringify({ fund_id }) }, signal),
    readPettyCashRows("petty_cash_replenishments", z.object({ id: directusId }), { fields: "id", limit: "1", filter: JSON.stringify({ fund_id, state: { _eq: "PENDING" } }) }, signal),
    readPettyCashRows("petty_cash_replenishments", z.object({ id: directusId }), { fields: "id", limit: "1", filter: JSON.stringify({ fund_id, payout_state: { _eq: "AWAITING" } }) }, signal),
    readPettyCashRows("petty_cash_fund_changes", z.object({ id: directusId }), { fields: "id", limit: "1", filter: JSON.stringify({ fund_id, state: { _eq: "PENDING" } }) }, signal),
    cashCountFinancialSource(fund, signal),
    readAllPettyCashRows("petty_cash_journal_links", JournalLink.extend({ journal_role: z.string(), event_id: JournalLink.shape.event_id.extend({ event_kind: z.string() }) }), {
      fields: "journal_id.id,journal_id.status,journal_role,event_id.fund_id,event_id.event_kind", sort: "id",
      filter: JSON.stringify({ event_id: { context_fund_id: fund_id } }),
    }, signal),
  ]);
  const resolved = new Set(resolutions.map(row => row.count_id));
  const adjustments: CountAdjustment[] = counts.filter(row => !resolved.has(row.id)).map(row => ({
    countId: row.id, docNo: row.doc_no, recordedAt: recordedAt(row.recorded_timestamp_text), custodianId: row.custodian_id,
    custodian: row.snapshot_json.fund.custodian, variance: countMoney(countCents(row.variance)), role: row.decision_snapshot?.role ?? "",
    account: row.decision_snapshot?.account ?? null, reimbursable: row.decision_snapshot?.role === "CASH_OVER_SHORT",
  }));
  const previouslyAppliedVariance = counts.filter(row => !resolved.has(row.id) && !row.decision_snapshot?.deferredVariance)
    .reduce((sum, row) => sum + countCents(row.variance), 0n);
  return { last: last?.decision_snapshot?.deferredVariance ? last : undefined, adjustments, previouslyAppliedVariance, pendingRequests, pendingPayouts, pendingChanges, financial, links };
}

export async function previewPettyCashReplenishment(id: string, countedInput: string | null, signal: AbortSignal): Promise<ReplenishmentPreview> {
  const today = reportNow().slice(0, 10);
  const { row, fund } = await fundForPreview(id, signal);
  const [source, accounting, reviewers, identity] = await Promise.all([
    previewSources(row, null, today, signal), draftAccountingSources(fund.id, signal), cashCountPeople(true, "", 1, 1, signal),
    row.company_id === null ? null : pettyCashCompany({ companyId: row.company_id }, signal),
  ]);
  const { vouchers, lines, blockers, amount, account, lookup, loadAccounts, mappings } = source;
  const { last, adjustments, previouslyAppliedVariance, pendingRequests, pendingPayouts, pendingChanges, financial, links } = accounting;
  if (!reviewers.total) blockers.push("No active Replenishment Approval reviewer is configured. Ask an administrator to assign module access.");
  const variance = adjustments.reduce((sum, item) => sum + countCents(item.variance), 0n);
  const reimbursable = adjustments.reduce((sum, item) => sum + (item.reimbursable ? countCents(item.variance) : 0n), 0n);
  const imprest = countCents(fund.imprest), cash = countCents(fund.expectedCash), receipt = amount - reimbursable;
  const current = !!last && [false, true].some(wrapped => last.approved_digest === cashSourceDigest({ ...fund, status: row.status,
    custodianId: row.custodian_id?.user_id ?? 0 }, financial.vouchers, financial.movement, wrapped));
  if (!last) blockers.push("Record and approve a Cash Count before submitting replenishment.");
  else {
    if (!current) blockers.push("The fund changed after the approved count. Record and approve a fresh Cash Count.");
    if (countedInput !== null) {
      if (!/^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,2})?$/.test(countedInput))
        throw new FundCommandError(400, "VALIDATION_FAILED", "Enter a nonnegative cash amount with at most two decimal places.");
      if (countCents(countedInput) !== countCents(last.counted_cash)) blockers.push("Actual counted cash comes from the approved Cash Count. Record a new count to change it.");
    }
  }
  if (adjustments.length) {
    const noVouchers = blockers.indexOf("There are no paid, unreplenished vouchers.");
    if (noVouchers >= 0) blockers.splice(noVouchers, 1);
  }
  if (pendingPayouts.length) blockers.push("Confirm the previous replenishment payout before submitting another request.");
  if (pendingRequests.length) blockers.push("A replenishment is already Pending for this fund. Decide it in Replenishment Approval first.");
  if (pendingChanges.length) blockers.push("Decide the Pending fund change in Onboarding Approval before submitting replenishment.");
  const custodianAccounts = new Set(mappings.filter(mapping => ["DUE_FROM_CUSTODIAN", "DUE_TO_CUSTODIAN"].includes(mapping.role)).map(mapping => mapping.coa_id));
  const journalIds = [...new Set(links.map(link => link.journal_id.id))];
  const fundingLinks = links.filter(link => link.event_id.fund_id === fund.id && link.event_id.event_kind === "FUND_APPROVED" && link.journal_role === "ORIGINAL");
  const fundingCounts = new Map<number, number>(), postedCounts = new Map<number, number>();
  for (const link of fundingLinks) fundingCounts.set(link.journal_id.id, (fundingCounts.get(link.journal_id.id) ?? 0) + 1);
  for (const link of links) if (link.journal_id.status.toLowerCase() === "posted") postedCounts.set(link.journal_id.id, (postedCounts.get(link.journal_id.id) ?? 0) + 1);
  const fundSources: number[] = [];
  let custodianBalance = 0n;
  for (let offset = 0; offset < journalIds.length; offset += 50) {
    const details = await readAllPettyCashRows("adjusting_entry_details", z.object({ aje_id: directusId, coa_id: directusId, debit: Money, credit: Money }), {
      fields: "aje_id,coa_id,debit,credit", sort: "id", filter: JSON.stringify({ aje_id: { _in: journalIds.slice(offset, offset + 50) } }),
    }, signal);
    for (const line of details) {
      const credit = countCents(line.credit);
      if (credit > 0n) for (let index = 0; index < (fundingCounts.get(line.aje_id) ?? 0); index++) fundSources.push(line.coa_id);
      if (custodianAccounts.has(line.coa_id)) custodianBalance += (countCents(line.debit) - credit) * BigInt(postedCounts.get(line.aje_id) ?? 0);
    }
  }
  if (cash + financial.open + custodianBalance - previouslyAppliedVariance !== imprest) blockers.push("Operational cash, paid vouchers and approved variances do not reconcile to imprest.");
  await loadAccounts([...fundSources, ...adjustments.flatMap(item => item.account?.id ?? [])]);
  const asset = account(row.account_snapshot?.id ?? null, "PETTY_CASH_FUND"), funding = account(fundSources.length === 1 ? fundSources[0] : null, "FUNDING_CASH");
  const roles: Record<string, string> = {};
  for (const line of lines) roles[line.account.id] = line.account.classification === "BS / CURRENT ASSETS" ? "INPUT_VAT" : line.account.classification === "BS / CURRENT LIABILITIES" ? "EWT_PAYABLE" : "EXPENSE";
  if (asset) roles[asset.id] = "PETTY_CASH_FUND";
  if (funding) roles[funding.id] = "FUNDING_CASH";
  add(lines, asset, row.department_id, reimbursable < 0n ? -reimbursable : reimbursable, reimbursable < 0n);
  add(lines, funding, row.department_id, receipt < 0n ? -receipt : receipt, receipt < 0n);
  const varianceLines: ReplenishmentLine[] = [];
  for (const adjustment of adjustments) {
    const chosen = lookup(adjustment.account?.id ?? null, adjustment.role);
    const delta = countCents(adjustment.variance);
    if (!chosen?.eligible) blockers.push(`${adjustment.docNo}: the approved variance account is unavailable or unsuitable.`);
    else if (delta < 0n && adjustment.role === "CASH_OVER_SHORT" && chosen.classification === "IS / OTHER INCOME")
      blockers.push(`${adjustment.docNo}: the approved cash shortage is charged to Other Income. Reclassify the count to Custodian receivable or map Cash Over/Short to an expense account before posting.`);
    else {
      add(varianceLines, chosen, row.department_id, delta < 0n ? -delta : delta, delta < 0n);
      add(varianceLines, asset, row.department_id, delta < 0n ? -delta : delta, delta > 0n);
    }
  }
  const grouped = group(lines);
  if (grouped.length) balance(grouped, blockers);
  if (varianceLines.length) balance(varianceLines, blockers);
  const company = identity?.company ?? {};
  if (!identity?.company) blockers.push("Assign a company to this fund before submitting a new replenishment.");
  const countedCash = countMoney(last ? countCents(last.counted_cash) : cash);
  const shortages = adjustments.reduce((sum, item) => { const value = countCents(item.variance); return sum + (value < 0n ? -value : 0n); }, 0n);
  const overages = adjustments.reduce((sum, item) => { const value = countCents(item.variance); return sum + (value > 0n ? value : 0n); }, 0n);
  const value: ReplenishmentPreview = { fund, countedCash, variance: countMoney(variance), reimbursement: countMoney(receipt), vouchers,
    lines: grouped, token: "", blockers: [...new Set(blockers)], ready: blockers.length === 0, date: today, company,
    reconciliation: { calculationVersion: 3, countId: last?.id ?? 0, countDocNo: last?.doc_no ?? "", countedAt: last ? recordedAt(last.recorded_timestamp_text) : "",
      current, actualCashCounted: countedCash, theoreticalCash: countMoney(imprest - amount), shortages: countMoney(shortages), overages: countMoney(overages),
      adjustments, varianceLines, accountRoles: roles },
  };
  return { ...value, token: replenishmentPreviewToken(value) };
}
