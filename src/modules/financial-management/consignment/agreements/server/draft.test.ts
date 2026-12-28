import assert from "node:assert/strict";
import { test } from "node:test";
import { AgreementFailure } from "./directus";
import { agreementCreationInput, agreementFields, verifyAgreementCreationRetry } from "./draft";
import { agreementCreationPatch } from "./creation";

const requestId = "01234567-89ab-4cde-8fab-0123456789ab";
const terms = {
  commissionRate: 10, paymentTermsDays: 30, settlementFrequency: "MONTHLY", salesReportFrequency: "MONTHLY",
  exposureLimit: 1000, shrinkageResponsibility: "CONSIGNEE", ewtRate: 2, priceTolerance: 5, listingFeeSettlement: "OFFSET",
};
const draft = { requestId, consigneeId: "4", startDate: "2026-12-18", endDate: "2027-12-17", terms };

test("agreement draft normalizes fields and excludes vat treatment from the creation payload", () => {
  const fields = agreementFields({ ...draft, consigneeId: 4, version: null, vat_treatment: "VAT" });
  assert.equal(fields.consignee_id, 4);
  assert.equal(fields.start_date, "2026-12-18");
  assert.equal(fields.end_date, "2027-12-17");
  assert.equal(fields.commission_rate, 10);
  assert.equal(fields.payment_terms_days, 30);
  assert.equal(fields.settlement_frequency, "MONTHLY");
  assert.equal(fields.listing_fee_settlement, "OFFSET");
  assert.equal("vat_treatment" in fields, false);
  assert.equal("version" in fields, false);
  const parsed = agreementCreationInput({ ...draft, consigneeId: 4, tin: "ignored" });
  assert.equal(parsed.requestId, requestId);
  assert.equal(parsed.fields.consignee_id, 4);
});

test("agreement draft returns field errors for dates, consignee and commercial terms", () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["consigneeId", { consigneeId: "0" }, "Choose an Active consignee."],
    ["startDate", { startDate: "0999-01-01" }, "Enter a start date between years 1000 and 9999."],
    ["endDate", { endDate: "2026-02-30" }, "Enter an end date between years 1000 and 9999."],
    ["endDate", { endDate: "2026-12-18" }, "The agreement end date must be after its start date."],
    ["terms.commissionRate", { terms: { ...terms, commissionRate: 0 } }, "Commission must be greater than 0% and at most 60%."],
    ["terms.commissionRate", { terms: { ...terms, commissionRate: 61 } }, "Commission must be greater than 0% and at most 60%."],
    ["terms.commissionRate", { terms: { ...terms, commissionRate: 0.0000001 } }, "Enter a number with up to 6 decimal places within the storage range."],
    ["terms.paymentTermsDays", { terms: { ...terms, paymentTermsDays: 1.5 } }, "Enter whole payment-term days from 0 to 120."],
    ["terms.settlementFrequency", { terms: { ...terms, settlementFrequency: "DAILY" } }, "Choose a listed option."],
    ["terms.salesReportFrequency", { terms: { ...terms, salesReportFrequency: "DAILY" } }, "Choose a listed option."],
    ["terms.exposureLimit", { terms: { ...terms, exposureLimit: 0 } }, "Exposure limit must be greater than zero."],
    ["terms.shrinkageResponsibility", { terms: { ...terms, shrinkageResponsibility: "OTHER" } }, "Choose a listed option."],
    ["terms.ewtRate", { terms: { ...terms, ewtRate: 26 } }, "EWT rate must be between 0% and 25%."],
    ["terms.priceTolerance", { terms: { ...terms, priceTolerance: 51 } }, "Price tolerance must be between 0% and 50%."],
    ["terms.listingFeeSettlement", { terms: { ...terms, listingFeeSettlement: "CARD" } }, "Choose a listed option."],
    ["terms", { terms: null }, "Complete all commercial terms."],
  ];
  for (const [key, change, message] of cases) {
    assert.throws(() => agreementFields({ ...draft, ...change }), error =>
      error instanceof AgreementFailure && error.status === 400 && error.fieldErrors?.[key] === message, key);
  }
});

test("agreement creation validates request ID and replay payload", () => {
  assert.throws(() => agreementCreationInput({ ...draft, requestId: "bad" }), error =>
    error instanceof AgreementFailure && error.status === 400 &&
    error.fieldErrors?.requestId === "A valid creation request ID is required.");
  const parsed = agreementCreationInput(draft);
  const payload = JSON.stringify(parsed.fields).replace(":10,", ":1E+1,");
  verifyAgreementCreationRetry(payload, parsed.fields);
  assert.throws(() => verifyAgreementCreationRetry(payload, { ...parsed.fields, commission_rate: 12 }), error =>
    error instanceof AgreementFailure && error.status === 409 &&
    error.message === "This creation request was saved with different values. Reopen the saved agreement.");
  assert.throws(() => verifyAgreementCreationRetry(null, parsed.fields), { status: 409 });
});

test("agreement creation patch uses CS-AGR sequence, copied VAT and nested audit", () => {
  const parsed = agreementCreationInput(draft);
  const patch = agreementCreationPatch(24, parsed, 7, "NON_VAT", new Date("2026-12-17T17:00:00Z"));
  assert.equal(patch.next_value, 8);
  const [row] = patch.agreement_drafts.create;
  assert.equal(row.agreement_reference, "CS-AGR-000007");
  assert.equal(row.status, "DRAFT");
  assert.equal(row.created_by_user_id, 24);
  assert.equal(row.created_at, "2026-12-18T01:00:00");
  assert.equal(row.updated_at, row.created_at);
  assert.equal(row.vat_treatment, "NON_VAT");
  assert.equal(row.creation_request_id, requestId);
  assert.equal("vat_treatment" in JSON.parse(row.creation_payload), false);
  assert.equal(JSON.parse(row.creation_payload).commission_rate, 10);
  const [audit] = row.agreement_events.create;
  assert.equal(audit.action, "AGREEMENT_DRAFT_CREATED");
  assert.equal(audit.actor_user_id, 24);
  assert.equal(audit.occurred_at, row.created_at);
  assert.equal(audit.reference_type, "AGREEMENT");
  assert.equal("reference_id" in audit, false);
  assert.deepEqual(JSON.parse(audit.details_json).after, JSON.parse(row.creation_payload) && { ...JSON.parse(row.creation_payload), vat_treatment: "NON_VAT" });
  for (const bad of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => agreementCreationPatch(24, parsed, bad, "NON_VAT"), { status: 409 });
  }
});
