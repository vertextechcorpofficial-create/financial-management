import "server-only";

import { z } from "zod";
import type { ChangePreview, FundInfo } from "../master-types";
import type { Choice } from "../onboarding-types";
import type { ReplenishmentLine } from "../replenishment-types";
import { cashSourceDigest, countCents, countMoney } from "./cash-count-command";
import { cashCountDetails } from "./cash-count-history";
import { directusId, readPettyCashRows } from "../../server/directus";
import { FundCommandError } from "./fund-commands";
import { pettyCashMasterFundPosition } from "./fund-position-report";
import { fundingAccountChoices } from "./funding-account-reads";
import { pettyCashSavedFundChange } from "./master-fund-record";
import { onboardingLookup } from "./onboarding-lookups";
import { draftAccountingSources, replenishmentPreviewToken } from "./replenishment-preview";
import { reportNow } from "./report-filters";

const eq = (value: string | number) => ({ _eq: value });
const supportedTypes = ["INCREASE", "DECREASE", "CUSTODIAN", "CLOSE"];
const ApprovedCount = z.object({ id: directusId, approved_digest: z.string().nullable(), recorded_timestamp_text: z.string() });
const Cutoff = z.object({ closed_through_date: z.string().nullable(), version: z.coerce.number().int().nonnegative() });

export function fundChangeBlockers(fund: FundInfo, type: string, target: bigint | null, newCustodianId: number | null,
  activeReplacement: boolean, accounting: Awaited<ReturnType<typeof draftAccountingSources>>) {
  const imprest = countCents(fund.imprest), cash = countCents(fund.expectedCash), { financial, adjustments } = accounting;
  const blockers: string[] = [];
  if (fund.status !== "ACTIVE") blockers.push("An Active fund is required.");
  if (!supportedTypes.includes(type)) blockers.push("Select a valid fund change.");
  if (accounting.pendingRequests.length) blockers.push("Decide the Pending replenishment before changing this fund.");
  if (type === "INCREASE" && (target === null || target <= imprest)) blockers.push("The new imprest must be higher than the current amount.");
  if (type === "DECREASE") {
    if (target === null || target <= 0n || target >= imprest || target < countCents(fund.perVoucherLimit))
      blockers.push("The new imprest must be positive, below current imprest, and at least the per-voucher limit.");
    else if (imprest - target > cash) blockers.push("Available cash no longer covers the decrease.");
  }
  if (type === "CUSTODIAN" && (!activeReplacement || newCustodianId === fund.custodianId))
    blockers.push("Select a different active custodian.");
  if (type === "CLOSE" && financial.vouchers.length)
    blockers.push("Replenish or void all open vouchers and resolve pending approvals/corrections before closing.");
  const pending = adjustments.reduce((total, adjustment) => total + countCents(adjustment.variance), 0n);
  if (cash + financial.open - pending !== imprest) blockers.push("Cash, paid open vouchers and approved variances do not reconcile to imprest.");
  return blockers;
}

