export type CustomerStatus = "ACTIVE" | "INACTIVE";

export type CustomerType =
  | "CORPORATION"
  | "PARTNERSHIP"
  | "SOLE_PROPRIETORSHIP"
  | "INDIVIDUAL"
  | "GOVERNMENT_GOCC"
  | "NON_STOCK_NON_PROFIT"
  | "COOPERATIVE";

export type BirRegistrationType = "VAT_REGISTERED" | "NON_VAT";

export type VatTreatmentType = "VATABLE" | "ZERO_RATED" | "EXEMPT";

export type BillingType = "ONE_TIME" | "SUBSCRIPTION" | "BOTH";

export type PaymentTermCode =
  | "COD"
  | "NET_7"
  | "NET_15"
  | "NET_30"
  | "NET_45"
  | "NET_60";

export type DiscountMode = "NONE" | "PERCENT" | "FIXED";

export type DiscountApplicableDoc = "SALES" | "SERVICE" | "SUBSCRIPTION";

export type OverpaymentPolicy =
  | "RETAIN_CREDIT"
  | "REFUND"
  | "OTHER_INCOME"
  | "CASHIER_DECIDES";

export type InvoiceSoaDelivery = "EMAIL" | "PRINT" | "BOTH";

export type SubscriptionCycle =
  | "MONTHLY"
  | "QUARTERLY"
  | "SEMI_ANNUAL"
  | "ANNUAL";

export type SubscriptionStatus =
  | "Draft"
  | "Active"
  | "Past Due"
  | "Suspended"
  | "Cancelled";

export const CUSTOMER_TYPE_OPTIONS: Array<{ value: CustomerType; label: string }> = [
  { value: "CORPORATION", label: "Corporation" },
  { value: "PARTNERSHIP", label: "Partnership" },
  { value: "SOLE_PROPRIETORSHIP", label: "Sole Proprietorship" },
  { value: "INDIVIDUAL", label: "Individual (non-business)" },
  { value: "GOVERNMENT_GOCC", label: "Government Agency / GOCC" },
  { value: "NON_STOCK_NON_PROFIT", label: "Non-Stock Non-Profit" },
  { value: "COOPERATIVE", label: "Cooperative" },
];

export const BIR_REGISTRATION_OPTIONS: Array<{
  value: BirRegistrationType;
  label: string;
}> = [
  { value: "VAT_REGISTERED", label: "VAT-registered" },
  { value: "NON_VAT", label: "Non-VAT" },
];

export const VAT_TREATMENT_OPTIONS: Array<{
  value: VatTreatmentType;
  label: string;
}> = [
  { value: "VATABLE", label: "VATable (12%)" },
  { value: "ZERO_RATED", label: "Zero-rated (0%)" },
  { value: "EXEMPT", label: "VAT-Exempt" },
];

export const BILLING_TYPE_OPTIONS: Array<{ value: BillingType; label: string }> = [
  { value: "ONE_TIME", label: "One-time sales" },
  { value: "SUBSCRIPTION", label: "Subscription" },
  { value: "BOTH", label: "Both (one-time & subscription)" },
];

export const PAYMENT_TERM_OPTIONS: Array<{
  value: PaymentTermCode;
  label: string;
  days: number;
}> = [
  { value: "COD", label: "COD / Due on receipt", days: 0 },
  { value: "NET_7", label: "Net 7", days: 7 },
  { value: "NET_15", label: "Net 15", days: 15 },
  { value: "NET_30", label: "Net 30", days: 30 },
  { value: "NET_45", label: "Net 45", days: 45 },
  { value: "NET_60", label: "Net 60", days: 60 },
];

export const DISCOUNT_MODE_OPTIONS: Array<{ value: DiscountMode; label: string }> = [
  { value: "NONE", label: "No discount" },
  { value: "PERCENT", label: "Percentage per line item (%)" },
  { value: "FIXED", label: "Fixed amount per line item (₱)" },
];

export const DISCOUNT_APPLIES_OPTIONS: Array<{
  value: DiscountApplicableDoc;
  label: string;
}> = [
  { value: "SALES", label: "Sales invoices" },
  { value: "SERVICE", label: "Service invoices" },
  { value: "SUBSCRIPTION", label: "Subscription invoices" },
];

export const OVERPAYMENT_POLICY_OPTIONS: Array<{
  value: OverpaymentPolicy;
  label: string;
}> = [
  { value: "RETAIN_CREDIT", label: "Retain as customer credit" },
  { value: "REFUND", label: "Refund to customer" },
  { value: "OTHER_INCOME", label: "Recognize as other income" },
  { value: "CASHIER_DECIDES", label: "Cashier decides per receipt" },
];

export const INVOICE_DELIVERY_OPTIONS: Array<{
  value: InvoiceSoaDelivery;
  label: string;
}> = [
  { value: "EMAIL", label: "Email" },
  { value: "PRINT", label: "Print / Hardcopy" },
  { value: "BOTH", label: "Email & Print" },
];

