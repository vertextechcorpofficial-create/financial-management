import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { VOUCHER_FILE_LIMIT } from "../utils/voucherFiles";
import { legacyDecimal } from "./cash-count-command";
import { directusId, readPettyCashFileIds, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";

const Version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Command = z.object({ requestId: fundRequestKey, version: Version });
const Reserve = Command.extend({
  lineId: directusId,
  filename: z.string().min(1).max(255).refine(name => name.trim() && !/[\\/\u0000-\u001f\u007f]/.test(name)),
  mimeType: z.enum(["image/jpeg", "image/png", "application/pdf"]),
  fileSize: z.number().int().positive().max(VOUCHER_FILE_LIMIT),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const File = z.object({ id: directusId, lineId: directusId, fileId: z.uuid(), filename: z.string(), mimeType: z.string(),
  fileSize: z.coerce.number().int().positive(), sha256: z.string(), state: z.enum(["RESERVED", "READY", "REMOVED"]),
  voucherVersion: Version, stored: z.boolean(),
});
const Outcome = z.object({ record: File });
const operations = { reserve: "VOUCHER_FILE_RESERVED", complete: "VOUCHER_FILE_COMPLETED", remove: "VOUCHER_FILE_REMOVED" } as const;
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);
const missing = (message: string) => new FundCommandError(404, "NOT_FOUND", message);
const eq = (value: string | number) => ({ _eq: value });

function requestHash(actor: number, owner: number, attachment: number | null, operation: string, input: z.output<typeof Command>, file: z.output<typeof Reserve> | null) {
  const command = '"requestId":' + JSON.stringify(input.requestId) + ',"version":' + legacyDecimal(input.version);
  // Match the original Spring receipt payload so an interrupted upload can resume after cutover.
  const payload = file ? '{"file":{"fileSize":' + legacyDecimal(file.fileSize) + ',"filename":' + JSON.stringify(file.filename)
    + ',"lineId":' + legacyDecimal(file.lineId) + ',"mimeType":' + JSON.stringify(file.mimeType)
    + ',"requestId":' + JSON.stringify(file.requestId) + ',"sha256":' + JSON.stringify(file.sha256)
    + ',"version":' + legacyDecimal(file.version) + '},"id":' + legacyDecimal(owner) + '}'
    : '{"command":{' + command + '},"id":' + legacyDecimal(attachment) + ',"voucher":' + legacyDecimal(owner) + '}';
  return createHash("sha256").update('{"actor":' + legacyDecimal(actor) + ',"operation":' + JSON.stringify(operation)
    + ',"payload":' + payload + ',"workspace":"disbursement"}').digest("hex");
}

const Revision = z.object({ id: directusId, revision_state: z.string(), attachment_ids: z.array(directusId) });
const Voucher = z.object({ version: z.coerce.number().pipe(Version), state: z.string(),
  fund_id: z.object({ status: z.string() }), accrued: z.union([z.boolean(), z.literal(0), z.literal(1)]),
  current_revision_id: Revision.nullable(), pending_revision_id: Revision.nullable(),
});
async function readVoucher(owner: number | string, signal: AbortSignal) {
  const [row] = await readPettyCashRows("petty_cash_vouchers", Voucher, { limit: "1", filter: JSON.stringify({ id: eq(owner) }),
    fields: "version,state,fund_id.status,accrued,current_revision_id.id,current_revision_id.revision_state,current_revision_id.attachment_ids,pending_revision_id.id,pending_revision_id.revision_state,pending_revision_id.attachment_ids",
  }, signal);
  return row;
}

export async function voucherFileMetadata(owner: number | string, id: number | string, signal: AbortSignal) {
  const Metadata = z.object({ id: directusId, revision_id: directusId, line_id: directusId, file_id: z.uuid(), filename: z.string(),
    mime_type: z.string(), file_size: z.coerce.number().int().positive(), sha256: z.string(), state: z.enum(["RESERVED", "READY"]),
  });
  const [[file], voucher] = await Promise.all([
    readPettyCashRows("petty_cash_attachments", Metadata, {
      fields: Object.keys(Metadata.shape).join(","), limit: "1",
      filter: JSON.stringify({ id: eq(id), voucher_id: eq(owner), state: { _neq: "REMOVED" } }),
    }, signal),
    readVoucher(owner, signal),
  ]);
  if (!file || !voucher) return null;
  const stored = await readPettyCashFileIds([file.file_id], signal);
  return { id: file.id, revisionId: file.revision_id, lineId: file.line_id, filename: file.filename, fileId: file.file_id, mimeType: file.mime_type,
    fileSize: file.file_size, sha256: file.sha256, state: file.state, voucherVersion: voucher.version, stored: stored.has(file.file_id) };
}

export async function runVoucherFileCommand(owner: string, attachment: string | null, action: keyof typeof operations, data: unknown, actor: number, signal: AbortSignal) {
  const voucher = directusId.safeParse(owner), target = directusId.nullable().safeParse(attachment);
  const command = Command.safeParse(data), reserve = action === "reserve" ? Reserve.safeParse(data) : null;
  if (!voucher.success || !target.success || !command.success || reserve?.success === false || (action === "reserve") !== (target.data === null))
    throw new FundCommandError(400, "INVALID_REQUEST", "Send valid evidence details, the draft version, and a stable request UUID.");
  const key = command.data.requestId, metadata = reserve?.data ?? null, operation = operations[action];
  const hash = requestHash(actor, voucher.data, target.data, operation, command.data, metadata);
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", z.object({ actor_user_id: directusId, operation: z.string(),
      workspace: z.string(), state: z.string(), payload_hash: z.string(), result_json: z.unknown(),
    }), { fields: "actor_user_id,operation,workspace,state,payload_hash,result_json", filter: JSON.stringify({ request_key: eq(key) }), limit: "1" }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.operation !== operation || receipt.workspace !== "disbursement" || receipt.payload_hash !== hash)
      throw conflict("This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
    return Outcome.parse(receipt.result_json).record;
  }

  const saved = await replay();
  if (saved) return saved;
  try {
    const result = await submitPettyCashCommand("petty_cash_voucher_file_commands", z.object({ result_json: Outcome }), {
      request_key: key, actor_user_id: actor, voucher_id: voucher.data, source_version: command.data.version,
      operation, attachment_id: target.data, metadata_json: metadata, input_hash: hash,
    }, signal);
    return result.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    const header = await readVoucher(owner, signal);
    if (!header) throw missing("Voucher draft not found.");
    if (header.fund_id.status !== "ACTIVE" || header.version !== command.data.version ||
      !(header.state === "DRAFT" || ["FOR_APPROVAL", "UNREPLENISHED"].includes(header.state) && !header.accrued))
      throw conflict("The draft changed or its supporting documents are locked. Reload it.");
    const revision = header.pending_revision_id ?? header.current_revision_id;
    if (revision?.revision_state !== "DRAFT") throw conflict("Save a correction draft before changing its files.");
    if (metadata) {
      const [line] = await readPettyCashRows("petty_cash_voucher_lines", z.object({ id: directusId }), { fields: "id", limit: "1",
        filter: JSON.stringify({ id: eq(metadata.lineId), revision_id: eq(revision.id), active: eq(1) }),
      }, signal);
      if (!line) throw missing("The receipt line is no longer part of this draft.");
    }
    if (target.data !== null) {
      if (!revision.attachment_ids.includes(target.data)) throw missing("This attachment is not on the current draft.");
      const item = await voucherFileMetadata(owner, target.data, signal);
      if (!item) throw missing("Supporting file not found.");
      if (action === "complete" && (!item.stored || item.state !== "RESERVED" || item.revisionId !== revision.id))
        throw conflict("This file is not awaiting upload on the current draft.");
    }
    throw failure;
  }
}
