import assert from "node:assert/strict";
import { test } from "node:test";
import {
  amountPayload, cleanAmount, cleanSignedAmount, formatAmountInput, formatSignedAmountInput,
} from "./console-format";

test("formats positive amounts with US grouping and two decimals", () => {
  assert.equal(formatAmountInput("50000"), "50,000.00");
  assert.equal(formatAmountInput("1234.5"), "1,234.50");
  assert.equal(formatAmountInput(""), "");
});

test("keeps the sign for bank balances", () => {
  assert.equal(formatSignedAmountInput("-50000"), "-50,000.00");
  assert.equal(formatSignedAmountInput("-1234.5"), "-1,234.50");
  assert.equal(formatSignedAmountInput("-"), "");
});

test("cleans grouped and signed input while typing", () => {
  assert.equal(cleanAmount("50,000.00"), "50000.00");
  assert.equal(cleanSignedAmount("-1,234.5"), "-1234.5");
  assert.equal(cleanSignedAmount("-"), "-");
  assert.equal(cleanSignedAmount(""), "");
});

test("payloads drop an incomplete decimal and empty values", () => {
  assert.equal(amountPayload("50,000.00"), "50000.00");
  assert.equal(amountPayload("50000."), "50000");
  assert.equal(amountPayload(""), null);
});
