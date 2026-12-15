import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { jsPDF } from "jspdf";
import autoTable, { type RowInput } from "jspdf-autotable";
import type { ChangeInstruction, readLoanChangeHistory } from "./loan-changes";
import type { RegisterLoan } from "../types";
import { changeLabels } from "../lifecycle";

const labels = { ...changeLabels, REVERSE: "Reverse change" };
const missing = "Not provided";
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : missing;
const money = (value: unknown) => typeof value === "string" && value.trim() && Number.isFinite(Number(value))
  ? "\u20b1" + Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : missing;
function date(value: unknown, monthOnly = false) {
  if (typeof value !== "string") return missing;
  const parsed = new Date(monthOnly ? value + "-01" : value);
  return Number.isNaN(parsed.getTime()) ? missing : parsed.toLocaleDateString("en-US", {
    month: "long", year: "numeric", day: monthOnly ? undefined : "numeric", timeZone: "Asia/Manila",
  });
}

type ChangeEvent = Awaited<ReturnType<typeof readLoanChangeHistory>>[number];

function changeRows(row: ChangeInstruction, event: ChangeEvent): string[][] {
  const d = row.details;
  switch (row.action) {
    case "AMORTIZATION": return [["Previous amortization", money(d.previousAmount)], ["New amortization", money(d.amount)]];
    case "SUSPENSION": return [["Suspended through", date(d.throughMonth, true)]];
    case "PAID_DIRECTLY": return [["Payment reference", text(d.reference)]];
    case "SEPARATION": return [
      ["Separation date", date(d.separationDate)], ["Statement reference", text(d.statementId)],
      ["Statement date", date(d.statementDate)], ["Final-pay cap", money(d.balance)],
    ];
    case "REFUND": return [["Refund reference", text(d.reference)], ["Refund amount", money(d.amount)]];
    case "REVERSE": return [["Original instruction", text(d.originalInstructionId)],
      ["Reversed revision", event.after_values.reversedRevision ? "#" + event.after_values.reversedRevision : missing],
      ["Reversal reason", text(d.reason)]];
  }
}

export async function renderAcknowledgement(company: { name: string; address: string; tin: string | null },
  loan: RegisterLoan, row: ChangeInstruction, event: ChangeEvent) {
  const doc = new jsPDF({ format: "a4", unit: "pt", compress: true, putOnlyUsedFonts: true });
  const font = await readFile(join(process.cwd(), "node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf"));
  doc.addFileToVFS("Geist.ttf", font.toString("base64"));
  doc.addFont("Geist.ttf", "Geist", "normal");
  const navy = "#16344B", teal = "#08665F", muted = "#465F71";
  const width = doc.internal.pageSize.getWidth(), height = doc.internal.pageSize.getHeight();
  const margin = 40, right = width - margin, inner = right - margin;
  const reference = loan.reference + "   /   Revision " + event.revision;
  doc.setProperties({ title: "Payroll instruction acknowledgement - " + reference });
  doc.setFont("Geist").setTextColor(navy);
  let y = 39;
  function centered(content: string, size: number) {
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(content, inner);
    doc.text(lines, width / 2, y, { align: "center" });
    y += lines.length * size * 1.2 + 2;
  }
  centered(company.name, 16);
  centered(company.address || "Address not provided", 9);
  centered("TIN: " + text(company.tin), 9);
  doc.setDrawColor(teal).setLineWidth(1.3).line(margin, y, right, y);
  y += 19;
  doc.setTextColor(teal);
  centered("GOVERNMENT LOANS", 9);
  doc.setTextColor(navy);
  centered("Payroll Instruction Acknowledgement", 16);
  const section = (title: string): RowInput => [{ content: title, colSpan: 2,
    styles: { fillColor: [228, 241, 240], textColor: teal, cellPadding: 5 } }];
  autoTable(doc, {
    startY: y, margin: { left: margin, right: margin, top: 38, bottom: 46 }, theme: "plain",
    styles: { font: "Geist", fontStyle: "normal", fontSize: 9.5, textColor: navy, cellPadding: { horizontal: 6, vertical: 3 } },
    columnStyles: { 0: { cellWidth: 139, textColor: muted } }, rowPageBreak: "avoid",
    body: [
      section("01    DOCUMENT INFORMATION"),
      ["Loan reference", reference], ["Instruction ID", row.id], ["Transmission ID", text(row.details.transmissionId)],
      ["Requested", date(event.occurred_at) + "     /     Generated " + date(new Date().toISOString())],
      section("02    EMPLOYEE AND LOAN"),
      ["Employee", loan.employee + "   /   ID " + row.employee_id], ["Department", text(loan.department)],
      ["Agency", loan.agency], ["Program", loan.program], ["Agency reference", row.agency_reference],
      ["Payroll loan ID", row.payroll_loan_id?.toString() ?? missing],
      section("03    REQUEST DETAILS"),
      ["Request type", labels[row.action]], ["Effective period", date(row.effective_month, true)],
      ...changeRows(row, event), ["Remarks", event.after_values.remarks],
    ],
    didDrawPage: data => { y = data.cursor?.y ?? y; },
  });

  doc.setFont("Geist").setFontSize(9);
  const half = (inner - 30) / 2;
  const actor = doc.splitTextToSize(event.actor_name, half);
  if (y + 214 + actor.length * 11 > height - 38) { doc.addPage(); y = 40; }
  doc.setFillColor(228, 241, 240).rect(margin, y, inner, 21, "F");
  doc.setTextColor(teal).text("04    PAYROLL ACKNOWLEDGEMENT", margin + 5, y + 14);
  doc.setDrawColor(muted).setLineWidth(0.5).setTextColor(navy);
  function blank(label: string, x: number, baseline: number, length: number) {
    doc.text(label, x, baseline);
    doc.line(x + doc.getTextWidth(label) + 6, baseline + 1, x + length, baseline + 1);
  }
  blank("Acknowledgement reference", margin, y + 43, half);
  blank("Date received", right - half, y + 43, half);
  blank("Remarks", margin, y + 66, inner);
  doc.line(margin, y + 84, right, y + 84);
  function signature(x: number, baseline: number, title: string, name: string[]) {
    doc.line(x, baseline, x + half, baseline);
    doc.setTextColor(teal).text(title, x, baseline + 13);
    doc.setTextColor(navy).text(name, x, baseline + 25);
    blank("Date", x, baseline + 30 + name.length * 11, half);
  }
  signature(margin, y + 115, "Prepared by", actor);
  signature(right - half, y + 115, "Acknowledged by", ["Payroll Representative"]);
  signature((width - half) / 2, y + 173 + actor.length * 11, "Approved by", ["Authorized Signatory"]);
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page).setFont("Geist").setFontSize(8).setTextColor(muted);
    doc.text(reference, margin, height - 20);
    doc.text("Page " + page + " of " + pages, right, height - 20, { align: "right" });
  }
  return doc.output("arraybuffer");
}
