import "server-only";

import { z } from "zod";
import type { VoucherOperations } from "../voucher-types";
import { countCents } from "./cash-count-command";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { pettyCashCanonicalJson, replenishmentPreviewToken } from "./replenishment-preview";
import { evaluateVoucher } from "./voucher-preview";
import { voucherWorkflow, voucherWorkflowSnapshot } from "./voucher-reads";

const operations = { finalize: "VOUCHER_FINALIZED", approve: "VOUCHER_APPROVED", reject: "VOUCHER_REJECTED", void: "VOUCHER_VOIDED" } as const;
export type VoucherAction = keyof typeof operations;
const Input = z.object({ requestId: z.string().refine(key => fundRequestKey.safeParse(key).success),
  version: z.number().int().nonnegative(), previewToken: z.string().nullish().transform(token => token ?? null),
  reason: z.string().nullish().transform(reason => reason ?? null), cashConfirmed: z.boolean().nullish().transform(value => value ?? null),
});
const Receipt = z.object({ actor_user_id: directusId, workspace: z.string(), operation: z.string(), payload_hash: z.string(),
  state: z.string(), result_json: z.unknown(),
});
const Outcome = z.object({ record: z.looseObject({ voucher: z.looseObject({ id: directusId, version: z.number().int().positive() }),
  actions: z.record(z.string(), z.boolean()), effective: z.looseObject({ id: directusId }),
}) });
const invalid = (message: string) => new FundCommandError(400, "INVALID_REQUEST", message);
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);

async function commandSource(id: number, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_vouchers", z.object({
    version: z.coerce.number().int(), fund_id: z.object({ version: z.coerce.number().int(), approval_threshold: z.union([z.string(), z.number().transform(String)]) }),
  }), { fields: "version,fund_id.version,fund_id.approval_threshold", limit: "1", filter: JSON.stringify({ id: { _eq: id } }) }, signal);
  if (!row) throw new FundCommandError(404, "NOT_FOUND", "Voucher not found.");
  return row;
}

export async function decideVoucher(id: string, action: VoucherAction, data: unknown, actorId: number, signal: AbortSignal): Promise<VoucherOperations> {
  const owner = directusId.safeParse(id), input = Input.safeParse(data);
  if (!owner.success || !input.success) throw invalid("Send the current voucher version and a valid request UUID.");
  const command = input.data, requestKey = fundRequestKey.parse(command.requestId), operation = operations[action];
  const approval = action === "approve" || action === "reject", paying = action === "approve" || action === "finalize";
  const workspace = approval ? "disbursement-approval" : "disbursement";
  const hash = (current: string) => replenishmentPreviewToken({ actor: actorId, operation, workspace: current, payload: { id: owner.data, command } });
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), limit: "1", filter: JSON.stringify({ request_key: { _eq: requestKey } }),
    }, signal);
    if (!receipt) return null;
    const matches = receipt.workspace === workspace || approval && receipt.workspace === "disbursement";
    if (!matches || receipt.actor_user_id !== actorId || receipt.operation !== operation || receipt.payload_hash !== hash(receipt.workspace))
      throw conflict("This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
    return Outcome.parse(receipt.result_json).record as unknown as VoucherOperations;
  }
  const stored = await replay();
  if (stored) return stored;
  const source = await commandSource(owner.data, signal);
  if (source.version !== command.version) throw conflict("This voucher changed. Reload the review.");
  const reviewed = await voucherWorkflowSnapshot(id, approval, signal);
  if (!reviewed) throw new FundCommandError(404, "NOT_FOUND", "Voucher not found.");
  const before = reviewed.record;
  if (before.voucher.version !== command.version) throw conflict("This voucher changed. Reload the review.");
  if (!before.actions[action]) throw conflict("This action is unavailable. Check the voucher state, accrual locks and review blockers.");
  if (paying && command.previewToken !== before.reviewToken) throw conflict("The fund, voucher or calculation changed. Reload and review it.");
  const reason = action === "reject" || action === "void" ? (command.reason ?? "").trim() : "";
  if ((action === "reject" || action === "void") && (!reason || reason.length > 1000)) throw invalid("Select a reason, using at most 1000 characters.");
  if (action === "void" && countCents(before.paidNetCash) > 0n && !command.cashConfirmed)
    throw invalid("Confirm the paid cash was returned to the cash box before voiding.");
  const target = before.proposed ?? before.effective;
  const needsApproval = action === "finalize" && countCents(target.saved.totals.gross) > countCents(source.fund_id.approval_threshold);
  let sources: Record<string, unknown> = { fundVersion: source.fund_id.version };
  if (paying) {
    if (!Object.keys(before.company).length) throw conflict("Assign a company to this fund before issuing a new voucher.");
    const blockers = needsApproval ? before.blockers.filter(item => !item.startsWith("Not enough cash on hand")) : before.blockers;
    if (blockers.length) throw conflict(blockers.join(" "));
    const delta = countCents(before.cashDelta);
    if (!needsApproval && delta !== 0n && !command.cashConfirmed)
      throw invalid(delta > 0 ? "Confirm the cash payment." : "Confirm the cash difference was returned to the cash box.");
    const evaluated = await evaluateVoucher({ ...target.saved, voucherId: owner.data }, signal);
    if (evaluated.sources.fundVersion !== source.fund_id.version || evaluated.preview.token !== reviewed.evaluation)
      throw conflict("The fund, voucher or calculation changed. Reload and review it.");
    sources = evaluated.sources;
  }
  try {
    const saved = await submitPettyCashCommand("petty_cash_voucher_decisions", z.object({ result_json: Outcome }), {
      request_key: requestKey, actor_user_id: actorId, voucher_id: owner.data, source_version: command.version,
      operation, input_hash: hash(workspace), reason, cash_confirmed: command.cashConfirmed === true,
      review_text: pettyCashCanonicalJson(before), sources_json: sources,
    }, signal);
    return saved.result_json.record as unknown as VoucherOperations;
  } catch (failure) {
    const receipt = await replay();
    if (receipt) return receipt;
    const current = await commandSource(owner.data, signal);
    if (current.version !== source.version) throw conflict("This voucher changed. Reload the review.");
    const review = await voucherWorkflow(id, approval, signal);
    if (current.fund_id.version !== source.fund_id.version || review?.reviewToken !== before.reviewToken)
      throw conflict("The fund, voucher or calculation changed. Reload and review it.");
    throw failure;
  }
}
