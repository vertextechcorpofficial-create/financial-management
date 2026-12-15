import assert from "node:assert/strict";
import { test } from "node:test";
import { ajeEntryPrintUrl, ajeReportUrl } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/services/adjusting-journal-entries.api";
import { AjePrintError, loadEntryPrint, printMoney, reportPrintParams } from "./_print-data";

test("report query keeps effective filters including imbalance and workflow queue while removing pagination", () => {
  const params = reportPrintParams(new URLSearchParams("workspace=creation&format=pdf&page=3&pageSize=10&size=10&queue=awaiting-my-review&search=test&status=Needs+action&startDate=2026-10-01&endDate=2026-10-20&divisionId=2&departmentId=3&accountTypeId=4&sourceJeNo=JE-1&sort=jeNo,asc&unbalancedOnly=true"));
  assert.deepEqual(Object.fromEntries(params), { format: "json", search: "test", status: "Needs action", queue: "awaiting-my-review", workspace: "creation",
    startDate: "2026-10-01", endDate: "2026-10-20", divisionId: "2", departmentId: "3",
    accountTypeId: "4", sourceJeNo: "JE-1", sort: "jeNo,asc", unbalancedOnly: "true" });
  assert.equal(reportPrintParams(new URLSearchParams("status=All")).get("sort"), "lastActivity,desc");
});
test("new PDF URLs preserve legacy printing and omit list pagination", () => {
  assert.equal(ajeEntryPrintUrl(900021), "/api/fm/financial-statements/adjusting-journal-entries/900021/print");
  assert.equal(ajeEntryPrintUrl(900021, "pdf"), "/api/fm/financial-statements/adjusting-journal-entries/900021/print?format=pdf");
  const url = new URL(ajeReportUrl({ page: 4, pageSize: 10, status: "Needs action", sort: "lastActivity,desc" }, "pdf"), "http://localhost");
  assert.equal(url.searchParams.get("status"), "Needs action");
  assert.equal(url.searchParams.get("format"), "pdf");
  assert.equal(url.searchParams.has("page"), false);
  assert.equal(url.searchParams.has("pageSize"), false);
});
test("invalid entry identifiers are rejected before any data access", async () => {
  await assert.rejects(loadEntryPrint("../report"), error => error instanceof AjePrintError && error.status === 400);
});
test("peso formatting preserves large decimal totals and signs without floating point summation", () => {
  assert.equal(printMoney("9007199254740993.21"), "₱9,007,199,254,740,993.21");
  assert.equal(printMoney("0"), "₱0.00");
  assert.equal(printMoney("-1234.50"), "-₱1,234.50");
  assert.equal(printMoney("99.999"), "₱100.00");
  assert.equal(printMoney("-0.00"), "₱0.00");
});
