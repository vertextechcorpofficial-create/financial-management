import "server-only";

import { z } from "zod";
import type { Voucher } from "../voucher-types";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { replenishmentPreviewToken } from "./replenishment-preview";
import { voucherCommandReceipt, VoucherCommandOutcome } from "./voucher-discard";
import { evaluateVoucher } from "./voucher-preview";

const operation = "VOUCHER_DRAFT_SAVED";
const optionalId = directusId.nullish().transform(value => value ?? null);
const optionalText = z.string().nullish().transform(value => value ?? null);
const Line = z.object({
  key: optionalText, documentType: optionalText, receiptNo: optionalText, expenseCoaId: optionalId,
  gross: z.union([z.string(), z.number()]).nullish().transform(value => value == null ? null : String(value)),
  vatIncluded: z.boolean().nullish().transform(value => value ?? null), vatRuleId: optionalId, ewtRuleId: optionalId,
});
const Draft = z.object({
  requestId: z.string().refine(value => fundRequestKey.safeParse(value).success),
  version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  voucherId: optionalId, fundId: optionalId, payeeProfileId: optionalId, date: optionalText, particulars: optionalText,
  lines: z.array(Line.nullable()).nullish().transform(value => value ?? null), previewToken: optionalText,
});
const stale = () => new FundCommandError(409, "CONFLICT", "Voucher inputs or configuration changed. Refresh the calculation preview and review it before saving.");

export async function saveVoucherDraft(owner: string | null, data: unknown, actor: number, signal: AbortSignal): Promise<Voucher> {
  const id = directusId.nullable().safeParse(owner), input = Draft.safeParse(data);
  if (!id.success || !input.success || id.data !== input.data.voucherId || id.data === null && input.data.version !== 0)
    throw new FundCommandError(400, "INVALID_REQUEST", "Send the draft identity and current version; new drafts start at zero.");
  const draft = input.data, requestKey = fundRequestKey.parse(draft.requestId);
  const hash = replenishmentPreviewToken({ actor, operation, payload: { id: id.data, draft }, workspace: "disbursement" });
  const replay = () => voucherCommandReceipt(requestKey, actor, operation, hash, signal);
  const prior = await replay();
  if (prior) return prior;
  const { preview, sources } = await evaluateVoucher(draft, signal);
  if (preview.token !== draft.previewToken) throw stale();
  try {
    const saved = await submitPettyCashCommand("petty_cash_voucher_drafts", z.object({ result_json: VoucherCommandOutcome }), {
      request_key: requestKey, actor_user_id: actor, voucher_id: id.data, fund_id: preview.fundId, source_version: draft.version,
      input_hash: hash, review_json: preview, sources_json: sources,
    }, signal);
    return saved.result_json.record as Voucher;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    if (id.data !== null) {
      const [current] = await readPettyCashRows("petty_cash_vouchers", z.object({ version: z.coerce.number().int() }), {
        fields: "version", limit: "1", filter: JSON.stringify({ id: { _eq: id.data } }),
      }, signal);
      if (current && current.version !== draft.version)
        throw new FundCommandError(409, "CONFLICT", "This record changed. Reload it before trying again.");
    }
    const recalculated = await evaluateVoucher(draft, signal);
    if (recalculated.preview.token !== preview.token) throw stale();
    throw failure;
  }
}
