import "server-only";

import { z } from "zod";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { reportNow } from "./report-filters";
import { decidedReplenishmentReview, replenishmentTimestamp } from "./replenishment-reads";
import { draftAccountingSources, replenishmentAccountChoice, ReplenishmentLedgerAccount, replenishmentLedgerFields, replenishmentPreviewToken, replenishmentTokenDecimal } from "./replenishment-preview";
import type { ReplenishmentLine, ReplenishmentRequest } from "../replenishment-types";

const Money = z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/));
const Json = z.union([z.string().transform(value => JSON.parse(value) as unknown), z.unknown()]);
const Member = z.object({ id: directusId, replenishment_id: directusId, fund_id: directusId, voucher_id: directusId,
  revision_id: directusId, net_cash: Money, state: z.string(), reserved_voucher_id: directusId.nullable(),
});
const Voucher = z.object({ id: directusId, fund_id: directusId, current_revision_id: directusId.nullable(),
  pending_revision_id: directusId.nullable(), paid_net_cash: Money, state: z.string(), version: z.coerce.number().int().nonnegative(),
  accrued: z.union([z.boolean(), z.number(), z.string()]),
});
const Fund = z.object({ status: z.string(), expected_cash: Money, imprest_amount: Money, department_id: directusId,
  version: z.coerce.number().int().nonnegative(), account_snapshot: Json.pipe(z.object({ id: directusId.nullish() }).nullable()),
});
const CountReservation = z.object({ count_id: directusId, fund_id: directusId, state: z.string(), variance: Money, snapshot_json: Json });
const Count = z.object({ id: directusId, state: z.string(), variance: Money,
  decision_snapshot: Json.pipe(z.object({ role: z.string().nullish(), account: z.unknown() }).nullable()) });
const Accounts = z.object({ expense_coa_id: directusId, department_id: directusId, expense_base: Money, revision_id: directusId });
const JournalLine = z.object({ aje_id: directusId, coa_id: directusId, debit: Money, credit: Money });
const economicLines = (lines: ReplenishmentLine[]) => lines.map(line =>
  [line.account.id, line.departmentId, countMoney(countCents(line.debit)), countMoney(countCents(line.credit))].join(":")).sort().join("|");
const amount = (lines: ReplenishmentLine[], id: number) => lines.filter(line => line.account.id === id)
  .reduce((sum, line) => sum + countCents(line.debit) - countCents(line.credit), 0n);
// Spring serializes JDBC DATE columns from the Manila connection as UTC instants.
const springSqlDate = (date: string) => new Date(date + "T00:00:00+08:00").toISOString();

export async function reviewPendingReplenishment(request: ReplenishmentRequest, canViewJournal: boolean, signal: AbortSignal) {
  return (await prepareReplenishmentApproval(request, canViewJournal, signal)).review;
}

