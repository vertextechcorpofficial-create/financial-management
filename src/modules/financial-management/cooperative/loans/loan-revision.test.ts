import assert from "node:assert/strict";
import { test } from "node:test";
import { revisionDraftFromLoan, type RevisionLoan } from "./loan-revision";

const cashLoan: RevisionLoan = {
  productId: 7, productKind: "CASH", principal: "10000.00", rate: "1.250000",
  method: "DIMINISHING", months: 12, frequency: "CUTOFF", mode: "PAYROLL",
  itemId: null, itemQuantity: 1, releaseMethod: "CASH", purpose: "Medical",
};

test("cash loans keep their amount and trim the stored rate", () => {
  const draft = revisionDraftFromLoan(cashLoan);
  assert.equal(draft.principal, "10000.00");
  assert.equal(draft.rate, "1.25");
  assert.equal(draft.method, "diminishing");
  assert.equal(draft.term, 12);
  assert.equal(draft.frequency, "cutoff");
  assert.equal(draft.mode, "payroll");
  assert.equal(draft.releaseMethod, "CASH");
  assert.equal(draft.purpose, "Medical");
  assert.equal(draft.itemId, "");
  assert.equal(draft.quantity, "1");
});

test("goods loans rebuild the item draft and lock the vendor release", () => {
  const draft = revisionDraftFromLoan({
    ...cashLoan, productKind: "GOODS", principal: "0.00", rate: "0.000000",
    method: "MARKUP", itemId: 41, itemQuantity: 3, releaseMethod: null, purpose: null,
  });
  assert.equal(draft.principal, "");
  assert.equal(draft.rate, "");
  assert.equal(draft.itemId, "41");
  assert.equal(draft.quantity, "3");
  assert.equal(draft.method, "markup");
  assert.equal(draft.releaseMethod, "VENDOR");
  assert.equal(draft.purpose, "");
});

test("unexpected stored values fall back to safe draft defaults", () => {
  const draft = revisionDraftFromLoan({
    ...cashLoan, method: "SOMETHING", frequency: "MONTHLY", mode: "OTC", releaseMethod: null, rate: "1.200000",
  });
  assert.equal(draft.method, "diminishing");
  assert.equal(draft.frequency, "monthly");
  assert.equal(draft.mode, "otc");
  assert.equal(draft.releaseMethod, "PAYROLL");
  assert.equal(draft.rate, "1.2");
});
