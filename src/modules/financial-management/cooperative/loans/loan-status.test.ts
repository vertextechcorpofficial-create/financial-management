import assert from "node:assert/strict";
import { test } from "node:test";
import { LOAN_STATUS_LABEL, loanStatusLabel } from "./loan-status";

test("rejected loans read For revision", () => {
  assert.equal(loanStatusLabel("REJECTED"), "For revision");
  assert.equal(LOAN_STATUS_LABEL.REJECTED, "For revision");
});

test("other loan statuses keep their working labels", () => {
  assert.equal(loanStatusLabel("DRAFT"), "Draft");
  assert.equal(loanStatusLabel("PENDING"), "For approval");
  assert.equal(loanStatusLabel("APPROVED"), "For release");
  assert.equal(loanStatusLabel("PAST_DUE"), "Past due");
  assert.equal(loanStatusLabel("FULLY_PAID"), "Fully paid");
});

test("unknown values keep the shared title-case fallback", () => {
  assert.equal(loanStatusLabel("DIMINISHING"), "Diminishing");
  assert.equal(loanStatusLabel("SOMETHING_NEW"), "Something new");
});
