import "server-only";

import { z } from "zod";
import type { Choice, FundReference } from "../onboarding-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { onboardingLookup } from "./onboarding-lookups";
import { onboardingFund, onboardingSettings } from "./onboarding-reference-reads";
import { pettyCashCanonicalJson, replenishmentPreviewToken, replenishmentTokenDecimal } from "./replenishment-preview";
import { replenishmentTimestamp } from "./replenishment-reads";
import { reportNow } from "./report-filters";

const idValue = z.number().int().positive().max(2147483647).nullable().optional().transform(value => value ?? null);
const identity = { requestId: fundRequestKey, version: z.number().int().nonnegative().safe() };
const amount = z.union([z.number(), z.string()]).transform(value => String(value).trim())
  .pipe(z.string().regex(/^\d{1,16}(?:\.\d{0,2}0*)?$/)).transform(value => countCents(value.replace(/(\.\d{2})0+$/, "$1")))
  .refine(value => value > 0n).transform(countMoney);
const Draft = z.object({ ...identity, name: z.string().trim().min(1).max(60),
  policyVersion: z.number().int().nullish().transform(value => value ?? null), branchId: idValue, departmentId: idValue,
  custodianId: idValue, companyId: idValue, fundAccountId: idValue, imprestAmount: amount, perVoucherLimit: amount, approvalThreshold: amount });
const Request = Draft.transform(input => ({ input, draft: input }));
const Delete = z.object(identity).transform(input => ({ input, draft: null }));
const Receipt = z.object({ actor_user_id: directusId, payload_hash: z.string(), state: z.string(), result_json: z.unknown() });
const Outcome = z.object({ record: z.looseObject({ id: directusId, docNo: z.string(), status: z.string(), version: z.number().int() }) });
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);
const missing = () => new FundCommandError(404, "NOT_FOUND", "Petty Cash fund request not found.");
const reference = ({ id, code, name }: Choice): FundReference => ({ id, code, name });

export class FundRequestValidation extends FundCommandError {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(400, "VALIDATION_FAILED", "Check the highlighted fields.");
  }
}

