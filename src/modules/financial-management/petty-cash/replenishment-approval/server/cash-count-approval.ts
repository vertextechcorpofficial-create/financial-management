import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { CountApproval } from "../master-types";
import type { Choice } from "../onboarding-types";
import { cashCountFinancialSource, cashSourceDigest, countCents } from "./cash-count-command";
import { cashCountDetail } from "./cash-count-history";
import { cashCountFunds } from "./cash-count-reads";
import { directusId, readAllPettyCashRows, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";

const Classification = z.enum(["CUSTODIAN", "CASH_OVER_SHORT"]);
const Input = z.object({ requestId: fundRequestKey, version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  reviewToken: z.string().length(64).optional(), classification: Classification.optional(), reason: z.string().trim().max(1000).default("") });
const Fields = z.object({ custodian_id: directusId, source_digest: z.string(), decision_snapshot: z.object({
  cashBefore: z.string().optional(), cashAfter: z.string().optional(),
}).nullable() });
const Mapping = z.object({ role: z.string(), coa_id: directusId });
const Account = z.object({ coa_id: directusId, gl_code: z.string(), account_title: z.string(), status: z.string(),
  bsis_code: z.object({ bsis_code: z.string() }).nullable(), account_type: z.object({ account_name: z.string() }).nullable() });
const Money = z.union([z.string(), z.number().transform(String)]).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/));
const Receipt = z.object({ request_key: fundRequestKey, actor_user_id: directusId,
  operation: z.enum(["COUNT_APPROVED", "COUNT_REJECTED"]), input_hash: z.string(),
  result_json: z.object({ countId: directusId, version: z.number().int(), eventId: directusId }) });
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const filter = (value: object) => JSON.stringify(value);
const custodyRoles = new Set(["DUE_FROM_CUSTODIAN", "DUE_TO_CUSTODIAN"]);

async function journalLines(fundId: number, accounts: number[], signal: AbortSignal, funding = false) {
  if (!accounts.length) return [];
  const sources = await readAllPettyCashRows("petty_cash_journal_links", z.object({ journal_id: directusId }), {
    fields: "journal_id", sort: "id",
    filter: filter({ event_id: funding ? { fund_id: { _eq: fundId }, event_kind: { _eq: "FUND_APPROVED" } }
      : { context_fund_id: { _eq: fundId } }, journal_id: { status: { _eq: "Posted" } } }),
  }, signal);
  const ids = [...new Set(sources.map(row => row.journal_id))];
  const lines: { debit: string; credit: string }[] = [];
  for (let start = 0; start < ids.length; start += 50) {
    lines.push(...await readAllPettyCashRows("adjusting_entry_details", z.object({ debit: Money, credit: Money }), {
      fields: "debit,credit", sort: "id",
      filter: filter({ aje_id: { _in: ids.slice(start, start + 50) }, coa_id: { _in: accounts } }),
    }, signal));
  }
  return lines;
}

async function availableVariance(fundId: number, signal: AbortSignal) {
  const [approved, resolutions] = await Promise.all([
    readAllPettyCashRows("petty_cash_counts", z.object({ id: directusId, variance: Money, decision_snapshot: z.object({ deferredVariance: z.boolean().optional() }).nullable() }), {
      fields: "id,variance,decision_snapshot", sort: "id", filter: filter({ fund_id: { _eq: fundId }, state: { _eq: "APPROVED" }, variance: { _neq: 0 } }),
    }, signal),
    readAllPettyCashRows("petty_cash_count_resolutions", z.object({ count_id: directusId }), {
      fields: "count_id", sort: "count_id", filter: filter({ fund_id: { _eq: fundId } }),
    }, signal),
  ]);
  const resolved = new Set(resolutions.map(row => row.count_id));
  return approved.reduce((sum, row) => sum + (resolved.has(row.id) || row.decision_snapshot?.deferredVariance ? 0n : countCents(row.variance)), 0n);
}

