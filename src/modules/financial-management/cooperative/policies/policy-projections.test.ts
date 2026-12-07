import assert from "node:assert/strict";
import { test } from "node:test";
import { memberPolicyFromSnapshot } from "./policy-projections";
import { policySnapshotSchema, type PolicyState } from "./policy-types";

const state: PolicyState = {
  revision: 7,
  settings: {
    floorMode: "FIXED", membershipFee: "500.00", minimumSavings: "100.00", maintainingBalance: "500.00",
    withdrawalsPerYear: 12, paymentOrder: "PENALTIES_FIRST", exitSavingsAnnualRates: {},
    floorFixedAmount: "0.00", floorPercent: null,
  },
  products: [{
    id: 1, code: "SL", name: "Salary loan", shortName: "Salary", prefix: "SL", kind: "CASH",
    isOpen: true, description: "", rateMin: "1.000000", rateDefault: "1.000000", rateMax: "1.000000",
    methods: ["diminishing"], markup: null, termsMonths: [6, 12], frequencies: ["monthly"], modes: ["payroll"],
    limitType: "SAVINGS_MULTIPLE", savingsMultiple: "3.0000", fixedCeiling: null, minimumMembershipMonths: 6,
    penaltyPercent: "1.000000", graceDays: 5, processingFee: "100.00", items: [],
    documentRules: [{ documentTypeId: 2, enforcement: "BLOCK" }],
  }],
  documentTypes: [
    { id: 1, code: "DT_1", name: "Valid ID", isActive: true },
    { id: 2, code: "DT_2", name: "Payslip", isActive: true },
    { id: 3, code: "DT_3", name: "Retired form", isActive: false },
  ],
  documentRules: [
    { id: 1, scope: "MEMBERSHIP", documentTypeId: 1, enforcement: "CHECK", isActive: true },
    { id: 2, scope: "MEMBERSHIP", documentTypeId: 3, enforcement: "CHECK", isActive: true },
    { id: 3, scope: "CLEARANCE", documentTypeId: 2, enforcement: "BLOCK", isActive: true },
    { id: 4, scope: "MEMBERSHIP", documentTypeId: 2, enforcement: "CHECK", isActive: false },
  ],
  accounts: [],
  mappings: [],
};

test("a stored snapshot round-trips through the JSON column schema", () => {
  const stored = JSON.parse(JSON.stringify(state));
  assert.deepEqual(policySnapshotSchema.parse(stored), state);
});

test("the membership checklist follows the assigned version only", () => {
  const policy = memberPolicyFromSnapshot(state, { id: 4, label: "v2.0" });
  assert.equal(policy.policyVersionId, 4);
  assert.equal(policy.policyVersionLabel, "v2.0");
  assert.equal(policy.revision, 7);
  assert.deepEqual(policy.requiredDocuments, [{ documentTypeId: 1, name: "Valid ID", enforcement: "CHECK" }]);
});

test("inactive rules, inactive document types, and clearance rules stay out of the checklist", () => {
  const ids = memberPolicyFromSnapshot(state, null).requiredDocuments.map(rule => rule.documentTypeId);
  assert.deepEqual(ids, [1]);
});

test("a snapshot without settings cannot be projected", () => {
  assert.throws(() => memberPolicyFromSnapshot({ ...state, settings: null }, null));
});