export async function writeOnboardingFund(
  action: "submit" | "edit" | "delete", id: number | null, body: unknown, actor: number, signal: AbortSignal,
) {
  const parsed = (action === "delete" ? Delete : Request).safeParse(body);
  if (!parsed.success) {
    const moneyError = "Enter a positive amount with at most two decimal places, within the supported range.";
    const messages: Record<string, string> = { name: "Enter a fund name of up to 60 characters.", imprestAmount: moneyError,
      perVoucherLimit: moneyError, approvalThreshold: moneyError, version: "Reload the request before saving.", requestId: "A valid request UUID is required." };
    throw new FundRequestValidation(Object.fromEntries(parsed.error.issues.map(issue => {
      const field = String(issue.path[0] ?? "fund");
      return [field, messages[field] ?? "Select a valid reference."];
    })));
  }
  const { input, draft } = parsed.data;
  const operation = action === "submit" ? "FUND_REQUESTED" : action === "edit" ? "FUND_UPDATED" : "FUND_DELETED";
  const money = draft ? { imprestAmount: replenishmentTokenDecimal(draft.imprestAmount),
    perVoucherLimit: replenishmentTokenDecimal(draft.perVoucherLimit), approvalThreshold: replenishmentTokenDecimal(draft.approvalThreshold) } : {};
  const payload = { id: id ?? 0, command: { ...input, ...money, requestId: (body as { requestId: string }).requestId } };
  const hash = replenishmentPreviewToken({ actor, operation, workspace: "onboarding", payload });
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), filter: JSON.stringify({ request_key: { _eq: input.requestId } }), limit: "1",
    }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor || receipt.payload_hash !== hash)
      throw conflict("This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
    return Outcome.parse(receipt.result_json).record;
  }

  const prior = await replay();
  if (prior) return prior;
  const marker = crypto.randomUUID();
  try {
    const before = id === null ? null : await onboardingFund(String(id), signal);
    if (before && (before.status !== "PENDING" || before.expectedCash !== 0))
      throw conflict("Only an unfunded Pending request can be edited or deleted.");
    if ((before?.version ?? 0) !== input.version) throw conflict("This request changed. Reload it before trying again.");
    let after: object;
    let values: object = {};
    if (draft) {
      const errors: Record<string, string> = {};
      if (countCents(draft.perVoucherLimit) > countCents(draft.imprestAmount))
        errors.perVoucherLimit = "The per-voucher limit cannot exceed the imprest amount.";
      if (countCents(draft.approvalThreshold) > countCents(draft.perVoucherLimit))
        errors.approvalThreshold = "The approval threshold cannot exceed the per-voucher limit.";
      if (Object.keys(errors).length) throw new FundRequestValidation(errors);
      async function lookup(kind: "accounts" | "personnel" | "departments" | "branches" | "companies",
        refId: number | null, extra: Record<string, string> = {}) {
        if (refId === null) return null;
        const page = await onboardingLookup(kind, new URLSearchParams({ id: String(refId), ...extra }), signal);
        return page.items[0] ?? null;
      }
      const [settings, company, branch, department, custodian, requester, selectedAccount] = await Promise.all([
        onboardingSettings(signal),
        lookup("companies", draft.companyId),
        lookup("branches", draft.branchId),
        lookup("departments", draft.departmentId, { fundRequest: "true", ...(id ? { excludeFundId: String(id) } : {}) }),
        lookup("personnel", draft.custodianId),
        lookup("personnel", actor),
        lookup("accounts", draft.fundAccountId, { role: "PETTY_CASH_FUND" }),
      ]);
      if (!requester?.eligible) throw new FundCommandError(403, "ACCESS_DENIED", "An active personnel record is required to request a fund.");
      const account = draft.fundAccountId !== null ? selectedAccount : settings.resolvedAccounts.PETTY_CASH_FUND[0] ?? null;
      const fundingId = settings.accounts.FUNDING_CASH[0] ?? null;
      const funding = settings.resolvedAccounts.FUNDING_CASH[0] ?? null;
      if (!company?.eligible) errors.companyId = "Select an active company from the company directory.";
      if (draft.branchId !== null && !branch?.eligible) errors.branchId = branch?.reason ?? "Select an existing branches record.";
      if (!department?.eligible) errors.departmentId = department?.reason ?? "Select an existing departments record.";
      if (!custodian?.eligible) errors.custodianId = "Select an active custodian who is not deleted, blocked or separated.";
      if (!account?.eligible) errors.fundAccount = account?.reason ?? "Select a suitable Fund account (GL).";
      if (fundingId && !funding?.eligible) errors.fundingAccount = funding?.reason ?? "Select an existing accounts record.";
      if (account && fundingId === account.id) errors.fundAccount = "Funding cash/bank and the fund account must differ.";
      if (Object.keys(errors).length || !company || !department || !custodian || !account) throw new FundRequestValidation(errors);
      const divisionId = typeof department.details.divisionId === "number" ? department.details.divisionId : null;
      after = { id: id ?? marker, docNo: before?.docNo ?? "PCF-" + marker, name: draft.name, status: "PENDING", ...money,
        expectedCash: 0, version: input.version + 1, createdAt: before?.createdAt ?? replenishmentTimestamp(reportNow()),
        policyVersion: null, branch: branch ? reference(branch) : null, department: reference(department),
        division: divisionId === null ? null : { id: divisionId, code: String(divisionId), name: department.classification },
        custodian: reference(custodian), requestedBy: before ? before.requestedBy : reference(requester),
        fundAccount: reference(account), company: reference(company) };
      values = { branchId: draft.branchId, departmentId: department.id, divisionId, custodianId: custodian.id,
        companyId: company.id, fundAccountId: account.id, configuredFundAccount: draft.fundAccountId === null,
        fundingId, accountEvidence: [account, funding].flatMap(choice => choice ? [reference(choice)] : []) };
    } else {
      if (!before) throw missing();
      after = { id, docNo: before.docNo, status: "DELETED", version: input.version + 1 };
    }
    const response = await submitPettyCashCommand("petty_cash_onboarding_fund_requests", z.object({ result_json: Outcome }), {
      request_key: input.requestId, actor_user_id: actor, source_id: id, source_version: input.version, operation, input_hash: hash,
      before_json: pettyCashCanonicalJson(before ?? {}), after_json: pettyCashCanonicalJson(after), id_marker: marker, source_values: values,
    }, signal);
    return response.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    if (!(failure instanceof Error)) throw failure;
    switch (failure.message) {
      case "PCF:FUND_REQUEST_MISSING": throw missing();
      case "PCF:FUND_REQUEST_NOT_PENDING": throw conflict("Only an unfunded Pending request can be edited or deleted.");
      case "PCF:FUND_REQUEST_STALE": throw conflict("This request changed. Reload it before trying again.");
      case "PCF:FUND_REQUEST_MASTER_CHANGED": throw conflict("Fund request references changed. Reload the form before trying again.");
      case "PCF:FUND_REQUEST_DUPLICATE_NAME": throw conflict("A Draft, Pending or Active fund with this name already exists. Use a different fund name.");
      case "PCF:FUND_REQUEST_DEPARTMENT_USED": throw new FundRequestValidation({ departmentId: "A petty cash fund already exists for this department." });
      default: throw failure;
    }
  }
}
