import "server-only";

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { calculateDividendPreview, saveDividendAllocation } from "../allocation";
import { DIVIDEND_STATUS_LABEL } from "../../shared/status-labels";
import { getDividendBasis } from "./dividend-basis";
import { getDividendWorkflow } from "./dividend-approvals";
import { getDividendDraft } from "./dividend-drafts";
import { getDividendRun } from "./dividend-runs";
import { MemberError } from "../members/server/member-errors";
import { amountToCents, centsToAmount } from "../members/server/member-read";

const manilaDate = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" });
const manilaTime = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });

function dateText(value: string | null | undefined) {
  if (!value) return "—";
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00+08:00`);
  return Number.isNaN(parsed.valueOf()) ? value : manilaDate.format(parsed);
}

function timeText(value: string | null | undefined) {
  if (!value) return "—";
  const parsed = new Date(value.endsWith("Z") ? value : `${value}Z`);
  return Number.isNaN(parsed.valueOf()) ? value : manilaTime.format(parsed);
}

export function reportMoney(value: string | null | undefined) {
  if (value === null || value === undefined) return "—";
  const negative = value.startsWith("-");
  const [whole, cents = "00"] = value.replace(/^-/, "").split(".");
  return `${negative ? "-" : ""}PHP ${BigInt(whole).toLocaleString("en-PH")}.${cents.padEnd(2, "0")}`;
}

export async function getDividendReport(year: number) {
  const posted = await getDividendRun(year);
  const workflow = await getDividendWorkflow(year);
  const draft = posted?.draft ?? await getDividendDraft(year);
  if (!draft) throw new MemberError(404, "Save the dividend allocation before printing the report.", "DIVIDEND_DRAFT_REQUIRED");
  const basis = posted?.basis ?? await getDividendBasis(year);
  const allocation = posted?.allocation ?? saveDividendAllocation(calculateDividendPreview(draft.values, basis));
  const members = new Map(basis.rows.map(row => [row.membershipId, row]));
  const credits = allocation.credits
    .map(credit => {
      const member = members.get(credit.membershipId);
      return {
        membershipId: credit.membershipId,
        name: member?.name ?? `Membership ${credit.membershipId}`,
        department: member?.department ?? null,
        averageSavings: member?.averageSavings ?? "0.00",
        netCashLoanInterest: member?.netCashLoanInterest ?? "0.00",
        savingsCredit: credit.savingsCredit,
        patronageRefund: credit.patronageRefund,
        total: credit.total,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
  return { year, workflow, draft, basis, allocation, credits, posted };
}

export type DividendReport = Awaited<ReturnType<typeof getDividendReport>>;

export function dividendDistributionPdf(report: DividendReport) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 13;
  const width = 210;
  const status = DIVIDEND_STATUS_LABEL[report.workflow.status] ?? report.workflow.status;
  let y = 18;

  doc.setFont("helvetica", "bold").setFontSize(14);
  doc.text("Cooperative Year-End Dividend Distribution", margin, y);
  y += 7;
  doc.setFont("helvetica", "normal").setFontSize(9);
  doc.text(`Year ${report.year}  ·  ${status}  ·  Generated ${manilaTime.format(new Date())} PHT`, margin, y);
  y += 5;
  doc.text(`Basis ${dateText(report.basis.from)} to ${dateText(report.basis.through)}${report.basis.provisional ? " (provisional)" : ""}`, margin, y);
  y += 5;
  if (report.posted) {
    doc.text(`Reference ${report.posted.reference}  ·  Posted ${timeText(report.posted.postedAt)} by ${report.posted.postedBy}`, margin, y);
  } else if (report.workflow.approval) {
    const approval = report.workflow.approval;
    const actor = approval.decidedByName ?? approval.submittedByName;
    const when = approval.decidedAt ?? approval.submittedAt;
    doc.text(`${status} by ${actor}  ·  ${timeText(when)}`, margin, y);
  }
  y += 7;

  doc.setFont("helvetica", "bold").setFontSize(10);
  doc.text("Allocation", margin, y);
  y += 2;
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: { font: "helvetica", fontSize: 8, cellPadding: 1.8, textColor: 20 },
    headStyles: { fillColor: [240, 242, 245], textColor: 20, fontStyle: "bold" },
    head: [["Item", "Amount"]],
    body: [
      ["Net operating surplus", reportMoney(report.allocation.netSurplus)],
      ["Reserve fund", reportMoney(report.allocation.reserve)],
      ["Education and training fund", reportMoney(report.allocation.education)],
      ["Distributable surplus", reportMoney(report.allocation.distributable)],
      ["Interest on savings allocated", reportMoney(report.allocation.savings.allocated)],
      ["Patronage refunds allocated", reportMoney(report.allocation.patronage.allocated)],
      ["Undivided surplus", reportMoney(report.allocation.undividedSurplus)],
    ],
    columnStyles: { 1: { halign: "right" } },
  });
  y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;

  doc.setFont("helvetica", "bold").setFontSize(10);
  doc.text("Member distribution", margin, y);
  y += 2;
  const body = report.credits.map(credit => [
    credit.name,
    credit.department ?? "—",
    reportMoney(credit.averageSavings),
    reportMoney(credit.netCashLoanInterest),
    reportMoney(credit.savingsCredit),
    reportMoney(credit.patronageRefund),
    reportMoney(credit.total),
  ]);
  const totals = report.credits.reduce(
    (sum, credit) => ({
      savings: sum.savings + amountToCents(credit.savingsCredit),
      patronage: sum.patronage + amountToCents(credit.patronageRefund),
      total: sum.total + amountToCents(credit.total),
    }),
    { savings: 0n, patronage: 0n, total: 0n },
  );
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, top: 15, bottom: 20 },
    theme: "grid",
    styles: { font: "helvetica", fontSize: 7.5, cellPadding: 1.5, overflow: "linebreak", textColor: 20 },
    headStyles: { fillColor: [240, 242, 245], textColor: 20, fontStyle: "bold" },
    footStyles: { fillColor: [248, 248, 248], textColor: 20, fontStyle: "bold" },
    head: [["Member", "Department", "Average savings", "Net interest", "Savings credit", "Patronage refund", "Total"]],
    body,
    foot: [[
      "Total", "", "", "",
      reportMoney(centsToAmount(totals.savings)),
      reportMoney(centsToAmount(totals.patronage)),
      reportMoney(centsToAmount(totals.total)),
    ]],
    columnStyles: {
      2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" },
      5: { halign: "right" }, 6: { halign: "right" },
    },
    showFoot: "lastPage",
    rowPageBreak: "avoid",
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page).setFont("helvetica", "normal").setFontSize(7);
    doc.text("Generated from the Cooperative year-end dividend workflow.", margin, 290);
    doc.text(`Page ${page} of ${pages}`, width - margin, 290, { align: "right" });
  }
  return Buffer.from(doc.output("arraybuffer"));
}
