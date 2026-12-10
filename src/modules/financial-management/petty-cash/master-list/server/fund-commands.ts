import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { FundDetails } from "../fund-types";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { fundReview } from "./fund-approval-reads";
import { fundLedgerAccount, fundingAccountChoices } from "./funding-account-reads";

export const fundRequestKey = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i).transform(value => value.toLowerCase());
const Revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Approve = z.object({ requestId: fundRequestKey, version: Revision, previewDigest: z.string().length(64),
  fundingAccountId: directusId, cashConfirmed: z.literal(true), remarks: z.string().trim().max(1000).optional() });
const Reject = z.object({ requestId: fundRequestKey, version: Revision, reason: z.string().trim().min(1).max(1000) });
const Context = z.object({ postingDate: z.string(), cutoffVersion: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  fundingAccountId: directusId, fundCode: z.string(), fundTitle: z.string(), fundingCode: z.string(), fundingTitle: z.string() });
const Command = z.object({
  request_key: fundRequestKey, actor_user_id: directusId, fund_id: directusId, source_version: z.coerce.number().pipe(Revision),
  operation: z.enum(["FUND_APPROVED", "FUND_REJECTED"]), reason: z.string(),
  approval_context: z.object({ ...Context.shape, cashConfirmed: z.literal(true) }).nullable(),
  result_json: z.object({ fundId: z.string(), eventId: directusId, version: Revision,
    journalId: directusId.optional(), journalNumber: z.string().optional() }),
});
const commandFields = Object.keys(Command.shape).join(",");

export class FundCommandError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message); }
}

function reviewDigest(actor: number, fund: string, version: number, context: z.output<typeof Context>) {
  // Fixed field order also makes receipts readable across Directus JSON key ordering changes.
  return createHash("sha256").update(JSON.stringify([actor, fund, version, ...Object.values(Context.parse(context))])).digest("hex");
}

export async function fundingReview(id: string, fundingId: number, actor: number, canViewJournal: boolean, signal: AbortSignal) {
  const result = await fundReview(id, signal, canViewJournal);
  if (!result?.preview) return { result, context: null };
  const { preview, fund } = result;
  const [fundAccount, banks, [cutoff], [credit]] = await Promise.all([
    fund.fundAccount ? fundLedgerAccount(fund.fundAccount.id, signal) : null,
    fundingAccountChoices({ search: "", page: 1, pageSize: 1, id: fundingId }, signal),
    readPettyCashRows("adjusting_entry_settings", z.object({ version: z.coerce.number().int().nonnegative(), closed_through_date: z.string().nullable() }), {
      fields: "version,closed_through_date", filter: JSON.stringify({ id: { _eq: 1 } }), limit: "1",
    }, signal),
    readPettyCashRows("chart_of_accounts", z.object({ gl_code: z.string().nullable(), account_title: z.string().nullable() }), {
      fields: "gl_code,account_title", filter: JSON.stringify({ coa_id: { _eq: fundingId } }), limit: "1",
    }, signal),
  ]);
  preview.blockers = preview.blockers.filter(blocker => blocker.field !== "fundingAccountId");
  const bank = banks.items[0];
  if (!fundAccount) preview.blockers.push({ code: "ACCOUNT_UNSUITABLE", field: "fundAccount",
    message: "Select a valid Petty Cash, Cash on Hand, or Imprest account under Current Assets." });
  if (!bank?.eligible || !credit?.gl_code || !credit.account_title) preview.blockers.push({ code: "ACCOUNT_UNSUITABLE", field: "fundingAccountId",
    message: bank?.reason ?? "Select an active registered bank account linked to a valid Cash in Bank GL account." });
  if (fundAccount?.id === fundingId) preview.blockers.push({ code: "DUPLICATE_ACCOUNT", field: "fundingAccountId",
    message: "Funding cash/bank and the requested fund account must differ." });
  if (!cutoff || cutoff.closed_through_date && preview.accountingDate <= cutoff.closed_through_date.slice(0, 10)) {
    if (!preview.blockers.some(blocker => blocker.field === "accountingDate")) preview.blockers.push({
      code: "PERIOD_UNAVAILABLE", field: "accountingDate", message: "The accounting period changed. Reload the review.",
    });
  }
  if (!fundAccount || !credit?.gl_code || !credit.account_title || !cutoff) return { result, context: null };
  preview.lines = [
    { account: fundAccount, debit: fund.imprestAmount, credit: "0.00" },
    { account: { id: fundingId, code: credit.gl_code, name: credit.account_title }, debit: "0.00", credit: fund.imprestAmount },
  ];
  if (preview.blockers.length) return { result, context: null };
  const context = { postingDate: preview.accountingDate, cutoffVersion: cutoff.version, fundingAccountId: fundingId,
    fundCode: fundAccount.code, fundTitle: fundAccount.name, fundingCode: credit.gl_code, fundingTitle: credit.account_title };
  preview.digest = reviewDigest(actor, id, fund.version, context);
  preview.ready = true;
  return { result, context };
}

