import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { COUNT_TYPES, type CashCount, type CountPreview } from "../master-types";
import { cashCountDetail } from "./cash-count-history";
import { pettyCashCompany } from "../../server/company-identity";
import { cashCountDenominations, cashCountFunds, pendingCashCount } from "./cash-count-reads";
import { directusId, readAllPettyCashRows, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { fundRequestKey, FundCommandError } from "./fund-commands";

const Version = z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Money = z.union([z.number().transform(String), z.string()]).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/));
const Quantity = z.object({ denominationId: directusId, quantity: z.number().int().min(0).max(2147483647) });
const Input = z.object({
  version: Version, fundId: directusId, type: z.enum(["SURPRISE", "SCHEDULED", "REPLENISHMENT", "TURNOVER", "CLOSURE"]),
  witnessId: directusId.nullish(), custodianPresent: z.boolean().optional(), zeroConfirmed: z.boolean().optional(),
  remarks: z.string().trim().max(1000).default(""), quantities: z.array(Quantity).max(200).default([]),
  requestId: fundRequestKey.optional(), previewToken: z.string().length(64).optional(),
}).transform(input => ({ ...input, quantities: [...input.quantities].sort((a, b) => a.denominationId - b.denominationId) }));
const Voucher = z.object({
  id: directusId, state: z.string(), version: Version, current_revision_id: directusId.nullable(),
  pending_revision_id: directusId.nullable(), paid_net_cash: Money.nullable(),
});
const Personnel = z.object({ user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const Receipt = z.object({
  request_key: fundRequestKey, actor_user_id: directusId,
  input_hash: z.string(), result_json: z.object({ countId: directusId, eventId: directusId, recordedAt: z.string() }),
});
const receiptFields = "request_key,actor_user_id,input_hash,result_json";
const dateInManila = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });
const sha = (data: string) => createHash("sha256").update(data).digest("hex");
export function countCents(value: string) {
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  return (value.startsWith("-") ? -1n : 1n) * BigInt(whole + fraction.padEnd(2, "0"));
}
export function countMoney(value: bigint) {
  const digits = (value < 0n ? -value : value).toString().padStart(3, "0");
  return (value < 0n ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
}

// Match the Java audit digest while the existing count-approval and fund-change handlers are still deployed.
export function legacyDecimal(value: string | number | null) {
  if (value === null) return "null";
  value = String(value);
  const decimal = value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
  if (decimal.includes(".") || decimal === "0" || decimal === "-0") return decimal === "-0" ? "0" : decimal;
  const sign = decimal.startsWith("-") ? "-" : "";
  const digits = decimal.replace(/^-/, "");
  const significant = digits.replace(/0+$/, "");
  if (significant === digits) return decimal;
  return sign + significant[0] + (significant.length > 1 ? "." + significant.slice(1) : "") + "E+" + (digits.length - 1);
}

export function cashSourceDigest(fund: Pick<CountPreview["fund"], "id" | "status" | "version" | "imprest" | "expectedCash" | "custodianId">,
  vouchers: z.output<typeof Voucher>[], lastMovement: number, wrappedMovement = false) {
  const terms = vouchers.map(row => '{"current_revision_id":' + legacyDecimal(row.current_revision_id)
    + ',"id":' + legacyDecimal(row.id) + ',"paid_net_cash":' + legacyDecimal(row.paid_net_cash)
    + ',"pending_revision_id":' + legacyDecimal(row.pending_revision_id)
    + ',"state":' + JSON.stringify(row.state) + ',"version":' + legacyDecimal(row.version) + "}");
  return sha('{"custodian_id":' + legacyDecimal(fund.custodianId || null) + ',"expected_cash":' + legacyDecimal(fund.expectedCash)
    + ',"id":' + legacyDecimal(fund.id) + ',"imprest_amount":' + legacyDecimal(fund.imprest) + ',"movement":'
    + (lastMovement && wrappedMovement ? '{"id":' + legacyDecimal(lastMovement) + "}" : legacyDecimal(lastMovement)) + ',"status":' + JSON.stringify(fund.status)
    + ',"version":' + legacyDecimal(fund.version) + ',"vouchers":[' + terms.join(",") + "]}");
}

export async function cashCountFinancialSource(fundId: number, signal: AbortSignal) {
  const [vouchers, [movement]] = await Promise.all([
    readAllPettyCashRows("petty_cash_vouchers", Voucher, {
      fields: Object.keys(Voucher.shape).join(","), sort: "id",
      filter: JSON.stringify({ fund_id: { _eq: fundId }, _or: [
        { state: { _in: ["UNREPLENISHED", "SUBMITTED", "FOR_APPROVAL"] } }, { pending_revision_id: { _nnull: true } },
      ] }),
    }, signal),
    readPettyCashRows("petty_cash_cash_movements", z.object({ id: directusId }), {
      fields: "id", sort: "-id", limit: "1", filter: JSON.stringify({ fund_id: { _eq: fundId } }),
    }, signal),
  ]);
  const open = vouchers.filter(row => row.state === "UNREPLENISHED" || row.state === "SUBMITTED")
    .reduce((sum, row) => sum + countCents(row.paid_net_cash ?? "0"), 0n);
  return { vouchers, open, movement: movement?.id ?? 0 };
}

function parse(input: unknown) {
  const parsed = Input.safeParse(input);
  if (!parsed.success || new Set(parsed.data.quantities.map(row => row.denominationId)).size !== parsed.data.quantities.length) {
    throw new FundCommandError(400, "VALIDATION_FAILED", "Select a valid fund, count type, witness, and distinct whole-number quantities.");
  }
  return parsed.data;
}

async function previewCount(input: z.output<typeof Input>, actor: number, actorName: string, signal: AbortSignal) {
  const [funds, denominations, pending, { vouchers, movement, open }, company] = await Promise.all([
    cashCountFunds(signal, input.fundId), cashCountDenominations(signal), pendingCashCount(input.fundId, signal),
    cashCountFinancialSource(input.fundId, signal),
    pettyCashCompany({ fundId: input.fundId }, signal),
  ]);
  const fund = funds[0];
  if (!fund) throw new FundCommandError(pending ? 409 : 404, pending ? "CONFLICT" : "NOT_FOUND", pending ? "An Active fund is required." : "Petty Cash fund not found.");
  const people = await readPettyCashRows("user", Personnel, {
    fields: Object.keys(Personnel.shape).join(","), limit: "2",
    filter: JSON.stringify({ user_id: { _in: [fund.custodianId, ...(input.witnessId == null ? [] : [input.witnessId])] },
      _and: [
        { _or: [{ is_deleted: { _eq: 0 } }, { is_deleted: { _null: true } }] },
        { _or: [{ is_blocked: { _eq: 0 } }, { is_blocked: { _null: true } }] },
        { _or: [{ separation_date: { _null: true } }, { separation_date: { _gt: dateInManila.format(new Date()) } }] },
      ] }),
  }, signal);
  const witness = people.find(person => person.user_id === input.witnessId);
  const custodian = people.find(person => person.user_id === fund.custodianId);
  const quantities = new Map(input.quantities.map(row => [row.denominationId, row.quantity]));
  const denominationIds = new Set(denominations.map(row => row.id));
  if (input.quantities.some(row => !denominationIds.has(row.denominationId))) {
    throw new FundCommandError(400, "VALIDATION_FAILED", "Use known denomination quantities.");
  }
  const lines = denominations.map(row => {
    const quantity = quantities.get(row.id) ?? 0;
    return { denominationId: row.id, kind: row.kind, amount: row.amount, quantity, total: countMoney(countCents(row.amount) * BigInt(quantity)) };
  });
  const total = lines.reduce((sum, line) => sum + countCents(line.total), 0n);
  const blockers: string[] = [];
  if (pending?.pending) blockers.push(`A cash count (${pending.pending.docNo}) for ${fund.docNo} - ${fund.name} is currently pending approval. Please approve or reject it before recording a new count.`);
  if (!witness) blockers.push("Select an active witness.");
  if (!custodian) blockers.push("The fund custodian must be active.");
  if (!input.custodianPresent) blockers.push("Confirm the custodian is present.");
  if (total > countCents(fund.imprest) * 2n) blockers.push("Counted cash cannot exceed twice the imprest amount. Check the quantities.");
  if (total === 0n && (!input.zeroConfirmed || !input.remarks)) blockers.push("Confirm zero cash and enter explanatory remarks.");
  if (input.type === "CLOSURE" && vouchers.length) blockers.push("Replenish or void all open vouchers and resolve pending approvals before a closure count.");
  if (!company.company) blockers.push("Assign a company to this fund before recording a new cash count.");
  const sourceDigest = cashSourceDigest(fund, vouchers, movement);
  const preview = {
    fund, type: input.type satisfies keyof typeof COUNT_TYPES, countedBy: actor, counter: actorName, witnessId: input.witnessId ?? null,
    witness: witness ? [witness.user_fname, witness.user_mname, witness.user_lname].filter(Boolean).join(" ").trim() : "",
    custodianPresent: !!input.custodianPresent, remarks: input.remarks, lines, countedCash: countMoney(total), openVouchers: countMoney(open),
    cashAndVouchers: countMoney(total + open), variance: countMoney(total - countCents(fund.expectedCash)), sourceDigest, token: "",
    blockers, ready: blockers.length === 0, company: company.company ?? {},
  };
  preview.token = sha(JSON.stringify(preview));
  return { preview, vouchers, movement };
}

export async function cashCountPreview(input: unknown, actor: number, actorName: string, signal: AbortSignal) {
  return (await previewCount(parse(input), actor, actorName, signal)).preview;
}

export async function existingCountCommand(key: string, actor: number, signal: AbortSignal) {
  const [receipt] = await readPettyCashRows("petty_cash_count_commands", Receipt, {
    fields: receiptFields, filter: JSON.stringify({ request_key: { _eq: key }, actor_user_id: { _eq: actor } }), limit: "1",
  }, signal);
  return receipt ?? null;
}

export async function cashCountCommandResult(receipt: z.output<typeof Receipt>, signal: AbortSignal): Promise<CashCount> {
  const record = await cashCountDetail(receipt.result_json.countId, signal);
  if (!record) throw new Error("The completed cash count could not be loaded.");
  return { ...record, review: { version: 0, state: "PENDING", approverId: null, approver: "", decidedBy: "",
    decidedAt: "", reason: "", role: "", account: null, postingStatus: "NOT_POSTED" }, resolution: "" };
}

export async function recordCashCount(input: unknown, actor: number, actorName: string, signal: AbortSignal) {
  const parsed = parse(input);
  if (!parsed.requestId || !parsed.previewToken) throw new FundCommandError(400, "INVALID_REQUEST", "Review the cash count before saving.");
  const requestKey = parsed.requestId;
  const hash = sha(JSON.stringify(parsed));
  const replay = async () => {
    const receipt = await existingCountCommand(requestKey, actor, signal);
    if (receipt && receipt.input_hash !== hash) throw new FundCommandError(409, "CONFLICT", "This request key was already used for a different count.");
    return receipt ? cashCountCommandResult(receipt, signal) : null;
  };
  const previous = await replay();
  if (previous) return previous;
  const source = await previewCount(parsed, actor, actorName, signal);
  if (source.preview.fund.version !== parsed.version || source.preview.token !== parsed.previewToken) {
    throw new FundCommandError(409, "CONFLICT", "The count or fund changed. Refresh the count preview.");
  }
  if (!source.preview.ready) throw new FundCommandError(400, "VALIDATION_FAILED", source.preview.blockers.join(" "));
  try {
    const receipt = await submitPettyCashCommand("petty_cash_count_commands", Receipt, {
      request_key: requestKey, actor_user_id: actor, fund_id: parsed.fundId, source_version: parsed.version, input_hash: hash,
      evidence: { snapshot: source.preview, vouchers: source.vouchers, movement: source.movement, zeroConfirmed: parsed.zeroConfirmed === true },
    }, signal);
    return cashCountCommandResult(receipt, signal);
  } catch (failure) {
    const saved = await replay();
    if (saved) return saved;
    if ((await previewCount(parsed, actor, actorName, signal)).preview.token !== parsed.previewToken) {
      throw new FundCommandError(409, "CONFLICT", "The count or fund changed. Refresh the count preview.");
    }
    throw failure;
  }
}
