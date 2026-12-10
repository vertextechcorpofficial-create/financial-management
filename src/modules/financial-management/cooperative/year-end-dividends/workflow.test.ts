import assert from "node:assert/strict";
import { test } from "node:test";
import { dividendIsEditable, dividendWorkflowState } from "./workflow";
import type { DividendApproval } from "./types";

const approval = (status: DividendApproval["status"], draftId = 7): DividendApproval => ({
  id: 1, year: 2026, draftId, netSurplus: "1000.00", status,
  submittedBy: 1, submittedByName: "Preparer", submittedOn: "2026-12-31", submittedAt: "2026-12-31T10:00:00",
  decidedBy: 2, decidedByName: "Approver", decidedAt: "2026-12-31T11:00:00",
  reason: status === "REJECTED" || status === "REVISION" ? "Review the reserve share." : null,
  postedAt: status === "POSTED" ? "2026-12-31T12:00:00" : null, postedBy: status === "POSTED" ? 2 : null,
});

test("drafts are editable in draft, rejected, and revision states", () => {
  assert.equal(dividendIsEditable("DRAFT"), true);
  assert.equal(dividendIsEditable("REJECTED"), true);
  assert.equal(dividendIsEditable("REVISION"), true);
  assert.equal(dividendIsEditable("PENDING"), false);
  assert.equal(dividendIsEditable("APPROVED"), false);
  assert.equal(dividendIsEditable("POSTED"), false);
});

test("a posted run wins over the approval state", () => {
  assert.deepEqual(
    dividendWorkflowState({ posted: true, draftId: 7, approval: approval("APPROVED") }),
    { status: "POSTED", resetValues: false },
  );
});

test("a rejected approval blanks the allocation for the current draft", () => {
  assert.deepEqual(
    dividendWorkflowState({ posted: false, draftId: 7, approval: approval("REJECTED") }),
    { status: "REJECTED", resetValues: true },
  );
});

test("a revision keeps the values and unlocks the draft", () => {
  assert.deepEqual(
    dividendWorkflowState({ posted: false, draftId: 7, approval: approval("REVISION") }),
    { status: "REVISION", resetValues: false },
  );
});

test("a newer draft after a decision starts over as a draft", () => {
  assert.deepEqual(
    dividendWorkflowState({ posted: false, draftId: 8, approval: approval("REJECTED", 7) }),
    { status: "DRAFT", resetValues: false },
  );
});

test("a year without a submitted approval is a draft", () => {
  assert.deepEqual(
    dividendWorkflowState({ posted: false, draftId: 7, approval: null }),
    { status: "DRAFT", resetValues: false },
  );
});