export const SUBSCRIPTION_CYCLE_OPTIONS: Array<{
  value: SubscriptionCycle;
  label: string;
  months: number;
}> = [
  { value: "MONTHLY", label: "Monthly", months: 1 },
  { value: "QUARTERLY", label: "Quarterly", months: 3 },
  { value: "SEMI_ANNUAL", label: "Semi-Annual", months: 6 },
  { value: "ANNUAL", label: "Annual", months: 12 },
];

export const INDUSTRY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "Retail & Wholesale Trade", label: "Retail & Wholesale Trade" },
  { value: "Information Technology & SaaS", label: "Information Technology & SaaS" },
  { value: "Manufacturing & Distribution", label: "Manufacturing & Distribution" },
  { value: "Healthcare & Pharmaceuticals", label: "Healthcare & Pharmaceuticals" },
  { value: "Construction & Real Estate", label: "Construction & Real Estate" },
  { value: "Hospitality, Food & Beverage", label: "Hospitality, Food & Beverage" },
  { value: "Logistics & Transportation", label: "Logistics & Transportation" },
  { value: "Education & Training", label: "Education & Training" },
  { value: "Financial & Professional Services", label: "Financial & Professional Services" },
  { value: "Government & Public Sector", label: "Government & Public Sector" },
  { value: "Agriculture & Agribusiness", label: "Agriculture & Agribusiness" },
  { value: "Other", label: "Other" },
];

export const COMMON_RDO_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "001", label: "001 - Laoag City, Ilocos Norte" },
  { value: "002", label: "002 - Vigan City, Ilocos Sur" },
  { value: "003", label: "003 - San Fernando City, La Union" },
  { value: "004", label: "004 - Calasiao, West Pangasinan (Dagupan)" },
  { value: "005", label: "005 - Alaminos City, West Pangasinan" },
  { value: "006", label: "006 - Urdaneta City, East Pangasinan" },
  { value: "008", label: "008 - Baguio City" },
  { value: "021A", label: "021A - North Pampanga (Angeles City)" },
  { value: "021B", label: "021B - South Pampanga (San Fernando)" },
  { value: "024", label: "024 - Valenzuela City" },
  { value: "028", label: "028 - Novaliches, Quezon City" },
  { value: "038", label: "038 - North Quezon City" },
  { value: "039", label: "039 - South Quezon City" },
  { value: "040", label: "040 - Cubao, Quezon City" },
  { value: "041", label: "041 - Mandaluyong City" },
  { value: "043", label: "043 - Pasig City" },
  { value: "044", label: "044 - Taguig / Pateros" },
  { value: "047", label: "047 - East Makati" },
  { value: "048", label: "048 - West Makati" },
  { value: "049", label: "049 - North Makati" },
  { value: "050", label: "050 - South Makati" },
  { value: "051", label: "051 - Pasay City" },
  { value: "052", label: "052 - Parañaque City" },
  { value: "053B", label: "053B - Muntinlupa City" },
  { value: "054A", label: "054A - Trece Martires, East Cavite" },
  { value: "057", label: "057 - Biñan, West Laguna" },
  { value: "080", label: "080 - Mandaue City, Cebu" },
  { value: "081", label: "081 - Cebu City North" },
  { value: "082", label: "082 - Cebu City South" },
  { value: "113A", label: "113A - West Davao City" },
  { value: "113B", label: "113B - East Davao City" },
  { value: "121", label: "121 - Large Taxpayers Excise" },
  { value: "125", label: "125 - Large Taxpayers Regular" },
];

export interface PsgcAddressData {
  regionCode: string;
  regionName: string;
  provinceCode: string;
  provinceName: string;
  cityCode: string;
  cityName: string;
  brgyCode: string;
  brgyName: string;
  street: string;
  unitBuilding: string;
  zipCode: string;
  landmark: string;
}

export interface CustomerMasterlistRow {
  id: number;
  customerCode: string;
  registeredName: string;
  tradeName: string | null;
  customerType: CustomerType | null;
  status: CustomerStatus;
  billingType: BillingType | null;
  birRegistration: BirRegistrationType | null;
  tinFormatted: string | null;
  vatTreatment: VatTreatmentType | null;
  isWithholdingAgent: boolean;
  defaultAtc: string | null;
  paymentTerms: PaymentTermCode | null;
  paymentTermLabel: string | null;
  creditLimitCents: number | null;
  openArCents: number;
  overdueArCents: number;
  overdueInvoiceCount: number;
  hasOverdueInvoices: boolean;
  creditHold: boolean;
  accountOwnerId: number | null;
  accountOwnerName: string | null;
  apContactName: string | null;
  apContactEmail: string | null;
  apContactMobile: string | null;
  cityProvinceLabel: string | null;
  liveSubscriptionCount: number;
}

export interface CustomerMasterlistKpis {
  totalCustomers: number;
  activeCustomers: number;
  inactiveCustomers: number;
  withOverdueCount: number;
  withholdingAgentCount: number;
  totalOpenArCents: number;
}

