import "server-only";

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { date } from "../../../shared/format";
import type { ReportCell, ReportColumn, ReportResult, ReportRow } from "../../types";

type SoaPdfReport = Pick<ReportResult, "metadata" | "columns" | "opening" | "rows" | "totals" | "sections" | "notices"> & {
  generatedOn: string;
};

type PdfTable = {
  columns: ReportColumn[];
  rows: ReportRow[];
  opening?: ReportCell[];
  totals: ReportCell[];
};

const margin = 13;
const pageWidth = 210;
const contentWidth = pageWidth - margin * 2;

export function statementReportFilename(report: { generatedOn: string }) {
  return "cooperative-statement-of-account-" + report.generatedOn + ".pdf";
}

function pdfMoney(value: string | null | undefined) {
  if (!value) return "-";
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  if (!/^\d+$/.test(whole)) return value;
  return `${negative ? "-" : ""}PHP ${BigInt(whole).toLocaleString("en-PH")}.${fraction.padEnd(2, "0").slice(0, 2)}`;
}

function cellText(value: ReportCell, column: ReportColumn) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (column.kind === "money") return pdfMoney(text);
  if (column.kind === "date") return text ? date(text) : "";
  return text;
}

function lastY(doc: jsPDF) {
  return (doc as jsPDF & { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 0;
}

function ensureSpace(doc: jsPDF, y: number, needed: number) {
  if (y + needed <= 276) return y;
  doc.addPage();
  return 18;
}

function drawTable(doc: jsPDF, table: PdfTable, startY: number) {
  const body: string[][] = [];
  if (table.opening) {
    body.push(table.columns.map((column, index) => cellText(table.opening?.[index] ?? null, column)));
  }
  for (const row of table.rows) {
    body.push(table.columns.map((column, index) => cellText(row.cells[index] ?? null, column)));
  }
  const foot = table.totals.length
    ? [table.columns.map((column, index) => cellText(table.totals[index] ?? null, column))]
    : [];
  const columnStyles: Record<number, { halign: "right" }> = {};
  table.columns.forEach((column, index) => {
    if (column.kind === "money" || column.kind === "number") columnStyles[index] = { halign: "right" };
  });
  autoTable(doc, {
    startY,
    margin: { left: margin, right: margin, top: 15, bottom: 20 },
    theme: "grid",
    styles: { font: "helvetica", fontSize: 7.5, cellPadding: 1.5, overflow: "linebreak", textColor: 20 },
    headStyles: { fillColor: [240, 242, 245], textColor: 20, fontStyle: "bold" },
    footStyles: { fillColor: [248, 248, 248], textColor: 20, fontStyle: "bold" },
    head: [table.columns.map(column => column.label)],
    body,
    ...(foot.length ? { foot, showFoot: "lastPage" as const } : {}),
    columnStyles,
    rowPageBreak: "avoid",
  });
  return lastY(doc);
}

function optionalText(values: Map<string, string>, label: string) {
  const value = values.get(label)?.trim();
  if (!value || value === "—") return null;
  return value.replace(/^₱\s*/, "PHP ");
}

export function memberStatementPdf(report: SoaPdfReport) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const metadata = new Map(report.metadata);
  let y = 17;

  doc.setFont("helvetica", "bold").setFontSize(15);
  doc.text("Cooperative", margin, y);
  doc.setFont("helvetica", "normal").setFontSize(8.5);
  doc.text(`Generated ${date(report.generatedOn)}`, pageWidth - margin, y, { align: "right" });
  y += 6;
  doc.setFont("helvetica", "bold").setFontSize(11);
  doc.text("Statement of Account", margin, y);
  const from = metadata.get("From");
  const to = metadata.get("To");
  if (from && to) {
    doc.setFont("helvetica", "normal").setFontSize(8.5);
    doc.text(`Reporting period: ${date(from)} - ${date(to)}`, pageWidth - margin, y, { align: "right" });
  }
  y += 8;

  doc.setFont("helvetica", "bold").setFontSize(10.5);
  doc.text(metadata.get("Member") ?? "Member", margin, y);
  y += 4.5;
  doc.setFont("helvetica", "normal").setFontSize(8.5);
  const identity = [
    optionalText(metadata, "Employee no.") ? `Employee no. ${optionalText(metadata, "Employee no.")}` : null,
    optionalText(metadata, "Department") ? `Department: ${optionalText(metadata, "Department")}` : null,
    optionalText(metadata, "Status") ? `Status: ${optionalText(metadata, "Status")}` : null,
  ].filter((part): part is string => Boolean(part));
  const membership = [
    optionalText(metadata, "Membership agreement") ? `Membership agreement: ${optionalText(metadata, "Membership agreement")}` : null,
    optionalText(metadata, "Membership fee") ? `Membership fee: ${optionalText(metadata, "Membership fee")}` : null,
    optionalText(metadata, "Fee channel") ? `Fee channel: ${optionalText(metadata, "Fee channel")}` : null,
    optionalText(metadata, "Fee journal") ? `Fee journal: ${optionalText(metadata, "Fee journal")}` : null,
    optionalText(metadata, "Fee official receipt") ? `Fee official receipt: ${optionalText(metadata, "Fee official receipt")}` : null,
  ].filter((part): part is string => Boolean(part));
  for (const line of [identity.join("  |  "), membership.join("  |  ")].filter(Boolean)) {
    const wrapped = doc.splitTextToSize(line, contentWidth) as string[];
    doc.text(wrapped, margin, y);
    y += wrapped.length * 4.1;
  }
  y += 3;

  doc.setFont("helvetica", "bold").setFontSize(9.5);
  doc.text("Balance summary", margin, y);
  y += 2;
  const balance = [
    metadata.get("Opening savings"),
    metadata.get("Ending savings"),
    metadata.get("Loan balance"),
    metadata.get("Past due"),
    metadata.get("Penalties"),
  ].map(value => pdfMoney(value));
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    theme: "grid",
    styles: { font: "helvetica", fontSize: 8, cellPadding: 1.8, textColor: 20 },
    headStyles: { fillColor: [240, 242, 245], textColor: 20, fontStyle: "bold", halign: "center" },
    head: [["Opening savings", "Ending savings", "Loan balance", "Past due", "Penalties"]],
    body: [balance],
    columnStyles: { 0: { halign: "right" }, 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } },
  });
  y = lastY(doc) + 8;

  y = ensureSpace(doc, y, 26);
  doc.setFont("helvetica", "bold").setFontSize(9.5);
  doc.text("Savings transactions", margin, y);
  y += 2;
  y = drawTable(doc, report, y) + 8;

  for (const section of report.sections ?? []) {
    y = ensureSpace(doc, y, 26);
    doc.setFont("helvetica", "bold").setFontSize(9.5);
    doc.text(section.label, margin, y);
    y += 2;
    if (section.rows.length || section.opening || section.totals.length) {
      y = drawTable(doc, section, y) + 8;
    } else {
      doc.setFont("helvetica", "normal").setFontSize(8.5);
      doc.text(section.key === "activity" ? "No loan activity in this period." : "No records in this period.", margin, y + 3);
      y += 12;
    }
  }

  for (const notice of report.notices ?? []) {
    y = ensureSpace(doc, y, 12);
    doc.setFont("helvetica", "normal").setFontSize(8);
    const wrapped = doc.splitTextToSize(`${notice.label}: ${notice.message}`, contentWidth) as string[];
    doc.text(wrapped, margin, y);
    y += wrapped.length * 3.8 + 1;
  }

  y = ensureSpace(doc, y + 4, 32);
  doc.setFont("helvetica", "bold").setFontSize(9.5);
  doc.text("Signatures", margin, y);
  y += 10;
  doc.setFont("helvetica", "normal").setFontSize(8.5);
  doc.text("Prepared by (Cooperative): ______________________________", margin, y);
  doc.text("Date: ______________", pageWidth - margin, y, { align: "right" });
  y += 10;
  doc.text("Received by (Member): ______________________________", margin, y);
  doc.text("Date: ______________", pageWidth - margin, y, { align: "right" });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page).setFont("helvetica", "normal").setFontSize(7);
    doc.text(`Cooperative Statement of Account - generated ${date(report.generatedOn)}`, margin, 290);
    doc.text(`Page ${page} of ${pages}`, pageWidth - margin, 290, { align: "right" });
  }
  return Buffer.from(doc.output("arraybuffer"));
}
