import { jsPDF } from "jspdf";
import { cooperativeDirectus } from "@/modules/financial-management/cooperative/server/directus";
import { numberToWords } from "@/modules/financial-management/treasury/disbursement/utils/disbursement-utils";

export type CooperativeReceiptParticular = {
  label: string;
  amount: string;
};

export type CooperativeReceiptData = {
  orNo: string;
  memberName: string;
  memberNo?: string | null;
  referenceLabel: string;
  reference: string;
  receiptDate: string;
  postingDate: string;
  journalNo: string;
  channel: string;
  receivedBy?: string | null;
  externalReference?: string | null;
  particulars: CooperativeReceiptParticular[];
  total: string;
  reversed?: boolean;
};

type CompanyHeader = {
  name: string;
  address: string | null;
  tin: string | null;
  registration: string | null;
};

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const MARGIN = 15;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const AMOUNT_COLUMN_WIDTH = 48;
const BODY_SIZE = 9;

const amountFormat = new Intl.NumberFormat("en-PH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  month: "2-digit",
  day: "2-digit",
  year: "numeric",
});

const timestampFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  month: "2-digit",
  day: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

function formatAmount(value: string | number | null | undefined) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? amountFormat.format(number) : "0.00";
}

function formatDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T00:00:00+08:00`);
  return Number.isNaN(date.valueOf()) ? value : dateFormat.format(date);
}

function formatTimestamp() {
  return `${timestampFormat.format(new Date()).replace(",", "")} PHT`;
}

function textValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

async function readCompanyHeader(): Promise<CompanyHeader | null> {
  try {
    const query = new URLSearchParams({
      "filter[company_id][_eq]": "1",
      fields: [
        "company_name", "company_address", "company_brgy", "company_city", "company_province",
        "company_zipCode", "company_tin", "company_registrationNumber",
      ].join(","),
      limit: "1",
    });
    const response = await cooperativeDirectus(`/items/company?${query}`);
    const payload = await response.json() as { data?: Array<Record<string, unknown>> };
    const row = payload.data?.[0];
    if (!row) return null;
    const name = textValue(row.company_name);
    const address = [
      textValue(row.company_address), textValue(row.company_brgy), textValue(row.company_city),
      textValue(row.company_province), textValue(row.company_zipCode),
    ].filter((value): value is string => Boolean(value)).join(", ");
    if (!name && !address) return null;
    return {
      name: name ?? "Employee Cooperative",
      address: address || null,
      tin: textValue(row.company_tin),
      registration: textValue(row.company_registrationNumber),
    };
  } catch {
    return null;
  }
}

function drawPeso(pdf: jsPDF, x: number, baselineY: number, fontSize: number) {
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(fontSize);
  pdf.text("P", x, baselineY);
  const width = pdf.getTextWidth("P");
  const height = fontSize * 0.352778;
  pdf.setLineWidth(0.22);
  for (const offset of [0.55, 0.40]) {
    pdf.line(x, baselineY - height * offset, x + width * 0.82, baselineY - height * offset);
  }
}

function drawAmount(pdf: jsPDF, value: string, rightX: number, baselineY: number, fontSize: number, bold: boolean) {
  const amount = formatAmount(value);
  pdf.setFont("helvetica", bold ? "bold" : "normal");
  pdf.setFontSize(fontSize);
  const amountWidth = pdf.getTextWidth(amount);
  const symbolWidth = pdf.getTextWidth("P");
  pdf.text(amount, rightX, baselineY, { align: "right" });
  drawPeso(pdf, rightX - amountWidth - symbolWidth, baselineY, fontSize);
}

function drawHeader(pdf: jsPDF, receipt: CooperativeReceiptData, company: CompanyHeader | null) {
  pdf.setTextColor(0);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(16);
  pdf.text("EMPLOYEE COOPERATIVE", MARGIN, 20);

  let leftY = 25;
  if (company) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    const legal = [
      company.tin ? `TIN ${company.tin}` : "",
      company.registration ? `Reg. No. ${company.registration}` : "",
    ].filter(Boolean).join("  |  ");
    for (const value of [company.name, company.address, legal].filter((value): value is string => Boolean(value))) {
      const lines = pdf.splitTextToSize(value, 100) as string[];
      pdf.text(lines, MARGIN, leftY);
      leftY += lines.length * 3.6;
    }
  }

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(14);
  pdf.text("OFFICIAL RECEIPT", PAGE_WIDTH - MARGIN, 20, { align: "right" });

  let rightY = 26;
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(8);
  for (const [label, value] of [
    ["OR No.", receipt.orNo],
    ["Receipt Date", formatDate(receipt.receiptDate)],
    ["Posting Date", formatDate(receipt.postingDate)],
    ["Journal Ref", receipt.journalNo],
  ]) {
    pdf.text(`${label}: ${value}`, PAGE_WIDTH - MARGIN, rightY, { align: "right" });
    rightY += 4;
  }

  let lineY = Math.max(leftY, rightY) + 2;
  pdf.setDrawColor(0);
  pdf.setLineWidth(0.4);
  pdf.line(MARGIN, lineY, PAGE_WIDTH - MARGIN, lineY);

  if (receipt.reversed) {
    const bannerX = PAGE_WIDTH - MARGIN - 48;
    pdf.setFillColor(235, 235, 235);
    pdf.rect(bannerX, lineY + 3, 48, 7, "F");
    pdf.setLineWidth(0.2);
    pdf.rect(bannerX, lineY + 3, 48, 7, "S");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.text("REVERSED", bannerX + 24, lineY + 7.5, { align: "center" });
    lineY += 12;
  }
  return lineY;
}

function drawDetails(pdf: jsPDF, receipt: CooperativeReceiptData, startY: number) {
  const labelWidth = 40;
  const rows: Array<[string, string]> = [
    ["Member", receipt.memberNo ? `${receipt.memberName} (${receipt.memberNo})` : receipt.memberName],
    [receipt.referenceLabel, receipt.reference],
    ["Payment Channel", receipt.channel],
    ...(receipt.externalReference ? [["Reference", receipt.externalReference]] as Array<[string, string]> : []),
  ];
  let y = startY;
  pdf.setDrawColor(0);
  pdf.setLineWidth(0.2);
  for (const [label, value] of rows) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(BODY_SIZE);
    const lines = pdf.splitTextToSize(value, CONTENT_WIDTH - labelWidth - 4) as string[];
    const height = Math.max(7, 4 + lines.length * 4);
    pdf.rect(MARGIN, y, CONTENT_WIDTH, height);
    pdf.line(MARGIN + labelWidth, y, MARGIN + labelWidth, y + height);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.text(label, MARGIN + 2, y + 4.5);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(BODY_SIZE);
    pdf.text(lines, MARGIN + labelWidth + 2, y + 4.5);
    y += height;
  }
  return y;
}

function drawBreakdown(pdf: jsPDF, receipt: CooperativeReceiptData, startY: number) {
  const left = MARGIN;
  const right = PAGE_WIDTH - MARGIN;
  const divider = right - AMOUNT_COLUMN_WIDTH;
  let y = startY;

  pdf.setDrawColor(0);
  pdf.setLineWidth(0.2);
  pdf.setFillColor(240, 240, 240);
  pdf.rect(left, y, CONTENT_WIDTH, 8, "F");
  pdf.rect(left, y, CONTENT_WIDTH, 8, "S");
  pdf.line(divider, y, divider, y + 8);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  pdf.text("PARTICULARS", left + 2, y + 5.5);
  pdf.text("AMOUNT", right - 2, y + 5.5, { align: "right" });
  y += 8;

  for (const row of receipt.particulars) {
    const lines = pdf.splitTextToSize(row.label, divider - left - 4) as string[];
    const height = Math.max(8, 4 + lines.length * 4);
    pdf.rect(left, y, CONTENT_WIDTH, height);
    pdf.line(divider, y, divider, y + height);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(BODY_SIZE);
    pdf.text(lines, left + 2, y + 5);
    drawAmount(pdf, row.amount, right - 2, y + 5, BODY_SIZE, false);
    y += height;
  }

  pdf.setFillColor(232, 232, 232);
  pdf.rect(left, y, CONTENT_WIDTH, 9, "F");
  pdf.setLineWidth(0.3);
  pdf.rect(left, y, CONTENT_WIDTH, 9, "S");
  pdf.line(divider, y, divider, y + 9);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(BODY_SIZE);
  pdf.text("TOTAL RECEIVED", left + 2, y + 6);
  drawAmount(pdf, receipt.total, right - 2, y + 6, BODY_SIZE, true);
  return y + 9;
}

function drawAmountInWords(pdf: jsPDF, receipt: CooperativeReceiptData, startY: number) {
  const words = numberToWords(Number(receipt.total)).toUpperCase();
  const lines = pdf.splitTextToSize(words, CONTENT_WIDTH - 42) as string[];
  pdf.setDrawColor(0);
  pdf.setLineWidth(0.2);
  pdf.rect(MARGIN, startY, CONTENT_WIDTH, Math.max(12, 7 + lines.length * 4));
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  pdf.text("AMOUNT IN WORDS", MARGIN + 2, startY + 5);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(BODY_SIZE);
  pdf.text(lines, MARGIN + 40, startY + 5);
}

function drawSignatures(pdf: jsPDF, receipt: CooperativeReceiptData) {
  const y = 245;
  pdf.setDrawColor(0);
  pdf.setLineWidth(0.2);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(8);

  pdf.text("Received by:", MARGIN, y);
  pdf.line(MARGIN, y + 10, 92, y + 10);
  pdf.text(receipt.receivedBy || "Cashier / Treasurer", MARGIN, y + 14);

  pdf.text("Payor / Member:", 110, y);
  pdf.line(110, y + 10, PAGE_WIDTH - MARGIN, y + 10);
  pdf.text(receipt.memberName, 110, y + 14);

  pdf.setFontSize(7);
  pdf.text("Signature over Printed Name / Date", MARGIN, y + 19);
  pdf.text("Signature over Printed Name / Date", 110, y + 19);

  pdf.setFontSize(7);
  pdf.text(`Generated: ${formatTimestamp()}`, MARGIN, PAGE_HEIGHT - 12);
}

export async function cooperativeReceiptPdf(receipt: CooperativeReceiptData): Promise<Response> {
  const company = await readCompanyHeader();
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  pdf.setProperties({ title: `Cooperative Official Receipt ${receipt.orNo}` });

  let y = drawHeader(pdf, receipt, company);
  y = drawDetails(pdf, receipt, y + 6);
  y = drawBreakdown(pdf, receipt, y + 6);
  drawAmountInWords(pdf, receipt, y + 6);
  drawSignatures(pdf, receipt);

  return new Response(pdf.output("arraybuffer"), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${receipt.orNo.replace(/[^a-zA-Z0-9-]/g, "")}.pdf"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
