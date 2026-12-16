export interface BIR2307CustomerOption {
  id: string;
  name: string;
}

export interface BIR2307Summary {
  creditableTaxWithheld: number;
  certificateCount: number;
  verifiedAmount: number;
  verifiedCount: number;
  awaitingVerificationAmount: number;
  awaitingVerificationCount: number;
  invalidatedAmount: number;
  invalidatedCount: number;
}

export interface BIR2307QuarterPoint {
  quarter: string;
  label: string;
  amount: number;
}

export interface BIR2307AtcBreakdown {
  atc: string;
  rateLabel: string;
  amount: number;
}

export type CertificateStatus = "Received" | "Verified" | "Invalidated" | string;

export interface BIR2307ScheduleRow {
  id: string;
  quarter: string;
  quarterLabel: string;
  collectionNo: string;
  receiptDate: string;
  customerId: string;
  customerName: string;
  tin: string;
  atc: string;
  rateLabel: string;
  incomePayment: number;
  taxWithheld: number;
  referenceNo: string;
  certificateStatus: CertificateStatus;
  canVerify: boolean;
}

export interface BIR2307ScheduleData {
  summary: BIR2307Summary;
  byQuarter: BIR2307QuarterPoint[];
  byAtc: BIR2307AtcBreakdown[];
  rows: BIR2307ScheduleRow[];
  availableQuarters: string[];
  totalPostedTaxWithheld: number;
}