export async function existingFundCommand(key: string, actor: number, signal: AbortSignal) {
  const [receipt] = await readPettyCashRows("petty_cash_commands", Command, {
    fields: commandFields, filter: JSON.stringify({ request_key: { _eq: key }, actor_user_id: { _eq: actor } }), limit: "1",
  }, signal);
  return receipt ?? null;
}

export async function fundCommandResult(receipt: z.output<typeof Command>, canViewJournal: boolean, signal: AbortSignal): Promise<FundDetails> {
  const record = await fundReview(receipt.result_json.fundId, signal, canViewJournal);
  if (!record) throw new Error("The completed fund decision could not be loaded.");
  if (receipt.operation === "FUND_APPROVED") {
    if (!record.journal || record.journal.id !== receipt.result_json.journalId || record.journal.number !== receipt.result_json.journalNumber)
      throw new Error("The completed funding journal does not match its receipt.");
    record.fund.status = "ACTIVE";
    record.fund.expectedCash = record.journal.amount;
  } else {
    record.fund.status = "REJECTED";
    record.fund.expectedCash = "0.00";
    record.fund.approvedAmount = null;
    record.fund.approvedAt = null;
    record.fund.approvedBy = null;
    record.journal = null;
  }
  record.fund.version = receipt.result_json.version;
  record.canDecide = false;
  record.preview = null;
  return record;
}

export async function decideFund(
  id: string, action: "approve" | "reject", input: unknown, actor: number, canViewJournal: boolean, signal: AbortSignal,
) {
  const approve = action === "approve" ? Approve.safeParse(input).data : undefined;
  const reject = action === "reject" ? Reject.safeParse(input).data : undefined;
  const parsed = approve ?? reject;
  if (!parsed) throw new FundCommandError(400, "VALIDATION_FAILED", "Enter the required decision fields and review the current fund.");
  const operation = approve ? "FUND_APPROVED" : "FUND_REJECTED";
  const reason = approve?.remarks ?? reject?.reason ?? "";
  const saved = async () => {
    const receipt = await existingFundCommand(parsed.requestId, actor, signal);
    if (!receipt) return null;
    const matchesReview = !approve || receipt.approval_context && receipt.approval_context.fundingAccountId === approve.fundingAccountId
      && reviewDigest(actor, id, parsed.version, receipt.approval_context) === approve.previewDigest;
    if (String(receipt.fund_id) !== id || receipt.operation !== operation || receipt.source_version !== parsed.version
      || receipt.reason !== reason || !matchesReview) {
      throw new FundCommandError(409, "CONFLICT", "This request key was already used for a different fund decision.");
    }
    return fundCommandResult(receipt, canViewJournal, signal);
  };
  const existing = await saved();
  if (existing) return existing;
  const approveReview = approve ? await fundingReview(id, approve.fundingAccountId, actor, canViewJournal, signal) : null;
  const detail = approveReview ? approveReview.result : await fundReview(id, signal, canViewJournal);
  if (!detail) throw new FundCommandError(404, "NOT_FOUND", "Petty Cash fund not found.");
  if (!detail.canDecide || detail.fund.version !== parsed.version
    || approve && (!approveReview?.context || detail.preview?.digest !== approve.previewDigest)) {
    throw new FundCommandError(409, "CONFLICT", "The request or funding preview changed. Reload the review.");
  }
  try {
    const receipt = await submitPettyCashCommand("petty_cash_commands", Command, {
      request_key: parsed.requestId, actor_user_id: actor, fund_id: id, operation, source_version: parsed.version, reason,
      approval_context: approveReview?.context ? { ...approveReview.context, cashConfirmed: true } : null,
    }, signal);
    return fundCommandResult(receipt, canViewJournal, signal);
  } catch (failure) {
    // Directus may redact database errors or lose the response after commit.
    const replay = await saved();
    if (replay) return replay;
    const current = approve ? (await fundingReview(id, approve.fundingAccountId, actor, canViewJournal, signal)).result
      : await fundReview(id, signal, canViewJournal);
    if (!current?.canDecide || current.fund.version !== parsed.version || approve && current.preview?.digest !== approve.previewDigest)
      throw new FundCommandError(409, "CONFLICT", "The request or funding preview changed. Reload the review.");
    throw failure;
  }
}