function accountChoice(ledger: z.output<typeof Account>, role: string): Choice {
  const classification = [ledger.bsis_code?.bsis_code, ledger.account_type?.account_name].filter(Boolean).join(" / ");
  const correctClass = role === "CASH_OVER_SHORT" ? ["IS / GENERAL AND ADMINISTRATIVE EXPENSES", "IS / OTHER INCOME"].includes(classification)
    : classification === (role === "DUE_FROM_CUSTODIAN" ? "BS / CURRENT ASSETS" : "BS / CURRENT LIABILITIES");
  const approvedStatus = ["pending", "approved"].includes(ledger.status.toLowerCase());
  const fixture = custodyRoles.has(role) && (/^(DMY-|QA-)|^(RTEST|TEST)$/i.test(ledger.gl_code) || /dummy|test/i.test(ledger.account_title));
  const eligible = correctClass && approvedStatus && !fixture;
  const reason = eligible ? null : !approvedStatus ? `Account must be Pending or Approved; current status: ${ledger.status}.`
    : fixture ? "Test and dummy accounts cannot be used for custodian balances." : "Account classification is unsuitable for this role.";
  return { id: ledger.coa_id, code: ledger.gl_code, name: ledger.account_title, status: ledger.status, classification, eligible, reason, details: {} };
}

