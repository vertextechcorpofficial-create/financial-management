import type { PrintPaperSize, StatementPrintTemplate } from "../types";

export function formatPeso(value: number | null | undefined): string {
  const num = Number.isFinite(Number(value)) ? Number(value) : 0;
  return `₱${num.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatAmount(value: number | null | undefined): string {
  const num = Number.isFinite(Number(value)) ? Number(value) : 0;
  return num.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatDateMMDDYYYY(raw: string | null | undefined): string {
  if (!raw) return "—";
  const trimmed = raw.trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) return trimmed;
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[2]}/${isoMatch[3]}/${isoMatch[1]}`;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${mm}/${dd}/${yyyy}`;
}

export function getPaperSizeLabel(size: PrintPaperSize): string {
  switch (size) {
    case "a4":
      return "A4 (210 × 297 mm)";
    case "legal":
      return "Legal (8.5 × 14 in)";
    case "half-letter":
      return "Half-letter (8.5 × 5.5 in)";
    case "letter":
    default:
      return "Letter (8.5 × 11 in)";
  }
}

export function getDefaultStatementTemplate(): StatementPrintTemplate {
  return {
    id: "default-soa",
    templateName: "Statement of Account",
    documentTitle: "STATEMENT OF ACCOUNT",
    paperSize: "letter",
    minTableRows: 0,
    isDefault: true,
    companyName: "VERTEX TECHNOLOGIES CORPORATION",
    companySubLines:
      "VAT REG.TIN: 611-045-275-00000\nGonzales St. Bonuan Boquig, Dagupan City, Pangasinan",
    showCustomerName: true,
    customerNameLabel: "Customer:",
    showTin: true,
    tinLabel: "TIN:",
    showAddress: true,
    addressLabel: "Address:",
    showCustomerId: true,
    customerIdLabel: "Account No.:",
    showTerms: true,
    termsLabel: "Terms:",
    descriptionColHeading: "Invoice / Description",
    showInvoiceDateCol: true,
    invoiceDateColHeading: "DATE",
    showDueDateCol: true,
    dueDateColHeading: "DUE DATE",
    showInvoiceAmountCol: true,
    invoiceAmountColHeading: "AMOUNT",
    showPaidCol: true,
    paidColHeading: "PAID",
    showBalanceCol: true,
    balanceColHeading: "BALANCE",
    showAgingSummary: true,
    acknowledgementLine:
      "Please settle on or before the due dates. Kindly disregard this statement if payment has been made.",
    signatureLabel: "Prepared by",
    bottomNote: "",
    printerAuthorityDetails: "",
  };
}

const TEMPLATES_STORAGE_KEY = "fm_soa_print_templates_v1";

export function loadStoredTemplates(): StatementPrintTemplate[] {
  if (typeof window === "undefined") {
    return [getDefaultStatementTemplate()];
  }
  try {
    const raw = window.localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return [getDefaultStatementTemplate()];
    const parsed = JSON.parse(raw) as StatementPrintTemplate[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [getDefaultStatementTemplate()];
    }
    return parsed;
  } catch {
    return [getDefaultStatementTemplate()];
  }
}

export function saveStoredTemplates(templates: StatementPrintTemplate[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      TEMPLATES_STORAGE_KEY,
      JSON.stringify(templates),
    );
  } catch {
    // ignore storage quota issues
  }
}