export interface AccountOwnerOption {
  id: number;
  name: string;
  email?: string | null;
}

export interface AtcRateOption {
  code: string;
  ratePct: number;
  label: string;
}

export interface SubscriptionPlanOption {
  id: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number;
  isCustomPricing: boolean;
  allowedCycles: SubscriptionCycle[];
}

export interface CustomerMasterlistLookups {
  accountOwners: AccountOwnerOption[];
  atcOptions: AtcRateOption[];
  subscriptionPlans: SubscriptionPlanOption[];
}

export interface CustomerListFilters {
  search: string;
  status: "ALL" | CustomerStatus;
  billingType: "ALL" | BillingType;
  vatRegistration: "ALL" | BirRegistrationType;
  withOverdue: boolean;
  page: number;
  pageSize: number;
}

export interface CustomerMasterlistListResponse {
  rows: CustomerMasterlistRow[];
  kpis: CustomerMasterlistKpis;
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  lookups?: CustomerMasterlistLookups;
  businessDate: string;
}

export interface CustomerFieldDiff {
  field: string;
  label: string;
  oldValue: string | null;
  newValue: string | null;
}

export interface CustomerHistoryEntry {
  id: string;
  action:
    | "CREATED"
    | "UPDATED"
    | "DEACTIVATED"
    | "REACTIVATED"
    | "SUBSCRIPTION_DRAFT_CREATED";
  changes: CustomerFieldDiff[];
  reason: string | null;
  actorId: number | null;
  actorName: string;
  createdAt: string;
}

export interface CustomerProfileInvoice {
  invoiceId: number;
  invoiceNo: string;
  invoiceDate: string | null;
  dueDate: string | null;
  grossCents: number;
  netReceivableCents: number;
  paidCents: number;
  balanceCents: number;
  daysOverdue: number;
  status: string;
}

export interface CustomerProfileReceipt {
  id: number;
  receiptNo: string;
  collectionDate: string | null;
  paymentMode: string;
  amountCents: number;
  cwtCents: number;
  status: string;
}

export interface CustomerProfileCreditItem {
  id: string;
  documentNo: string;
  sourceType: "CREDIT_MEMO" | "SALES_RETURN";
  date: string | null;
  totalCents: number;
  unappliedCents: number;
  reason: string | null;
}

export interface CustomerProfileSubscription {
  id: string;
  subscriptionNo: string;
  planId: string;
  planName: string;
  billingCycle: SubscriptionCycle;
  startDate: string;
  amountCents: number;
  status: SubscriptionStatus;
}

export interface CustomerFullProfile {
  id: number;
  customerCode: string;
  status: CustomerStatus;
  creditHold: boolean;
  deactivationReason: string | null;
  deactivatedAt: string | null;

  // Step 1: Identity
  customerType: CustomerType | null;
  registeredName: string;
  tradeName: string | null;
  registrationNo: string | null;
  industry: string | null;
  lineOfBusiness: string | null;
  yearInBusiness: number | null;

  // Step 2: Address & Geotag
  registeredAddress: PsgcAddressData;
  googleMapsLink: string | null;
  latitude: number | null;
  longitude: number | null;
  billingSameAsRegistered: boolean;
  billingAddress: PsgcAddressData;

  // Step 3: Tax Profile
  birRegistration: BirRegistrationType | null;
  tinFormatted: string | null;
  tinBase: string | null;
  tinBranchCode: string | null;
  rdoCode: string | null;
  vatTreatment: VatTreatmentType | null;
  vatExemptionLegalBasis: string | null;
  vatCertificateValidUntil: string | null;
  isWithholdingAgent: boolean;
  defaultAtc: string | null;

  // Step 4: AP Contacts
  apContactName: string | null;
  apContactPosition: string | null;
  apContactEmail: string | null;
  apContactMobile: string | null;

  // Step 5: Billing & Payment
  billingType: BillingType | null;
  paymentTerms: PaymentTermCode | null;
  creditLimitCents: number | null;
  discountMode: DiscountMode | null;
  discountValueCentsOrBps: number | null;
  discountAppliesTo: DiscountApplicableDoc[];
  partialPaymentsAllowed: boolean;
  overpaymentPolicy: OverpaymentPolicy | null;
  smallOverpaymentThresholdCents: number | null;
  latePenaltyRateBps: number | null;
  returnedCheckChargeCents: number | null;
  invoiceSoaDelivery: InvoiceSoaDelivery | null;
  accountOwnerId: number | null;
  accountOwnerName: string | null;
  gracePeriodDays: number | null;
  autoApplyCredits: boolean;

  // Summary & Related Records
  openArCents: number;
  overdueArCents: number;
  unappliedCreditBalanceCents: number;
  invoices: CustomerProfileInvoice[];
  receipts: CustomerProfileReceipt[];
  creditItems: CustomerProfileCreditItem[];
  subscriptions: CustomerProfileSubscription[];
  history: CustomerHistoryEntry[];
}