export async function prepareCountDecision(id: number, classification: string | null, signal: AbortSignal) {
  const count = await cashCountDetail(id, signal);
  if (!count?.review) throw new FundCommandError(404, "NOT_FOUND", "Cash count not found.");
  const [fields] = await readPettyCashRows("petty_cash_counts", Fields, {
    fields: "custodian_id,source_digest,decision_snapshot", limit: "1", filter: filter({ id: { _eq: id } }),
  }, signal);
  if (!fields) throw new FundCommandError(404, "NOT_FOUND", "Cash count not found.");
  const pending = count.review.state === "PENDING";
  const selection = Classification.safeParse(pending && classification ? classification : count.review.role === "CASH_OVER_SHORT" ? "CASH_OVER_SHORT" : "CUSTODIAN");
  if (!selection.success) throw new FundCommandError(400, "INVALID_REQUEST", "Choose Custodian account or Cash Over/Short.");
  const selected = selection.data;
  const delta = countCents(count.snapshot.variance);
  const role = delta === 0n ? "" : selected === "CASH_OVER_SHORT" ? selected : delta < 0n ? "DUE_FROM_CUSTODIAN" : "DUE_TO_CUSTODIAN";
  const review: CountApproval = { count, classification: selected, role, account: count.review.account, cashBefore: fields.decision_snapshot?.cashBefore ?? count.snapshot.fund.expectedCash,
    cashAfter: fields.decision_snapshot?.cashAfter ?? count.snapshot.fund.expectedCash, blockers: [], canApprove: false, canReject: pending, reviewToken: "" };
  if (!pending) return { review, fundVersion: null };
  const deferVariance = !["CLOSURE", "TURNOVER"].includes(count.snapshot.type);
  review.cashAfter = deferVariance ? review.cashBefore : count.snapshot.countedCash;
  const [[fund], source, mappings, unposted, replenishments, outstandingPayouts, clearedCounts] = await Promise.all([
    cashCountFunds(signal, count.fundId), cashCountFinancialSource(count.fundId, signal),
    readAllPettyCashRows("petty_cash_account_mappings", Mapping, {
      fields: "role,coa_id", sort: "id", filter: filter({ settings_id: { _eq: 1 }, is_current: { _eq: 1 } }),
    }, signal),
    availableVariance(count.fundId, signal),
    readPettyCashRows("petty_cash_replenishments", z.object({ snapshot_json: z.object({ reconciliation: z.unknown().optional() }).nullish() }), {
      fields: "snapshot_json", limit: "1", filter: filter({ fund_id: { _eq: count.fundId }, state: { _eq: "PENDING" } }),
    }, signal),
    readPettyCashRows("petty_cash_replenishments", z.object({ id: directusId }), {
      fields: "id", limit: "1", filter: filter({ fund_id: { _eq: count.fundId }, payout_state: { _eq: "AWAITING" } }),
    }, signal),
    readPettyCashRows("petty_cash_counts", z.object({ decision_snapshot: z.object({ deferredVariance: z.boolean().optional() }).nullable() }), {
      fields: "decision_snapshot", sort: "-decided_at,-id", limit: "1", filter: filter({ fund_id: { _eq: count.fundId }, state: { _eq: "APPROVED" } }),
    }, signal),
  ]);
  const mapped = role ? [...new Set(mappings.filter(item => item.role === role).map(item => item.coa_id))] : [];
  if (mapped.length === 1) {
    const [ledger] = await readPettyCashRows("chart_of_accounts", Account, { limit: "1",
      fields: "coa_id,gl_code,account_title,status,bsis_code.bsis_code,account_type.account_name", filter: filter({ coa_id: { _eq: mapped[0] } }),
    }, signal);
    if (ledger) review.account = accountChoice(ledger, role);
  }
  if (role && !review.account?.eligible) review.blockers.push(`Configure an eligible ${role.replaceAll("_", " ").toLowerCase()} account in Onboarding.`);
  if (!fund) review.blockers.push("The fund must be Active.");
  if (fund) {
    review.cashBefore = fund.expectedCash;
    if (deferVariance) review.cashAfter = fund.expectedCash;
    const recordedMovement = (count.snapshot as { clearanceMovementId?: number }).clearanceMovementId;
    if (recordedMovement === undefined ? ![false, true].some(wrapped => fields.source_digest === cashSourceDigest(fund, source.vouchers, source.movement, wrapped))
      : recordedMovement !== source.movement || count.snapshot.fund.version !== fund.version)
      review.blockers.push("The fund changed after this count. Reject it and record a fresh count.");
    if (fields.custodian_id !== fund.custodianId) review.blockers.push("The fund custodian changed. Record a fresh count.");
    const custody = await journalLines(fund.id, mappings.filter(item => custodyRoles.has(item.role)).map(item => item.coa_id), signal);
    const balance = custody.reduce((sum, line) => sum + countCents(line.debit) - countCents(line.credit), 0n);
    if (countCents(fund.expectedCash) + source.open + balance - unposted !== countCents(fund.imprest))
      review.blockers.push("Operational cash, vouchers and approved variances do not reconcile to imprest.");
  }
  if (outstandingPayouts.length) review.blockers.push("Confirm the previous replenishment payout before clearing a new count.");
  if (clearedCounts[0]?.decision_snapshot?.deferredVariance) review.blockers.push("This fund already has a cleared count awaiting replenishment.");
  const pendingVouchers = source.vouchers.filter(voucher => voucher.state === "FOR_APPROVAL" || voucher.pending_revision_id !== null);
  if (pendingVouchers.length) {
    const vouchers = await readAllPettyCashRows("petty_cash_vouchers", z.object({ doc_no: z.string() }), {
      fields: "doc_no", sort: "id", filter: filter({ fund_id: { _eq: count.fundId }, _or: [
        { state: { _eq: "FOR_APPROVAL" } }, { pending_revision_id: { _nnull: true } },
      ] }),
    }, signal);
    review.blockers.push(`Resolve pending disbursements before clearing this count. ${vouchers.map(voucher => voucher.doc_no).join(", ")}`.trim());
  }
  if (replenishments.some(item => item.snapshot_json?.reconciliation == null))
    review.blockers.push("Decide the existing legacy replenishment before approving a count.");
  if (review.account) {
    const account = review.account;
    if (account.id === count.snapshot.fund.account.id) review.blockers.push("The variance account must be different from the Petty Cash asset.");
    if (mappings.some(item => item.coa_id === account.id && ["INPUT_VAT", "EWT_PAYABLE", "FUNDING_CASH", "PETTY_CASH_FUND"].includes(item.role)))
      review.blockers.push("Custodian variance accounts must be separate from cash and tax accounts.");
    if ((await journalLines(count.fundId, [account.id], signal, true)).some(line => countCents(line.credit) > 0n))
      review.blockers.push("The variance account must be different from the original funding account.");
    if (delta < 0n && role === "CASH_OVER_SHORT" && account.classification === "IS / OTHER INCOME")
      review.blockers.push("A cash shortage cannot be charged to Other Income. Select Custodian receivable / payable, or map Cash Over/Short to an expense account.");
  }
  review.canApprove = review.blockers.length === 0;
  review.reviewToken = sha([count.id, count.review.version, fund?.version, fund && cashSourceDigest(fund, source.vouchers, source.movement),
    selected, role, review.account, review.blockers]);
  return { review, fundVersion: fund?.version ?? null };
}

