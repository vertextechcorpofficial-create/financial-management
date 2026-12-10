import "server-only";

import { z } from "zod";
import type { ChangePreview } from "../master-types";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { countCents, countMoney } from "./cash-count-command";
import { preparePettyCashFundChange } from "./fund-change-review";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { pettyCashCanonicalJson, replenishmentPreviewToken } from "./replenishment-preview";

const Input = z.object({ requestId: fundRequestKey, version: z.number().int().nonnegative(),
  fundingAccountId: z.number().int().min(-2147483648).max(2147483647).nullish(), previewToken: z.string().nullish(),
  cashConfirmed: z.boolean().nullish(), remarks: z.string().nullish(),
});
const Receipt = z.object({
  actor_user_id: directusId, operation: z.string(), workspace: z.string(), payload_hash: z.string(),
  state: z.string(), result_json: z.unknown(),
});
const Result = z.object({ record: z.custom<ChangePreview>(value => value !== null && typeof value === "object"
  && "change" in value && "fund" in value && "canReject" in value) });
const workspace = "onboarding-approval";
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);
const changed = () => conflict("The fund change changed. Reload the review.");

export class FundChangeDecisionValidation extends FundCommandError {
  constructor(public readonly fieldErrors: Record<string, string>) { super(400, "VALIDATION_FAILED", "Check the highlighted fields."); }
}

export async function decidePettyCashFundChange(id: number, action: "approve" | "reject", body: unknown, actor: number, signal: AbortSignal): Promise<ChangePreview> {
  const approve = action === "approve";
  const operation = approve ? "FUND_CHANGE_APPROVED" : "FUND_CHANGE_REJECTED";
  const input = Input.safeParse(body);
  if (!input.success) throw new FundCommandError(400, "INVALID_REQUEST", "Send a valid request UUID and change version.");
  const { requestId, version } = input.data, remarks = (input.data.remarks ?? "").trim();
  if (remarks.length > 1000 || !approve && !remarks)
    throw new FundChangeDecisionValidation({ remarks: "Enter rejection remarks of up to 1,000 characters." });
  const funding = input.data.fundingAccountId ?? null;
  const hash = replenishmentPreviewToken({ actor, workspace, operation, payload: { id, input: {
    requestId: (body as { requestId: string }).requestId, version, remarks, fundingAccountId: funding,
    previewToken: input.data.previewToken ?? null, cashConfirmed: input.data.cashConfirmed ?? null,
  } } });
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), limit: "1", filter: JSON.stringify({ request_key: { _eq: requestId } }),
    }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.operation !== operation || receipt.workspace !== workspace || receipt.payload_hash !== hash)
      throw conflict("This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
    return Result.parse(receipt.result_json).record;
  }
  const prior = await replay();
  if (prior) return prior;
  const prepared = await preparePettyCashFundChange(id, funding !== null && funding > 0 ? funding : null, signal);
  if (!prepared) throw new FundCommandError(404, "NOT_FOUND", "Fund change not found.");
  const { review, source, cutoffVersion, closingAdjustments } = prepared;
  if (review.change.state !== "PENDING" || review.change.version !== version) {
    const completed = await replay();
    if (completed) return completed;
    throw changed();
  }
  const after = { ...review.fund };
  if (approve) {
    if (!review.canApprove) throw conflict(review.blockers.join(" "));
    if (input.data.previewToken !== review.token) throw conflict("The fund, count or posting preview changed. Reload and review it.");
    if (review.cashRequired && input.data.cashConfirmed !== true)
      throw new FundChangeDecisionValidation({ cashConfirmed: "Confirm the required funding or returned cash." });
    after.version++;
    const change = review.change;
    if (change.type === "CUSTODIAN") {
      after.custodianId = change.newCustodianId ?? 0;
      after.custodian = change.newCustodian;
    } else if (change.type === "CLOSE") {
      after.status = "CLOSED";
      after.expectedCash = "0.00";
    } else if (change.newImprest !== null) {
      after.expectedCash = countMoney(countCents(after.expectedCash) + countCents(change.newImprest) - countCents(after.imprest));
      after.imprest = change.newImprest;
    }
  }
  const details = { before: review.fund, after, count: review.count, lines: review.lines,
    cashConfirmed: input.data.cashConfirmed === true,
    ...(approve && closingAdjustments.length ? { countAdjustments: closingAdjustments } : {}) };
  try {
    const common = { request_key: requestId, actor_user_id: actor, change_id: id, source_version: version,
      input_hash: hash, remarks, review_snapshot: review };
    const row = await submitPettyCashCommand(approve ? "petty_cash_fund_change_approvals" : "petty_cash_fund_change_rejections",
      z.object({ result_json: Result }), approve ? {
        ...common, financial_digest: source, cutoff_version: cutoffVersion, funding_coa_id: funding,
        cash_confirmed: input.data.cashConfirmed === true, audit_details: pettyCashCanonicalJson(details),
      } : { ...common, fund_version: review.fund.version, decision_details: pettyCashCanonicalJson(details) }, signal);
    return row.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    const [current] = await readPettyCashRows("petty_cash_fund_changes", z.object({
      state: z.string(), version: z.coerce.number().int(), fund_id: z.object({ version: z.coerce.number().int() }),
    }), { fields: "state,version,fund_id.version", filter: JSON.stringify({ id: { _eq: id } }), limit: "1" }, signal);
    if (!current || current.state !== "PENDING" || current.version !== version || current.fund_id.version !== review.fund.version)
      throw changed();
    if (approve) {
      const latest = await preparePettyCashFundChange(id, funding !== null && funding > 0 ? funding : null, signal);
      if (latest?.review.token !== review.token || latest.cutoffVersion !== cutoffVersion) throw changed();
    }
    throw failure;
  }
}
