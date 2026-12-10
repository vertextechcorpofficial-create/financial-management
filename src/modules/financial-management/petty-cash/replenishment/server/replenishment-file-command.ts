import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { VOUCHER_FILE_LIMIT } from "../utils/voucherFiles";
import { legacyDecimal } from "./cash-count-command";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { savedReplenishment } from "./replenishment-reads";

const base = z.object({ requestId: fundRequestKey, version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) });
const reserve = base.extend({ filename: z.string().min(1).max(255).refine(name => name.trim() && !/[\\/\u0000-\u001f\u007f]/.test(name)),
  mimeType: z.enum(["image/jpeg", "image/png", "application/pdf"]), fileSize: z.number().int().positive().max(VOUCHER_FILE_LIMIT),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const file = z.object({ id: directusId, fileId: z.uuid(), filename: z.string(), mimeType: z.string(), fileSize: z.number().int().positive(),
  sha256: z.string(), state: z.enum(["RESERVED", "READY", "REMOVED"]), voucherVersion: z.number().int().nonnegative(), stored: z.boolean(),
});
const outcome = z.object({ record: file });
const operations = { reserve: "REPLENISHMENT_FILE_RESERVED", complete: "REPLENISHMENT_FILE_COMPLETED", remove: "REPLENISHMENT_FILE_REMOVED" } as const;

function requestHash(actor: number, owner: number, attachment: number | null, operation: string, input: z.output<typeof base>, metadata: z.output<typeof reserve> | null) {
  const attrs = metadata ? '"fileSize":' + legacyDecimal(metadata.fileSize) + ',"filename":' + JSON.stringify(metadata.filename)
    + ',"mimeType":' + JSON.stringify(metadata.mimeType) + ',' : "";
  const fields = attrs + '"requestId":' + JSON.stringify(input.requestId) + (metadata ? ',"sha256":' + JSON.stringify(metadata.sha256) : "")
    + ',"version":' + legacyDecimal(input.version);
  const hashInput = '{"actor":' + legacyDecimal(actor) + ',"operation":' + JSON.stringify(operation) + ',"payload":{'
    + (attachment === null ? "" : '"file":' + legacyDecimal(attachment) + ',') + '"id":' + legacyDecimal(owner) + ',"input":{'
    + fields + '}},"workspace":"replenishment"}';
  return createHash("sha256").update(hashInput).digest("hex");
}

export async function runReplenishmentFileCommand(request: string, attachment: string | null, action: keyof typeof operations, data: unknown, actor: number, signal: AbortSignal) {
  const owner = directusId.safeParse(request), target = directusId.nullable().safeParse(attachment);
  const input = base.safeParse(data), details = action === "reserve" ? reserve.safeParse(data) : null;
  if (!owner.success || !target.success || !input.success || details?.success === false || (action === "reserve") !== (target.data === null))
    throw new FundCommandError(400, "INVALID_REQUEST", "Send valid evidence details, the draft version, and a stable request UUID.");
  const metadata = details?.data ?? null, operation = operations[action];
  const hash = requestHash(actor, owner.data, target.data, operation, input.data, metadata);
  const key = input.data.requestId;
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", z.object({ actor_user_id: directusId, operation: z.string(),
      workspace: z.string(), state: z.string(), payload_hash: z.string(), result_json: z.unknown(),
    }), { fields: "actor_user_id,operation,workspace,state,payload_hash,result_json", filter: JSON.stringify({ request_key: { _eq: key } }), limit: "1" }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.operation !== operation || receipt.workspace !== "replenishment" || receipt.payload_hash !== hash)
      throw new FundCommandError(409, "CONFLICT", "This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw new FundCommandError(409, "CONFLICT", "This request is still in progress. Check its status before retrying.");
    return outcome.parse(receipt.result_json).record;
  }
  const saved = await replay();
  if (saved) return saved;
  try {
    const result = await submitPettyCashCommand("petty_cash_replenishment_file_commands", z.object({ result_json: outcome }), {
      request_key: key, actor_user_id: actor, replenishment_id: owner.data, source_version: input.data.version,
      operation, attachment_id: target.data, metadata_json: metadata, input_hash: hash,
    }, signal);
    return result.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    const draft = await savedReplenishment(request, signal);
    if (!draft) throw new FundCommandError(404, "NOT_FOUND", "Replenishment not found.");
    if (draft.state !== "DRAFT" || draft.version !== input.data.version)
      throw new FundCommandError(409, "CONFLICT", "The draft changed or its supporting documents are locked. Reload it.");
    const item = draft.attachments.find(row => row.id === target.data);
    if (action !== "reserve" && !item) throw new FundCommandError(404, "NOT_FOUND", "Supporting file not found.");
    if (action === "complete" && (!item?.stored || item.state !== "RESERVED"))
      throw new FundCommandError(409, "CONFLICT", "The supporting file is not awaiting completion or has not finished uploading.");
    throw failure;
  }
}