export async function preparePettyCashFundChange(id: number, fundingId: number | null, signal: AbortSignal) {
  const saved = await pettyCashSavedFundChange(id, signal);
  if (!saved) return null;
  const { change, countId, requestedTimestamp } = saved, type = change.type;
  const asOf = reportNow(), today = asOf.slice(0, 10);
  const position = await pettyCashMasterFundPosition(change.fundId, asOf, signal);
  if (!position) throw new FundCommandError(404, "NOT_FOUND", "Petty Cash fund not found.");
  const { fund } = position;
  const cashRequired = type !== "CUSTODIAN", journal = change.decision.journal ?? "";
  if (change.state !== "PENDING") {
    const [count] = countId === null ? [] : await cashCountDetails([countId], signal);
    const review: ChangePreview = { change, fund, count: count ?? null, accountingDate: change.decidedAt.slice(0, 10), lines: change.decision.lines ?? [],
      blockers: [], token: "", canApprove: false, canReject: false, cashRequired, fundingRequired: false, journal };
    return { review, source: null, cutoffVersion: null, closingAdjustments: [] };
  }

  const account = async (id: number | null | undefined, role: string) => id == null ? null
    : (await onboardingLookup("accounts", new URLSearchParams({ id: String(id), role }), signal)).items[0] ?? null;
  const countType = type === "CUSTODIAN" ? "TURNOVER" : type === "CLOSE" ? "CLOSURE" : null;
  const [accounting, [support], [cutoff], replacement] = await Promise.all([
    draftAccountingSources(change.fundId, signal),
    countType ? readPettyCashRows("petty_cash_counts", ApprovedCount, {
      fields: "id,approved_digest,recorded_timestamp_text", sort: "-recorded_timestamp_text,-id", limit: "1",
      filter: JSON.stringify({ fund_id: eq(fund.id), count_type: eq(countType), recorded_at: { _gte: requestedTimestamp.slice(0, 19).replace(" ", "T") },
        custodian_id: eq(fund.custodianId), state: eq("APPROVED") }),
    }, signal) : [],
    cashRequired ? readPettyCashRows("adjusting_entry_settings", Cutoff, {
      fields: "closed_through_date,version", filter: JSON.stringify({ id: eq(1) }), limit: "1",
    }, signal) : [],
    type === "CUSTODIAN" && change.newCustodianId !== null
      ? onboardingLookup("personnel", new URLSearchParams({ id: String(change.newCustodianId) }), signal) : null,
  ]);
  const { financial, adjustments } = accounting;
  const source = cashSourceDigest(fund, financial.vouchers, financial.movement);
  const imprest = countCents(fund.imprest);
  const target = change.newImprest === null ? null : countCents(change.newImprest);
  const blockers = fundChangeBlockers(fund, type, target, change.newCustodianId, Boolean(replacement?.items[0]?.eligible), accounting);
  if (change.requestedFund.imprest !== fund.imprest || change.requestedFund.custodianId !== fund.custodianId)
    blockers.push("The approved fund terms changed after this request. Reject it and submit a new request.");

  const [savedCount] = support && support.recorded_timestamp_text >= requestedTimestamp ? await cashCountDetails([support.id], signal) : [];
  const count = savedCount ?? null;
  if (countType && !count)
    blockers.push(`Record a current ${type === "CLOSE" ? "Fund closure" : "Custodian turnover"} count after this request in Cash Count.`);
  else if (count && support.approved_digest !== source)
    blockers.push("The supporting count is stale. Recount after the intervening financial change.");
  const counted = count ? countCents(count.snapshot.countedCash) : 0n;
  const fundingRequired = type === "INCREASE" || type === "DECREASE" || type === "CLOSE" && counted > 0n;
  const lines: ReplenishmentLine[] = [];
  function add(choice: Choice | null, value: bigint, debit: boolean) {
    if (choice && value > 0n) lines.push({ account: choice, departmentId: fund.departmentId,
      debit: debit ? countMoney(value) : "0.00", credit: debit ? "0.00" : countMoney(value) });
  }
  if (cashRequired) {
    const [asset, bank] = await Promise.all([
      account(fund.account.id, "PETTY_CASH_FUND"), fundingRequired ? account(fundingId, "FUNDING_CASH") : null,
    ]);
    if (!asset?.eligible) blockers.push(asset?.reason ?? "Select a valid petty cash fund account.");
    if (fundingRequired && !bank?.eligible) blockers.push(bank?.reason ?? "Select a valid funding cash account.");
    if (bank?.eligible) {
      const page = await fundingAccountChoices({ search: "", page: 1, pageSize: 25, id: bank.id }, signal);
      if (!page.items.some(row => row.eligible))
        blockers.push("Select an active registered bank account linked to a valid Cash in Bank GL account.");
    }
    if (bank && asset && bank.id === asset.id) blockers.push("The funding/return account must differ from the fund account.");
    if (type === "INCREASE") {
      const delta = (target ?? imprest) - imprest;
      add(asset, delta, true); add(bank, delta, false);
    } else if (type === "DECREASE") {
      const delta = imprest - (target ?? imprest);
      add(bank, delta, true); add(asset, delta, false);
    } else if (type === "CLOSE") {
      if (countCents(position.outstandingAccrual) !== 0n || countCents(position.glBalance) !== imprest)
        blockers.push("Resolve the fund GL balance and outstanding accrual reversals before closure.");
      add(bank, counted, true);
      for (const adjustment of adjustments) {
        const current = adjustment.account ? await account(adjustment.account.id, adjustment.role) : null;
        if (!current?.eligible) {
          blockers.push(adjustment.docNo + ": the approved variance account is unavailable or unsuitable.");
          continue;
        }
        const variance = countCents(adjustment.variance);
        if (variance < 0n && adjustment.role === "CASH_OVER_SHORT" && current.classification === "IS / OTHER INCOME")
          blockers.push(adjustment.docNo + ": the approved cash shortage is charged to Other Income. Reclassify the count to Custodian receivable or map Cash Over/Short to an expense account before posting.");
        add(adjustment.account, variance < 0n ? -variance : variance, variance < 0n);
        add(asset, variance < 0n ? -variance : variance, variance > 0n);
      }
      add(asset, counted, false);
    }
    if (!cutoff) blockers.push("The accounting cutoff is not configured.");
    else if (cutoff.closed_through_date && today <= cutoff.closed_through_date) blockers.push("Today's Manila accounting date is closed.");
    const debit = lines.reduce((sum, line) => sum + countCents(line.debit), 0n), credit = lines.reduce((sum, line) => sum + countCents(line.credit), 0n);
    if (debit <= 0n || debit !== credit) blockers.push("The posting must balance exactly.");
  }
  const token = replenishmentPreviewToken({ change, fund, source, count, lines, blockers, date: today });
  const review: ChangePreview = { change, fund, count, accountingDate: today, lines, blockers: [...new Set(blockers)], token,
    canApprove: blockers.length === 0, canReject: true, cashRequired, fundingRequired, journal };
  return { review, source, cutoffVersion: cutoff?.version ?? null, closingAdjustments: type === "CLOSE" ? adjustments : [] };
}

export async function pettyCashFundChangeReview(id: number, fundingId: number | null, signal: AbortSignal): Promise<ChangePreview | null> {
  return (await preparePettyCashFundChange(id, fundingId, signal))?.review ?? null;
}