export async function existingCountDecision(key: string, actor: number, signal: AbortSignal) {
  const [receipt] = await readPettyCashRows("petty_cash_count_decisions", Receipt, {
    fields: Object.keys(Receipt.shape).join(","), filter: filter({ request_key: { _eq: key }, actor_user_id: { _eq: actor } }), limit: "1",
  }, signal);
  return receipt ?? null;
}

export async function countDecisionResult(receipt: z.output<typeof Receipt>, signal: AbortSignal) {
  const { review } = await prepareCountDecision(receipt.result_json.countId, null, signal);
  if (!review.count.review || review.count.review.version < receipt.result_json.version)
    throw new Error("The recorded count version does not match the decision receipt.");
  if (review.count.review.version > receipt.result_json.version) return review;
  // A later replenishment may resolve this count. The decision receipt reflects the decision itself.
  review.count.resolution = "";
  review.count.review.postingStatus = receipt.operation === "COUNT_REJECTED" ? "NOT_POSTED"
    : countCents(review.count.snapshot.variance) === 0n ? "BALANCED" : "AWAITING_POSTING";
  return review;
}

export async function decideCashCount(id: number, action: "approve" | "reject", input: unknown, actor: number, signal: AbortSignal) {
  const parsed = Input.safeParse(input);
  if (!parsed.success || action === "reject" && !parsed.data.reason)
    throw new FundCommandError(400, "VALIDATION_FAILED", "Enter the required count decision details.");
  const data = parsed.data;
  const hash = sha([id, action, data]);
  const replay = async () => {
    const receipt = await existingCountDecision(data.requestId, actor, signal);
    if (receipt && receipt.input_hash !== hash) throw new FundCommandError(409, "CONFLICT", "This request key was already used for a different decision.");
    return receipt ? countDecisionResult(receipt, signal) : null;
  };
  const saved = await replay();
  if (saved) return saved;
  const { review, fundVersion } = await prepareCountDecision(id, data.classification ?? null, signal);
  if (!review.canReject || review.count.review?.version !== data.version
    || action === "approve" && (!review.canApprove || data.reviewToken !== review.reviewToken))
    throw new FundCommandError(409, "CONFLICT", review.blockers.join(" ") || "The count review changed. Reload before approval.");
  if (action === "approve" && review.classification === "CASH_OVER_SHORT" && !data.reason)
    throw new FundCommandError(400, "VALIDATION_FAILED", "Explain the Cash Over/Short classification.");
  try {
    const result = await submitPettyCashCommand("petty_cash_count_decisions", Receipt, {
      request_key: data.requestId, actor_user_id: actor, count_id: id, source_version: data.version,
      operation: action === "approve" ? "COUNT_APPROVED" : "COUNT_REJECTED", input_hash: hash, reason: data.reason,
      decision: { fundVersion, classification: review.classification, account: review.account },
    }, signal);
    return countDecisionResult(result, signal);
  } catch (failure) {
    const committed = await replay();
    if (committed) return committed;
    const current = (await prepareCountDecision(id, data.classification ?? null, signal)).review;
    if (!current.canReject || current.count.review?.version !== data.version
      || action === "approve" && current.reviewToken !== data.reviewToken)
      throw new FundCommandError(409, "CONFLICT", "The count review changed. Reload before deciding.");
    throw failure;
  }
}
