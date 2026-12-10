import assert from "node:assert/strict";
import { test } from "node:test";
import { missingClearanceDocumentIssue } from "./document-requirements";

test("a complete document checklist produces no issue", () => {
  assert.equal(missingClearanceDocumentIssue([]), null);
});

test("every missing clearance document blocks settlement and is named", () => {
  assert.equal(
    missingClearanceDocumentIssue([{ name: "Resignation or separation letter" }, { name: "HR clearance form" }]),
    "Attach all required documents before settlement. Resignation or separation letter, HR clearance form",
  );
});
