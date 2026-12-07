import "server-only";

import { z } from "zod";
import type { Profile, TaxRule } from "../onboarding-types";
import { directusId, readPettyCashRows, submitPettyCashCommand } from "./directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { onboardingPayee, onboardingTaxRule, previewOnboardingPayee } from "./onboarding-reference-reads";
import { pettyCashCanonicalJson, replenishmentPreviewToken } from "./replenishment-preview";
import { replenishmentTimestamp } from "./replenishment-reads";
import { reportNow } from "./report-filters";

const identity = { requestId: fundRequestKey, version: z.number().int().nonnegative().safe() };
const PayeeDraft = z.object({
  ...identity, payeeName: z.string().trim().min(2).max(255),
  tin: z.string().nullish().transform(value => (value ?? "").replace(/[\s-]/g, "") || null)
    .refine(value => value === null || /^\d{9,12}$/.test(value)),
  payeeKind: z.enum(["INDIVIDUAL", "CORPORATION"]), vatRegistered: z.boolean(), active: z.boolean(),
  taxAddress: z.string().nullish().transform(value => value?.trim() ?? "").pipe(z.string().max(500)),
  postalCode: z.string().nullish().transform(value => value?.trim() ?? "").pipe(z.string().max(20)),
  defaultExpenseCoaId: directusId.nullish().transform(value => value ?? null),
});
const TaxDraft = z.object({
  ...identity, ruleKind: z.enum(["VAT", "EWT"]), code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,32}$/),
  payeeKind: z.enum(["INDIVIDUAL", "CORPORATION", "BOTH"]),
  rate: z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d+(?:\.\d{1,6})?$/))
    .transform(Number).pipe(z.number().min(0).max(100)),
  effectiveFrom: z.iso.date(), effectiveTo: z.iso.date().nullish().transform(value => value ?? null),
  documentTypes: z.array(z.enum(["INVOICE", "OFFICIAL_RECEIPT", "ACKNOWLEDGEMENT", "OTHER"]).nullable()).nullish()
    .transform(value => [...new Set((value ?? []).filter(item => item !== null))].sort()),
  state: z.enum(["DRAFT", "VERIFIED", "RETIRED"]),
  sourceReference: z.string().nullish().transform(value => value?.trim() ?? "").pipe(z.string().max(1000)),
  verificationNote: z.string().nullish().transform(value => value?.trim() ?? "").pipe(z.string().max(1000)),
});
const Receipt = z.object({ actor_user_id: directusId, payload_hash: z.string(), state: z.string(), result_json: z.unknown() });
const Outcome = z.object({ record: z.looseObject({ id: directusId, version: z.number().int().positive() }) });
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);

export class OnboardingReferenceValidation extends FundCommandError {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(400, "VALIDATION_FAILED", "Check the highlighted fields.");
  }
}

export async function saveOnboardingReference(kind: "payees" | "tax-rules", id: number | null, body: unknown, actor: number, signal: AbortSignal) {
  const parsed = (kind === "payees" ? PayeeDraft : TaxDraft).safeParse(body);
  if (!parsed.success) {
    const messages: Record<string, string> = {
      requestId: "A valid request UUID is required.", version: "Reload the record before saving.",
      payeeName: "Enter a payee name of 2 to 255 characters.", tin: "Enter a valid 9–12 digit TIN, or leave it blank.",
      rate: "Enter a percentage from 0 to 100 with at most six decimal places.",
      effectiveFrom: "Enter a valid effective date range.", effectiveTo: "Enter a valid effective date range.",
      code: "Enter a code of up to 32 letters, digits, underscores or hyphens.",
    };
    throw new OnboardingReferenceValidation(Object.fromEntries(parsed.error.issues.map(issue => {
      const field = String(issue.path[0] ?? kind);
      return [field, messages[field] ?? "Enter a valid value."];
    })));
  }
  const input = parsed.data, operation = "payeeName" in input ? "PAYEE_PROFILE_SAVED" : "TAX_RULE_SAVED";
  const payload = { ...input, requestId: (body as { requestId: string }).requestId, id };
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
  let before: Profile | TaxRule | null = null;
  let after: object;
  try {
    if ("payeeName" in input) {
      if (input.vatRegistered && input.tin === null) throw new OnboardingReferenceValidation({ tin: "A VAT-registered payee requires a TIN." });
      before = id === null ? null : await onboardingPayee(String(id), signal);
      const profile = await previewOnboardingPayee(input, id ?? 0, input.version + 1, signal);
      if (!profile) throw new OnboardingReferenceValidation({ defaultExpenseCoaId: "Select an existing accounts record." });
      after = id === null ? { ...profile, id: marker, payee: { ...profile.payee, id: marker, code: "PC-" + marker,
        details: { ...profile.payee.details, profileId: marker } } } : profile;
    } else {
      const errors: Record<string, string> = {};
      if (input.ruleKind === "EWT" && input.payeeKind === "BOTH") errors.payeeKind = "EWT rules require an explicit Individual or Corporation classification.";
      if (input.ruleKind === "EWT" && !input.code.startsWith(input.payeeKind === "INDIVIDUAL" ? "WI" : "WC"))
        errors.code = "Individual ATCs must start WI; Corporation ATCs must start WC.";
      if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) errors.effectiveFrom = "Enter a valid effective date range.";
      if (input.state === "VERIFIED" && input.ruleKind === "VAT" && !input.documentTypes.length)
        errors.documentTypes = "Select the reviewed eligible document types for VAT.";
      if (input.state === "VERIFIED" && !input.sourceReference) errors.sourceReference = "Record the Accounting-reviewed source reference before verification.";
      if (Object.keys(errors).length) throw new OnboardingReferenceValidation(errors);
      const old = id === null ? null : await onboardingTaxRule(String(id), signal);
      before = old;
      const { requestId: _requestId, version, ...rule } = input;
      after = { ...rule, id: id ?? marker, version: version + 1,
        verifiedBy: input.state === "VERIFIED" ? actor : old?.verifiedBy ?? null,
        verifiedAt: input.state === "VERIFIED" ? replenishmentTimestamp(reportNow()) : old?.verifiedAt ?? null };
    }
    if ((before?.version ?? 0) !== input.version)
      throw conflict(id === null ? "New records must start at version zero." : "This record changed. Reload it before trying again.");
    const { requestId: _key, version: _version, ...values } = input;
    const result = await submitPettyCashCommand("petty_cash_reference_commands", z.object({ result_json: Outcome }), {
      request_key: input.requestId, actor_user_id: actor, operation, input_hash: hash, source_id: id, source_version: input.version,
      proposed: values, before_json: pettyCashCanonicalJson(before ?? {}), after_json: pettyCashCanonicalJson(after), id_marker: marker,
    }, signal);
    return result.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    if (!(failure instanceof Error)) throw failure;
    switch (failure.message) {
      case "PCF:REFERENCE_STALE": throw conflict("This record changed. Reload it before trying again.");
      case "PCF:PAYEE_DUPLICATE_NAME": throw new OnboardingReferenceValidation({ payeeName: "Another Petty Cash payee already uses this name." });
      case "PCF:PAYEE_DUPLICATE_TIN": throw new OnboardingReferenceValidation({ tin: "Another Petty Cash payee already uses this TIN." });
      case "PCF:TAX_OVERLAP": throw new OnboardingReferenceValidation({ effectiveFrom: "This verified code and payee classification already have an overlapping effective period." });
      case "PCF:TAX_IMMUTABLE": throw conflict("Verified rules are immutable. Retire the original or create a new draft amendment.");
      default: throw failure;
    }
  }
}
