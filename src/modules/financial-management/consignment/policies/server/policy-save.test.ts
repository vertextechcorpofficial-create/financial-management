import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDraft, mappingChanges, checkSelections } from "./policy-save";

const draft = {
  version: 7, warehouseBranchId: 1, warehouseAccountId: 2, consignmentAccountId: 3,
  vatRate: 100, ewtRate: 25, defaultListingFeeTreatment: "CONTRA_REVENUE",
};

test("policy values accept boundaries, nulls and six decimals", () => {
  assert.deepEqual(parseDraft(draft), draft);
  for (const rate of [0, 0.123456, null]) {
    assert.equal(parseDraft({ ...draft, vatRate: rate }).vatRate, rate);
  }
  for (const change of [{ vatRate: 100.01 }, { ewtRate: 25.1 }, { vatRate: -1 }, { ewtRate: 1e-7 },
    { defaultListingFeeTreatment: "OTHER" }, { warehouseBranchId: 1.5 }, { updatedBy: 2 }]) {
    assert.throws(() => parseDraft({ ...draft, ...change }), { status: 400 });
  }
});

test("wrong or missing selections and duplicate accounts are rejected", () => {
  const input = parseDraft(draft);
  const choice = { id: 1, eligible: true, name: "Warehouse", classification: "", code: "W", status: "ACTIVE", reason: null };
  const choices = { warehouse: choice, account: (id: number | null) => id ? { ...choice, id } : null };
  assert.doesNotThrow(() => checkSelections(input, choices));
  assert.throws(() => checkSelections({ ...input, consignmentAccountId: 2 }, choices), { status: 400 });
  assert.throws(() => checkSelections(input, { ...choices, warehouse: null }), { status: 400 });
  assert.throws(() => checkSelections(input, { ...choices, account: () => null }), { status: 400 });
  assert.throws(() => checkSelections(input, { ...choices, account: () => ({ ...choice, eligible: false }) }), { status: 400 });
});

test("mapping changes distinguish insert, update and explicit clear", () => {
  const input = parseDraft(draft);
  const changes = mappingChanges({ warehouseAccountId: null, consignmentAccountId: 3 }, input, 42, "now");
  assert.equal(changes.create[0].mapping_key, "WAREHOUSE_INVENTORY");
  assert.equal(changes.update[0].mapping_key, "CONSIGNMENT_INVENTORY");
  assert.deepEqual(mappingChanges(input, { ...input, consignmentAccountId: null }, 42, "now").delete, ["CONSIGNMENT_INVENTORY"]);
});
