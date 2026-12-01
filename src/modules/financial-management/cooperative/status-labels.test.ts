import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUEST_STATUS_LABEL, requestStatusLabel } from "./status-labels";

test("returned requests read For revision", () => {
  assert.equal(requestStatusLabel("REJECTED"), "For revision");
  assert.equal(REQUEST_STATUS_LABEL.REJECTED, "For revision");
});

test("the catch-all option keeps its label", () => {
  assert.equal(requestStatusLabel("ALL"), "All statuses");
});

test("released withdrawals and approved loans stay distinct", () => {
  assert.equal(requestStatusLabel("RELEASED"), "Released");
  assert.equal(requestStatusLabel("APPROVED"), "Approved");
  assert.equal(requestStatusLabel("CANCELLED"), "Cancelled");
});

test("unknown values keep the shared title-case fallback", () => {
  assert.equal(requestStatusLabel("SOMETHING_NEW"), "Something new");
});
