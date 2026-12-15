export type Role = "CSR" | "CASH" | "AR" | "FM" | "GM";
export interface Actor {
  id: string;
  name: string;
  role: Role;
  approvals: boolean;
}
export type VatClass = "VAT" | "ZERO" | "EXEMPT";
export type InvoiceKind =
  "SALES" | "SERVICE" | "SUBSCRIPTION" | "PRORATION" | "DM";
export type Cycle = 1 | 3 | 6 | 12;
export type Disposition = "CREDIT" | "REFUND" | "INCOME";
export type PaymentMode =
  | "Cash"
  | "Dated Check"
  | "Post-Dated Check"
  | "InstaPay"
  | "PESONet"
  | "Wire"
  | "Card"
  | "E-Wallet";
export type Account =
  | "1010"
  | "1020"
  | "1030"
  | "1100"
  | "1109"
  | "1150"
  | "2100"
  | "2200"
  | "2210"
  | "2220"
  | "4100"
  | "4110"
  | "4120"
  | "4190"
  | "4200"
  | "4210"
  | "4220"
  | "4230"
  | "6100"
  | "6200";
export interface Address {
  region: string;
  province: string;
  city: string;
  barangay: string;
  street: string;
  unit: string;
  zip: string;
  landmark: string;
  latitude?: number;
  longitude?: number;
}
export interface Discount {
  type: "NONE" | "PERCENT" | "FIXED";
  value: number;
  applies: InvoiceKind[];
}
export interface CustomerInput {
  name: string;
  tradeName: string;
  customerType: string;
  registrationNo: string;
  industry: string;
  businessLine: string;
  yearStarted?: number;
  address: Address;
  billingSame: boolean;
  billingAddress: Address;
  tin: string;
  birRegistration: "VAT" | "NONVAT" | "";
  vat: VatClass;
  legalBasis: string;
  certificateUntil: string;
  rdo: string;
  withholdingAgent: boolean;
  atc: string;
  contactName: string;
  contactPosition: string;
  email: string;
  mobile: string;
  billingTypes: ("ONE_TIME" | "SUBSCRIPTION")[];
  terms: number | null;
  creditLimit: number | null;
  discount: Discount | null;
  partial: boolean;
  overpayment: Disposition | "ASK" | null;
  smallOverpayment: number | null;
  penaltyBps: number | null;
  bounceFee: number | null;
  grace: number | null;
  autoApply: boolean;
  invoiceDelivery: string;
  soaDelivery: string;
  owner: string;
}
export interface Customer extends CustomerInput {
  id: string;
  status: "Active" | "Inactive";
  hold: boolean;
}
export interface PlanInput {
  name: string;
  description: string;
  monthlyPrice: number | null;
  cycles: Cycle[];
}
export interface Plan extends PlanInput {
  id: string;
  status: "Active" | "Inactive";
}
export interface SubscriptionInput {
  customerId: string;
  planId: string;
  cycle: Cycle;
  start: string;
  rate: number;
  pricingNote: string;
}
export interface Termination {
  date: string;
  notice: string;
  type: string;
  reason: string;
  treatment: "CREDIT" | "REFUND" | "FORFEIT";
  fee: number;
}
export interface Subscription extends SubscriptionInput {
  id: string;
  standard: number | null;
  status: "Draft" | "Active" | "Past Due" | "Suspended" | "Cancelled";
  nextBill: string;
  cycleIndex: number;
  currentFrom: string;
  currentTo: string;
  termination?: Termination;
}
export interface Item {
  id: string;
  name: string;
  kind: "GOODS" | "SERVICE";
  unit: string;
  price: number;
  active: boolean;
}
export interface InvoiceLineInput {
  itemId?: string;
  description: string;
  kind: "GOODS" | "SERVICE";
  unit: string;
  quantity: number;
  price: number;
  discount?: { type: "NONE" | "PERCENT" | "FIXED"; value: number };
}
export interface InvoiceLine extends InvoiceLineInput {
  gross: number;
  discountAmount: number;
  total: number;
}
export interface InvoiceInput {
  customerId: string;
  kind: InvoiceKind;
  date: string;
  due: string;
  lines: InvoiceLineInput[];
  timing: "RENDERED" | "OVER_TIME";
  from: string;
  to: string;
  serviceType: string;
  reference: string;
  renderedBy: string;
  deliveryReceipt: string;
  notes: string;
}
export interface Invoice extends Omit<InvoiceInput, "lines"> {
  id: string;
  no: string;
  lines: InvoiceLine[];
  vatClass: VatClass;
  gross: number;
  discountAmount: number;
  base: number;
  vat: number;
  total: number;
  goodsBase: number;
  deferredBase: number;
  recognized: number;
  deferredCredits: number;
  recognizedThrough: string;
  paid: number;
  penalty: number;
  penaltyPaid: number;
  writtenOff: number;
  lastPenalty: string;
  status:
    "Draft" | "Void" | "Unpaid" | "Partially Paid" | "Paid" | "Written Off";
  subscriptionId?: string;
  revenueAccount?: Account;
  booklet?: "SI" | "SV";
  manualNo?: string;
  manualDate?: string;
  buyerTinMissing: boolean;
  revision: number;
}
export interface JournalLine {
  account: Account;
  debit: number;
  credit: number;
  customerId?: string;
  invoiceId?: string;
  penalty?: boolean;
}
export interface Journal {
  id: string;
  date: string;
  source: string;
  documentId: string;
  description: string;
  lines: JournalLine[];
  actorId: string;
  timestamp: string;
}
export interface Allocation {
  invoiceId: string;
  amount: number;
}
export interface Settlement {
  invoiceId: string;
  principal: number;
  penalty: number;
  absorbed: number;
}
export interface CollectionInput {
  customerId: string;
  date: string;
  collector: string;
  receiptNo: string;
  mode: PaymentMode;
  cash: number;
  cwt: number;
  credit: number;
  reference: string;
  bank: string;
  checkDate: string;
  certificate: string;
  atc: string;
  items: Allocation[];
  shortage?: {
    amount: number;
    reason: string;
    remarks: string;
    treatment: "OPEN" | "ABSORB";
  };
  excess?: { amount: number; disposition: Disposition };
}
export interface CollectionDraft extends CollectionInput {
  id: string;
  status: "Draft" | "Deleted" | "Posted";
  revision: number;
}
export interface Receipt extends CollectionInput {
  id: string;
  draftId: string;
  status: "Posted" | "Void Pending" | "Voided" | "Dishonored";
  settlements: Settlement[];
  journalIds: string[];
  reversalJournalIds: string[];
  refundId?: string;
}
export interface Shortage {
  id: string;
  receiptId: string;
  invoiceId: string;
  amount: number;
  remaining: number;
  absorbed: number;
  reason: string;
  date: string;
  status: "Open" | "Settled" | "Cancelled";
}
export type MemoCategory =
  | "Billing correction"
  | "SLA credit"
  | "Mid-cycle downgrade"
  | "Pricing adjustment"
  | "Returned goods"
  | "Additional goods or services"
  | "Reimbursable charges"
  | "Late-payment penalty"
  | "Returned check charges"
  | "Early termination fee"
  | "Cancellation proration";
