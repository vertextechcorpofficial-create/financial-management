import assert from "node:assert/strict";
import { test } from "node:test";
import { hasBlockingDocumentGap } from "./loans";

/** A terms snapshot carrying the document rules the product signed with. */
const snapshot = (...documents: Array<{ documentTypeId: number; name: string; enforcement: "WARN" | "BLOCK" }>) => ({ documents });

const file = (documentTypeId: number, removed = false) => ({ document_type_id: documentTypeId, removed_at: removed ? "2026-01-01T00:00:00" : null });

test("a BLOCK rule with nothing on file keeps the loan in draft", () => {
  assert.equal(hasBlockingDocumentGap(snapshot({ documentTypeId: 3, name: "Signed agreement", enforcement: "BLOCK" })), true);
});

test("filing every BLOCK document clears the gap", () => {
  const terms = snapshot(
    { documentTypeId: 3, name: "Signed agreement", enforcement: "BLOCK" },
    { documentTypeId: 4, name: "Proof of purchase", enforcement: "BLOCK" },
  );
  assert.equal(hasBlockingDocumentGap(terms, [file(4)]), true);
  assert.equal(hasBlockingDocumentGap(terms, [file(3), file(4)]), false);
});

test("legacy WARN rules are treated as mandatory after the gate change", () => {
  const terms = snapshot(
    { documentTypeId: 3, name: "Signed agreement", enforcement: "WARN" },
    { documentTypeId: 4, name: "Proof of purchase", enforcement: "WARN" },
  );
  assert.equal(hasBlockingDocumentGap(terms), true);
  assert.equal(hasBlockingDocumentGap(terms, [file(3)]), true);
  assert.equal(hasBlockingDocumentGap(terms, [file(3), file(4)]), false);
});

test("a removed document is treated as missing again", () => {
  const terms = snapshot({ documentTypeId: 3, name: "Signed agreement", enforcement: "BLOCK" });
  assert.equal(hasBlockingDocumentGap(terms, [file(3)]), false);
  assert.equal(hasBlockingDocumentGap(terms, [file(3, true)]), true);
});

test("a product with no document rules never blocks submission", () => {
  assert.equal(hasBlockingDocumentGap(snapshot()), false);
  assert.equal(hasBlockingDocumentGap(null), false);
  assert.equal(hasBlockingDocumentGap({}), false);
});
