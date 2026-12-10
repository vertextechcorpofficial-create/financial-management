import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { Voucher } from "../voucher-types";
import { legacyDecimal } from "./cash-count-command";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";

const Input = z.object({ requestId: fundRequestKey, version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) });
const Receipt = z.object({
  actor_user_id: directusId, operation: z.string(), workspace: z.string(), payload_hash: z.string(),
  state: z.string(), result_json: z.unknown(),
});
export const VoucherCommandOutcome = z.object({
  record: z.looseObject({ id: directusId, version: z.number().int().positive(), state: z.enum(["DISCARDED", "FOR_APPROVAL", "UNREPLENISHED", "DRAFT"]),
    docNo: z.string(), fundId: directusId, createdAt: z.string(), updatedAt: z.string(), saved: z.object({}).passthrough(), attachments: z.array(z.unknown()),
  }),
});
const Header = z.object({
  version: z.coerce.number().int(), state: z.string(), accrued: z.union([z.boolean(), z.literal(0), z.literal(1)]),
  fund_id: z.object({ status: z.string() }), pending_revision_id: z.object({ revision_state: z.string() }).nullable(),
});
const operation = "VOUCHER_DRAFT_DISCARDED";
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);

export async function voucherCommandReceipt(requestId: string, actor: number, wanted: string, hash: string, signal: AbortSignal) {
  const [receipt] = await readPettyCashRows("petty_cash_requests", Receipt, {
    fields: Object.keys(Receipt.shape).join(","), filter: JSON.stringify({ request_key: { _eq: requestId } }), limit: "1",
  }, signal);
  if (!receipt) return null;
  if (receipt.actor_user_id !== actor || receipt.operation !== wanted || receipt.workspace !== "disbursement" || receipt.payload_hash !== hash)
    throw conflict("This request key was already used for different content or another actor.");
  if (receipt.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
  return VoucherCommandOutcome.parse(receipt.result_json).record as Voucher;
}

export async function discardVoucher(owner: string, data: unknown, actor: number, signal: AbortSignal): Promise<Voucher> {
  const id = directusId.safeParse(owner), input = Input.safeParse(data);
  if (!id.success || !input.success)
    throw new FundCommandError(400, "INVALID_REQUEST", "Send the voucher version and a stable request UUID.");
  const { requestId, version } = input.data;
  const payload = '{"actor":' + legacyDecimal(actor) + ',"operation":"' + operation
    + '","payload":{"command":{"requestId":' + JSON.stringify(requestId) + ',"version":' + legacyDecimal(version)
    + '},"id":' + legacyDecimal(id.data) + '},"workspace":"disbursement"}';
  const hash = createHash("sha256").update(payload).digest("hex");
  const replay = () => voucherCommandReceipt(requestId, actor, operation, hash, signal);

  const prior = await replay();
  if (prior) return prior;
  try {
    const saved = await submitPettyCashCommand("petty_cash_voucher_discards", z.object({ result_json: VoucherCommandOutcome }), {
      request_key: requestId, actor_user_id: actor, voucher_id: id.data, source_version: version, input_hash: hash,
    }, signal);
    return saved.result_json.record as Voucher;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    const [voucher] = await readPettyCashRows("petty_cash_vouchers", Header, {
      fields: "version,state,accrued,fund_id.status,pending_revision_id.revision_state",
      filter: JSON.stringify({ id: { _eq: id.data } }), limit: "1",
    }, signal);
    if (!voucher) throw new FundCommandError(404, "NOT_FOUND", "Voucher draft not found.");
    if (voucher.fund_id.status !== "ACTIVE") throw conflict("An Active fund is required to prepare a voucher.");
    if (voucher.version !== version) throw conflict("This record changed. Reload it before trying again.");
    if (voucher.state !== "DRAFT" && (!["FOR_APPROVAL", "UNREPLENISHED"].includes(voucher.state) || voucher.accrued))
      throw conflict("Only an unpaid draft can be changed.");
    if (voucher.pending_revision_id && voucher.pending_revision_id.revision_state !== "DRAFT")
      throw conflict("Only an unsubmitted correction draft can be discarded.");
    if (voucher.state !== "DRAFT" && !voucher.pending_revision_id) throw conflict("Only an unpaid draft can be discarded.");
    throw failure;
  }
}
