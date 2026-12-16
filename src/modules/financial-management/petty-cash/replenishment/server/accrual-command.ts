import "server-only";

import { z } from "zod";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { replenishmentPreviewToken, reviewPettyCashAccrual } from "./replenishment-preview";

const Input = z.object({ requestId: fundRequestKey, periodEnd: z.string(), previewToken: z.string().regex(/^[a-f0-9]{64}$/) });
const Receipt = z.object({ record: z.object({ id: directusId, periodEnd: z.string(), reversalDate: z.string(), amount: z.string(),
  journal: z.string(), reversal: z.string(), vouchers: z.array(z.string()), preparedBy: z.string(),
}) });
const Stored = z.object({ actor_user_id: directusId, workspace: z.string(), operation: z.string(), payload_hash: z.string(),
  state: z.string(), result_json: z.unknown(),
});

export async function postPettyCashAccrual(id: string, body: unknown, actor: number, signal: AbortSignal) {
  const fund = directusId.safeParse(id), parsed = Input.safeParse(body);
  if (!fund.success || !parsed.success) throw new FundCommandError(400, "INVALID_REQUEST", "Review the accrual before posting.");
  const input = parsed.data, operation = "ACCRUAL_POSTED", workspace = "replenishment";
  const hash = replenishmentPreviewToken({ actor, operation, workspace, payload: { fundId: fund.data, input } });
  async function replay() {
    const [saved] = await readPettyCashRows("petty_cash_requests", Stored, {
      fields: "actor_user_id,workspace,operation,payload_hash,state,result_json", limit: "1",
      filter: JSON.stringify({ request_key: { _eq: input.requestId } }),
    }, signal);
    if (!saved) return null;
    if (saved.actor_user_id !== actor || saved.workspace !== workspace || saved.operation !== operation || saved.payload_hash !== hash)
      throw new FundCommandError(409, "CONFLICT", "This request key was already used for different content or another actor.");
    if (saved.state !== "COMPLETED") throw new FundCommandError(409, "CONFLICT", "This request is still in progress. Check its status before retrying.");
    return Receipt.parse(saved.result_json).record;
  }
  const existing = await replay();
  if (existing) return existing;
  const { preview, cutoffVersion, today } = await reviewPettyCashAccrual(id, input.periodEnd, signal);
  if (!preview.ready || cutoffVersion === null) throw new FundCommandError(409, "CONFLICT", preview.blockers.join(" "));
  const changed = () => new FundCommandError(409, "CONFLICT", "The vouchers, mappings or cutoff changed. Refresh the accrual preview.");
  if (preview.token !== input.previewToken) throw changed();
  try {
    const posted = await submitPettyCashCommand("petty_cash_accrual_commands", z.object({ result_json: Receipt }), {
      request_key: input.requestId, actor_user_id: actor, fund_id: fund.data, cutoff_version: cutoffVersion, reviewed_on: today,
      input_hash: hash, preview_json: preview,
    }, signal);
    return posted.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    if ((await reviewPettyCashAccrual(id, input.periodEnd, signal)).preview.token !== preview.token) throw changed();
    throw failure;
  }
}