export interface MemoInput {
  customerId: string;
  invoiceId: string;
  kind: "CM" | "DM";
  category: MemoCategory;
  amount: number;
  reason: string;
  due: string;
}
export interface Memo extends MemoInput {
  id: string;
  no: string;
  status: "Pending" | "Approved" | "Rejected";
  refundAfter?: boolean;
}
export interface Refund {
  id: string;
  customerId: string;
  amount: number;
  type: "REFUND" | "INCOME";
  reason: string;
  date: string;
  status:
    | "Pending"
    | "Approved"
    | "Released"
    | "Recognized"
    | "Declined"
    | "Cancelled";
  receiptId?: string;
  method?: string;
  reference?: string;
}
export type ApprovalKind =
  | "INVOICE"
  | "SUBSCRIPTION"
  | "OVERRIDE"
  | "MEMO"
  | "VOID_RECEIPT"
  | "REFUND"
  | "WRITE_OFF";
export interface Approval {
  id: string;
  kind: ApprovalKind;
  recordId: string;
  customerId: string;
  amount: number;
  reason: string;
  date: string;
  requestedBy: string;
  role: "AR" | "FM" | "GM";
  status: "Pending" | "Approved" | "Rejected";
  revision?: number;
  reviewedBy?: string;
}
export interface FollowUpInput {
  customerId: string;
  invoiceIds: string[];
  date: string;
  channel: string;
  contact: string;
  outcome: string;
  notes: string;
  promisedAmount: number;
  promisedDate: string;
  nextDate: string;
}
export interface FollowUp extends FollowUpInput {
  id: string;
}
export interface AuditEvent {
  id: string;
  recordId: string;
  action: string;
  before: unknown;
  after: unknown;
  actorId: string;
  actorName: string;
  timestamp: string;
  businessDate: string;
}
export interface PrintTemplate {
  id: string;
  kind: "INVOICE" | "RECEIPT" | "SOA" | "CM" | "DM";
  name: string;
  title: string;
  company: string;
  address: string;
  tin: string;
  footer: string;
  paper: "letter" | "half-letter";
}
export interface ARState {
  version: 1;
  revision: number;
  businessDate: string;
  sequence: Record<string, number>;
  customers: Customer[];
  plans: Plan[];
  items: Item[];
  subscriptions: Subscription[];
  invoices: Invoice[];
  drafts: CollectionDraft[];
  receipts: Receipt[];
  shortages: Shortage[];
  memos: Memo[];
  refunds: Refund[];
  approvals: Approval[];
  followUps: FollowUp[];
  journals: Journal[];
  audit: AuditEvent[];
  periods: Record<string, "Closed" | "Open">;
  eclReviews: {
    month: string;
    date: string;
    required: number;
    fingerprint: string;
  }[];
  eclRates: [number, number, number, number, number];
  templates: PrintTemplate[];
  outbox: {
    id: string;
    kind: "GL" | "DEPOSIT" | "CHECK_CLEARING" | "REVERSAL";
    recordId: string;
    status: "Not Integrated";
  }[];
}
