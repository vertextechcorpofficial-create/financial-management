// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CustomerCreateSchema,
  CustomerStatusToggleSchema,
  getBlankCustomerFormValues,
} from "../../modules/financial-management/collection-and-receivables/customer-masterlist/schemas/customerMasterlist.schema";
import {
  buildCustomerFieldDiffs,
  formatTinInput,
  parseTinParts,
} from "../../modules/financial-management/collection-and-receivables/customer-masterlist/utils/formatters";

test("getBlankCustomerFormValues keeps commercial and tax dropdowns blank on purpose", () => {
  const defaults = getBlankCustomerFormValues();
  assert.equal(defaults.customerType, "");
  assert.equal(defaults.birRegistration, "");
  assert.equal(defaults.paymentTerms, "");
  assert.equal(defaults.accountOwnerId, "");
  assert.equal(defaults.latePenaltyRatePct, "");
  assert.equal(defaults.returnedCheckChargePhp, "");
  assert.equal(defaults.overpaymentPolicy, "");
  assert.equal(defaults.discountMode, "");
  assert.equal(defaults.creditLimitPhp, "");
});

test("CustomerCreateSchema enforces registeredName and at least one billingType", () => {
  const missingBoth = CustomerCreateSchema.safeParse(getBlankCustomerFormValues());
  assert.equal(missingBoth.success, false);

  const validMinimal = CustomerCreateSchema.safeParse({
    ...getBlankCustomerFormValues(),
    registeredName: "Vertex Technologies Corporation",
    billingType: "ONE_TIME",
  });
  assert.equal(validMinimal.success, true);
});

test("TIN formatting and validation enforces 000-000-000-00000 when entered and allows blank", () => {
  assert.equal(formatTinInput("12345678900000"), "123-456-789-00000");
  assert.deepEqual(parseTinParts("123-456-789-00000"), {
    formatted: "123-456-789-00000",
    tinBase: "123456789",
    branchCode: "00000",
  });
  assert.equal(parseTinParts(""), null);

  const badTin = CustomerCreateSchema.safeParse({
    ...getBlankCustomerFormValues(),
    registeredName: "Acme Corp",
    billingType: "ONE_TIME",
    tin: "123-456",
  });
  assert.equal(badTin.success, false);

  const goodTin = CustomerCreateSchema.safeParse({
    ...getBlankCustomerFormValues(),
    registeredName: "Acme Corp",
    billingType: "ONE_TIME",
    tin: "123-456-789-00001",
  });
  assert.equal(goodTin.success, true);
});

test("CustomerCreateSchema requires legal basis and validity when VAT treatment is ZERO_RATED or EXEMPT", () => {
  const missingExemptionDetails = CustomerCreateSchema.safeParse({
    ...getBlankCustomerFormValues(),
    registeredName: "PEZA Exporter Inc.",
    billingType: "ONE_TIME",
    vatTreatment: "ZERO_RATED",
  });
  assert.equal(missingExemptionDetails.success, false);

  const withExemptionDetails = CustomerCreateSchema.safeParse({
    ...getBlankCustomerFormValues(),
    registeredName: "PEZA Exporter Inc.",
    billingType: "ONE_TIME",
    vatTreatment: "ZERO_RATED",
    vatExemptionLegalBasis: "PEZA Cert No. 2026-0991",
    vatCertificateValidUntil: "2027-12-31",
  });
  assert.equal(withExemptionDetails.success, true);
});

test("CustomerCreateSchema requires subscription setup fields when billingType includes SUBSCRIPTION", () => {
  const missingSubPlan = CustomerCreateSchema.safeParse({
    ...getBlankCustomerFormValues(),
    registeredName: "Cloud Client Corp",
    billingType: "BOTH",
  });
  assert.equal(missingSubPlan.success, false);

  const validSubPlan = CustomerCreateSchema.safeParse({
    ...getBlankCustomerFormValues(),
    registeredName: "Cloud Client Corp",
    billingType: "BOTH",
    subscriptionDraft: {
      planId: "STARTER",
      billingCycle: "MONTHLY",
      startDate: "2026-12-16",
      gracePeriodDays: "7",
      autoApplyCredits: true,
    },
  });
  assert.equal(validSubPlan.success, true);
});

test("CustomerStatusToggleSchema requires a reason when deactivating", () => {
  const missingReason = CustomerStatusToggleSchema.safeParse({
    action: "deactivate",
    reason: "   ",
  });
  assert.equal(missingReason.success, false);

  const validDeactivate = CustomerStatusToggleSchema.safeParse({
    action: "deactivate",
    reason: "Account closed per client request",
  });
  assert.equal(validDeactivate.success, true);

  const validReactivate = CustomerStatusToggleSchema.safeParse({
    action: "reactivate",
  });
  assert.equal(validReactivate.success, true);
});

test("buildCustomerFieldDiffs records only changed fields with human labels", () => {
  const before = {
    registeredName: "Vertex Tech",
    tradeName: "Vertex",
    paymentTerms: "NET_30",
    creditLimitCents: 5000000,
  };
  const after = {
    registeredName: "Vertex Technologies Corp.",
    tradeName: "Vertex",
    paymentTerms: "NET_45",
    creditLimitCents: 10000000,
  };

  const diffs = buildCustomerFieldDiffs(before, after);
  assert.equal(diffs.length, 3);
  assert.deepEqual(
    diffs.map((d) => d.field),
    ["registeredName", "paymentTerms", "creditLimitCents"],
  );
});