export async function prepareReplenishmentApproval(request: ReplenishmentRequest, canViewJournal: boolean, signal: AbortSignal) {
  const p = request.snapshot, recon = p?.reconciliation;
  if (!p || !p.vouchers.length && !recon) throw new FundCommandError(409, "CONFLICT", "The submitted reconciliation is missing.");
  const id = request.id, fundId = request.fundId, date = reportNow().slice(0, 10);
  const filter = (field: string, val: unknown) => JSON.stringify({ [field]: { _eq: val } });
  const [[fund], review, accounting, members, reservations, mappings, cutoff, [times]] = await Promise.all([
    readPettyCashRows("petty_cash_funds", Fund, { fields: Object.keys(Fund.shape).join(","), filter: filter("id", fundId), limit: "1" }, signal),
    decidedReplenishmentReview(request, canViewJournal, signal), draftAccountingSources(fundId, signal),
    readAllPettyCashRows("petty_cash_replenishment_items", Member, { fields: Object.keys(Member.shape).join(","), filter: filter("replenishment_id", id), sort: "voucher_id" }, signal),
    recon ? readAllPettyCashRows("petty_cash_replenishment_counts", CountReservation, {
      fields: Object.keys(CountReservation.shape).join(","), filter: filter("replenishment_id", id), sort: "count_id",
    }, signal) : [],
    readAllPettyCashRows("petty_cash_account_mappings", z.object({ coa_id: directusId }), {
      fields: "coa_id", sort: "coa_id", filter: JSON.stringify({ settings_id: { _eq: 1 }, is_current: { _eq: 1 },
        role: { _in: ["DUE_FROM_CUSTODIAN", "DUE_TO_CUSTODIAN"] } }),
    }, signal),
    readPettyCashRows("adjusting_entry_settings", z.object({ closed_through_date: z.string().nullable(), version: z.coerce.number() }),
      { fields: "closed_through_date,version", filter: filter("id", 1), limit: "1" }, signal),
    readPettyCashRows("petty_cash_replenishments", z.object({ submitted_timestamp_text: z.string() }),
      { fields: "submitted_timestamp_text", filter: filter("id", id), limit: "1" }, signal),
  ]);
  if (!fund) throw new FundCommandError(404, "NOT_FOUND", "Fund not found.");
  const blockers: string[] = [];
  if (fund.status !== "ACTIVE") blockers.push("The fund must be Active before replenishment can be approved.");
  if (members.length !== p.vouchers.length) blockers.push("The reserved voucher membership does not match this request.");
  const readInBatches = async <T>(ids: number[], read: (batch: number[]) => Promise<T[]>) => {
    const values: T[] = [], unique = [...new Set(ids)];
    for (let offset = 0; offset < unique.length; offset += 50) values.push(...await read(unique.slice(offset, offset + 50)));
    return values;
  };
  const memberIds = members.map(item => item.voucher_id);
  const [vouchers, accruals, counts, lines, journalLines] = await Promise.all([
    readInBatches(memberIds, batch => readPettyCashRows("petty_cash_vouchers", Voucher, {
      fields: Object.keys(Voucher.shape).join(","), limit: String(batch.length), filter: JSON.stringify({ id: { _in: batch } }),
    }, signal)),
    readInBatches(memberIds, batch => readAllPettyCashRows("petty_cash_accrual_items", z.object({ voucher_id: directusId,
      accrual_id: z.object({ id: directusId, reversal_date: z.string() }),
    }), { fields: "voucher_id,accrual_id.id,accrual_id.reversal_date", sort: "id", filter: JSON.stringify({ voucher_id: { _in: batch } }) }, signal)),
    readInBatches(reservations.map(item => item.count_id), batch => readPettyCashRows("petty_cash_counts", Count, {
      fields: Object.keys(Count.shape).join(","), limit: String(batch.length), filter: JSON.stringify({ id: { _in: batch } }),
    }, signal)),
    readInBatches(p.vouchers.map(item => item.revisionId), batch => readAllPettyCashRows("petty_cash_voucher_lines", Accounts, {
      fields: Object.keys(Accounts.shape).join(","), sort: "id", filter: JSON.stringify({ revision_id: { _in: batch }, active: { _eq: 1 } }),
    }, signal)),
    readInBatches(accounting.links.map(link => link.journal_id.id), batch => readAllPettyCashRows("adjusting_entry_details", JournalLine, {
      fields: Object.keys(JournalLine.shape).join(","), sort: "id", filter: JSON.stringify({ aje_id: { _in: batch } }),
    }, signal)),
  ]);
  const reversals = new Set((await readInBatches(accruals.map(item => item.accrual_id.id), batch => readAllPettyCashRows(
    "petty_cash_journal_links", z.object({ event_id: z.object({ accrual_id: directusId }) }), {
      fields: "event_id.accrual_id", sort: "id", filter: JSON.stringify({ event_id: { accrual_id: { _in: batch } }, journal_role: { _eq: "REVERSAL" },
        accounting_date: { _lte: date }, journal_id: { status: { _eq: "Posted" } } }),
    }, signal))).map(item => item.event_id.accrual_id));
  let memberTotal = 0n;
  const memberEvidence = members.map(membership => {
    const voucher = vouchers.find(item => item.id === membership.voucher_id);
    const saved = p.vouchers.find(item => item.id === membership.voucher_id);
    const cash = countCents(membership.net_cash);
    if (!saved || !voucher || membership.state !== "RESERVED" || voucher.fund_id !== fundId || voucher.state !== "SUBMITTED"
      || voucher.current_revision_id !== membership.revision_id || voucher.pending_revision_id !== null || saved.revisionId !== membership.revision_id
      || countCents(saved.netCash) !== cash || countCents(voucher.paid_net_cash) !== cash) blockers.push("A reserved voucher changed or no longer belongs to this request.");
    const accrual = accruals.filter(item => item.voucher_id === membership.voucher_id).map(item => item.accrual_id);
    if (voucher && [true, 1, "1"].includes(voucher.accrued)) {
      if (accrual.length !== 1 || accrual[0].reversal_date > date) blockers.push(`${saved?.docNo ?? "A voucher"} was accrued. Approve on or after its reversal date.`);
      else if (!reversals.has(accrual[0].id)) blockers.push("The linked accrual reversal is not posted and effective.");
    }
    memberTotal += cash;
    return { membership: { ...membership, net_cash: replenishmentTokenDecimal(membership.net_cash) }, revision: voucher?.current_revision_id ?? null,
      state: voucher?.state ?? "", accrual: accrual.map(item => ({ ...item, reversal_date: springSqlDate(item.reversal_date) })) };
  });
  const variance = countCents(p.variance), receipt = countCents(p.reimbursement), imprest = countCents(p.fund.imprest), counted = countCents(p.countedCash);
  if (!recon && (variance !== counted - countCents(p.fund.expectedCash) || receipt !== imprest - counted || receipt < 0n
    || counted < 0n || counted > imprest || memberTotal !== variance + receipt)) blockers.push("The submitted reconciliation does not match its voucher amounts.");
  const reimbursable = recon?.adjustments.reduce((sum, part) => sum + ((recon.calculationVersion >= 3 ? part.reimbursable : part.role === "CASH_OVER_SHORT")
    ? countCents(part.variance) : 0n), 0n) ?? 0n;
  if (!recon || accounting.last?.id !== recon.countId)
    blockers.push("Reject this request and submit a new replenishment based on a cleared cash count.");
  const clearingMappings = receipt === 0n ? [] : await readPettyCashRows("petty_cash_account_mappings",
    z.object({ coa_id: directusId }), { fields: "coa_id", limit: "2",
      filter: JSON.stringify({ settings_id: { _eq: 1 }, is_current: { _eq: 1 }, role: { _eq: "REPLENISHMENT_CLEARING" } }),
    }, signal);
  const clearingAccountId = clearingMappings.length === 1 ? clearingMappings[0].coa_id : null;
  const assetId = fund.account_snapshot?.id ?? 0;
  const roles = new Map<number, string>(), expenses = new Map<string, bigint>();
  const funding = accounting.links.filter(link => link.event_id.fund_id === fundId && link.event_id.event_kind === "FUND_APPROVED" && link.journal_role === "ORIGINAL")
    .flatMap(link => journalLines.filter(line => line.aje_id === link.journal_id.id && countCents(line.credit) > 0n).map(line => line.coa_id));
  const ledgerIds = [...Object.keys(recon?.accountRoles ?? {}).map(Number), ...p.lines.map(line => line.account.id),
    ...(recon?.adjustments.flatMap(item => item.account?.id ?? []) ?? []), ...lines.map(line => line.expense_coa_id), ...funding, assetId, clearingAccountId ?? 0];
  const ledger = await readInBatches(ledgerIds.filter(Boolean), batch => readPettyCashRows("chart_of_accounts", ReplenishmentLedgerAccount, {
    fields: replenishmentLedgerFields, limit: String(batch.length), filter: JSON.stringify({ coa_id: { _in: batch } }),
  }, signal));
  const select = (account: number, role: string) => {
    const found = ledger.find(row => row.coa_id === account);
    return found ? replenishmentAccountChoice(found, role) : null;
  };
  const clearingAccount = ledger.find(row => row.coa_id === clearingAccountId);
  if (receipt !== 0n && (!clearingAccount || clearingAccount.status?.toLowerCase() !== "approved"
    || clearingAccount.bsis_code?.bsis_code !== "BS" || clearingAccount.account_type?.account_name !== "CURRENT LIABILITIES"
    || (recon?.accountRoles ?? {})[clearingAccount.coa_id]))
    blockers.push("Map an approved and distinct Replenishment Clearing liability account in Onboarding.");
  if (recon) {
    if (recon.adjustments.reduce((sum, item) => sum + countCents(item.variance), 0n) !== variance || memberTotal - reimbursable !== receipt)
      blockers.push("The reimbursement does not match paid vouchers less reimbursable variances.");
    const expected = new Set([recon.countId, ...recon.adjustments.map(item => item.countId)]);
    if (expected.size !== reservations.length || reservations.some(item => !expected.has(item.count_id))) blockers.push("The reserved cash counts do not match this request.");
    for (const item of reservations) {
      const count = counts.find(row => row.id === item.count_id);
      if (item.state !== "RESERVED" || item.fund_id !== fundId || count?.state !== "APPROVED" || countCents(item.variance) !== countCents(count.variance))
        blockers.push("A reserved cash count changed or is already posted.");
      const saved = recon.adjustments.find(row => row.countId === item.count_id);
      if (saved) {
        if (replenishmentPreviewToken({ ...saved, reimbursable: saved.reimbursable === true }) !==
            replenishmentPreviewToken({ ...(item.snapshot_json as object), reimbursable: (item.snapshot_json as { reimbursable?: boolean }).reimbursable === true }))
          blockers.push("A saved variance classification changed.");
        if (!saved.account || saved.role !== count?.decision_snapshot?.role ||
            replenishmentPreviewToken(saved.account) !== replenishmentPreviewToken(count?.decision_snapshot?.account ?? null))
          blockers.push("The approved variance account changed.");
      } else if (countCents(item.variance) !== 0n) blockers.push("A nonzero reserved variance is missing from the journal.");
    }
    for (const item of recon.adjustments) if (!item.account || !select(item.account.id, item.role)?.eligible)
      blockers.push(`${item.docNo}: the approved variance account is no longer eligible.`);
    const asset = select(assetId, "PETTY_CASH_FUND");
    if (!asset?.eligible) blockers.push("The Petty Cash asset account is unavailable.");
    const expectedLines: ReplenishmentLine[] = [];
    for (const item of recon.adjustments) {
      const chosen = item.account && select(item.account.id, item.role);
      const delta = countCents(item.variance);
      if (!chosen?.eligible) { blockers.push(`${item.docNo}: the approved variance account is unavailable or unsuitable.`); continue; }
      if (delta < 0n && item.role === "CASH_OVER_SHORT" && chosen.classification === "IS / OTHER INCOME") {
        blockers.push(`${item.docNo}: the approved cash shortage is charged to Other Income. Reclassify the count to Custodian receivable or map Cash Over/Short to an expense account before posting.`);
        continue;
      }
      const money = countMoney(delta < 0n ? -delta : delta), over = delta > 0n;
      expectedLines.push({ account: chosen, departmentId: fund.department_id, debit: over ? "0.00" : money, credit: over ? money : "0.00" });
      if (asset) expectedLines.push({ account: asset, departmentId: fund.department_id, debit: over ? money : "0.00", credit: over ? "0.00" : money });
    }
    if (economicLines(expectedLines) !== economicLines(recon.varianceLines)) blockers.push("The variance journal does not match the approved count amounts and accounts.");
  }
  const custodyIds = new Set(mappings.map(mapping => mapping.coa_id));
  const custody = accounting.links.filter(link => link.journal_id.status.toLowerCase() === "posted").reduce((sum, link) =>
    sum + journalLines.filter(line => line.aje_id === link.journal_id.id && custodyIds.has(line.coa_id))
      .reduce((value, line) => value + countCents(line.debit) - countCents(line.credit), 0n), 0n);
  const pending = accounting.adjustments.reduce((sum, item) => sum + countCents(item.variance), 0n);
  if (countCents(fund.expected_cash) + accounting.financial.open + custody - pending !== countCents(fund.imprest_amount)
    || countCents(fund.imprest_amount) !== imprest) blockers.push("The fund's cash, open vouchers and approved variances do not reconcile with the submitted imprest.");
  for (const voucher of p.vouchers) for (const line of lines.filter(item => item.revision_id === voucher.revisionId)) {
    roles.set(line.expense_coa_id, "EXPENSE");
    const key = line.expense_coa_id + ":" + line.department_id;
    expenses.set(key, (expenses.get(key) ?? 0n) + countCents(line.expense_base));
  }
  if (receipt > 0n && funding.length === 1) roles.set(funding[0], "FUNDING_CASH");
  else if (receipt > 0n) blockers.push("The original approved funding account is unavailable.");
  if (recon) {
    if (amount(p.lines, assetId) !== -reimbursable || (funding.length === 1 ? amount(p.lines, funding[0]) : 0n) !== -receipt)
      blockers.push("The restoration and bank lines do not match the reimbursable variance and cash transfer.");
    roles.clear();
    for (const [id, role] of Object.entries(recon.accountRoles)) roles.set(Number(id), role);
  }
  for (const line of p.lines) {
    if (roles.has(line.account.id)) continue;
    const classification = line.account.classification, debit = countCents(line.debit) > 0n;
    if (recon) blockers.push("A saved journal account has no explicit posting role.");
    else if (debit && classification === "BS / CURRENT ASSETS") roles.set(line.account.id, "INPUT_VAT");
    else if (!debit && classification === "BS / CURRENT LIABILITIES") roles.set(line.account.id, "EWT_PAYABLE");
    else if (variance !== 0n && debit === (variance < 0n) && ["IS / GENERAL AND ADMINISTRATIVE EXPENSES", "IS / OTHER INCOME"].includes(classification))
      roles.set(line.account.id, "CASH_OVER_SHORT");
    else blockers.push("A saved journal account has an unsupported posting role.");
  }
  const accounts: unknown[] = [];
  for (const [id, role] of [...roles].sort(([a], [b]) => a - b)) {
    const chosen = select(id, role);
    if (!chosen?.eligible) blockers.push(chosen ? `${chosen.code} · ${chosen.name}: ${chosen.reason}` : "A saved journal account is missing.");
    accounts.push(chosen ?? { id });
  }
  if (!recon && variance !== 0n) {
    const varianceAccounts = p.lines.filter(line => line.account.classification.startsWith("IS / ") && (variance < 0n
      ? countCents(line.debit) - (expenses.get(line.account.id + ":" + line.departmentId) ?? 0n) === -variance : countCents(line.credit) === variance));
    if (varianceAccounts.length !== 1) blockers.push("The saved Cash Over/Short line does not match the variance.");
    for (const line of varianceAccounts) {
      const chosen = select(line.account.id, "CASH_OVER_SHORT");
      if (!chosen?.eligible) blockers.push("The saved Cash Over/Short account is missing or unsuitable.");
      accounts.push(chosen ?? { id: line.account.id, role: "CASH_OVER_SHORT" });
    }
  }
  const sumLines = (entries: ReplenishmentLine[], isVariance: boolean) => entries.reduce(([dr, cr], line) => {
    const d = countCents(line.debit), c = countCents(line.credit);
    if (d < 0n || c < 0n || (d > 0n) === (c > 0n) || !isVariance && !roles.has(line.account.id))
      blockers.push(isVariance ? "Invalid variance journal line." : "A saved journal line is invalid.");
    return [dr + d, cr + c];
  }, [0n, 0n]);
  const [dr, cr] = sumLines(p.lines, false);
  if ((!recon || p.lines.length) && (dr <= 0n || dr !== cr)) blockers.push("The saved journal must balance exactly before approval.");
  if (recon) {
    const [vd, vc] = sumLines(recon.varianceLines, true);
    if (vd !== vc || recon.adjustments.length && vd <= 0n) blockers.push("The variance journal must balance exactly.");
    if (!p.lines.length && vd === 0n) blockers.push("There is no journal to post.");
  }
  if (request.attachments.some(item => item.state !== "READY" || !item.stored)) blockers.push("Supporting documents are incomplete. Reject this request so a corrected package can be prepared.");
  if (cutoff.length !== 1) blockers.push("The shared accounting cutoff is not configured.");
  else if (cutoff[0].closed_through_date && date <= cutoff[0].closed_through_date) blockers.push("Today's Manila accounting date is in a closed period.");
  const canonicalRequest = { ...request, submittedAt: replenishmentTimestamp(times.submitted_timestamp_text) };
  const cutoffEvidence = cutoff.map(row => ({ ...row, closed_through_date: row.closed_through_date ? springSqlDate(row.closed_through_date) : null }));
  const reviewToken = replenishmentPreviewToken({ request: canonicalRequest, members: memberEvidence, accounts, clearingAccount, cutoff: cutoffEvidence, date, blockers,
    ...(recon ? { counts: recon } : {}) });
  return {
    review: { ...review, row: { ...review.row, request: canonicalRequest }, accountingDate: date, reviewToken,
      clearingAccount: clearingAccount ? { code: clearingAccount.gl_code, name: clearingAccount.account_title } : null,
      blockers: [...new Set(blockers)], canApprove: blockers.length === 0, canReject: true },
    evidence: { clearingAccountId, fundVersion: fund.version, cutoffVersion: cutoff[0]?.version ?? null,
      vouchers: vouchers.map(item => ({ id: item.id, version: item.version })),
      accounts: ledger.map(item => ({ id: item.coa_id, code: item.gl_code, title: item.account_title, status: item.status,
        classification: (item.bsis_code?.bsis_code ?? "") + " / " + (item.account_type?.account_name ?? "") })),
    },
  };
}
