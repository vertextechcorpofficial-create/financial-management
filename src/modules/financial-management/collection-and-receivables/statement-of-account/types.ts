export interface CustomerOption {
  id: string;
  name: string;
  tin?: string;
  address?: string;
  email?: string;
  terms?: string;
  vatStatus?: string;
  balanceDue?: number;
}

export interface StatementCustomerInfo {
  id: string;
  name: string;
  address: string;
  tin: string;
  vatStatus: string;
  terms: string;
  email: string;
}

export interface StatementSummary {
  receivableBalance: number;
  unappliedCredits: number;
  netAmountDue: number;
  paidLast90Days: number;
}

export interface StatementAging {
  current: number;
  days1To30: number;
  days31To60: number;
  days61To90: number;
  over90: number;
}

export interface StatementLedgerLine {
  id: string;
  date: string;
  documentNo: string;
  title: string;
  subtitle: string;
  charges: number | null;
  paymentsCredits: number | null;
  runningBalance: number;
}

export interface StatementOpenInvoice {
  id: string;
  documentNo: string;
  description: string;
  date: string;
  dueDate: string;
  amount: number;
  paid: number;
  balance: number;
}

export interface StatementSentRecord {
  id: string;
  sentAt: string;
  channel: string;
  to: string;
  cc?: string;
  subject?: string;
  message?: string;
  sentBy?: string;
  asOf?: string;
}

export interface StatementOfAccountData {
  asOf: string;
  asOfLabel: string;
  customer: StatementCustomerInfo;
  summary: StatementSummary;
  aging: StatementAging;
  lines: StatementLedgerLine[];
  openInvoices: StatementOpenInvoice[];
  statementsSent: StatementSentRecord[];
}

export interface BulkCandidate {
  customerId: string;
  customerName: string;
  email: string;
  balanceDue: number;
  openInvoicesCount?: number;
  tin?: string;
}

export type StatementSendChannel = "Email" | "Printed / courier";

export interface SendStatementPayload {
  customerId: string;
  channel: StatementSendChannel;
  to: string;
  cc: string;
  subject: string;
  message: string;
  asOf: string;
}

export interface SendBulkStatementPayload {
  customerIds: string[];
  subject: string;
  message: string;
}

export type PrintPaperSize = "letter" | "a4" | "legal" | "half-letter";

export interface StatementPrintTemplate {
  id: string;
  templateName: string;
  documentTitle: string;
  paperSize: PrintPaperSize;
  minTableRows: number;
  isDefault: boolean;
  companyName: string;
  companySubLines: string;
  showCustomerName: boolean;
  customerNameLabel: string;
  showTin: boolean;
  tinLabel: string;
  showAddress: boolean;
  addressLabel: string;
  showCustomerId: boolean;
  customerIdLabel: string;
  showTerms: boolean;
  termsLabel: string;
  descriptionColHeading: string;
  showInvoiceDateCol: boolean;
  invoiceDateColHeading: string;
  showDueDateCol: boolean;
  dueDateColHeading: string;
  showInvoiceAmountCol: boolean;
  invoiceAmountColHeading: string;
  showPaidCol: boolean;
  paidColHeading: string;
  showBalanceCol: boolean;
  balanceColHeading: string;
  showAgingSummary: boolean;
  acknowledgementLine: string;
  signatureLabel: string;
  bottomNote: string;
  printerAuthorityDetails: string;
}
