import type { CustomerFieldDiff, PsgcAddressData } from "../types";

export const TIN_FULL_REGEX = /^\d{3}-\d{3}-\d{3}-\d{5}$/;

/**
 * Formats user typing into `000-000-000-00000` (up to 14 digits).
 */
export function formatTinInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 14);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  if (digits.length <= 9) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}-${digits.slice(9)}`;
}

/**
 * Normalizes a 9-to-14 digit TIN string when blurring (pads 9–13 digit TINs to 5-digit branch code, e.g. 000 -> 00000).
 */
export function normalizeTinOnBlur(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (TIN_FULL_REGEX.test(trimmed)) return trimmed;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 9) {
    return formatTinInput(`${digits}00000`);
  }
  if (digits.length >= 12 && digits.length < 14) {
    const base = digits.slice(0, 9);
    const branch = digits.slice(9).padStart(5, "0");
    return formatTinInput(`${base}${branch}`);
  }
  return formatTinInput(trimmed);
}

export function parseTinParts(
  raw: string | null | undefined,
): { formatted: string; tinBase: string; branchCode: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!TIN_FULL_REGEX.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  return {
    formatted: trimmed,
    tinBase: digits.slice(0, 9),
    branchCode: digits.slice(9, 14),
  };
}

export function formatCentavosToPhp(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) {
    return "—";
  }
  return (cents / 100).toLocaleString("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function phpInputToCentavos(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim().replace(/,/g, "");
  if (!str) return null;
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function centavosToPhpInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return "";
  return (cents / 100).toFixed(2).replace(/\.00$/, "");
}

export function pctInputToBps(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str) return null;
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function bpsToPctInput(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "";
  return String(Number((bps / 100).toFixed(2)));
}

export function formatIsoDateDisplay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[2]}/${m[3]}/${m[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function formatDateTimeDisplay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function formatAddressLine(addr: Partial<PsgcAddressData> | null | undefined): string {
  if (!addr) return "—";
  const parts = [
    addr.unitBuilding,
    addr.street,
    addr.brgyName,
    addr.cityName,
    addr.provinceName,
    addr.regionName,
    addr.zipCode,
  ]
    .map((p) => (p || "").trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "—";
}

const FIELD_LABELS: Record<string, string> = {
  customerType: "Customer type",
  registeredName: "Registered name",
  tradeName: "Trade name",
  registrationNo: "Registration no.",
  industry: "Industry",
  lineOfBusiness: "Line of business",
  yearInBusiness: "Year in business",
  registeredAddress: "Registered address",
  billingSameAsRegistered: "Billing same as registered",
  billingAddress: "Billing address",
  googleMapsLink: "Google Maps link",
  latitude: "Latitude",
  longitude: "Longitude",
  birRegistration: "BIR registration",
  tinFormatted: "TIN",
  rdoCode: "RDO code",
  vatTreatment: "VAT treatment",
  vatExemptionLegalBasis: "VAT legal basis",
  vatCertificateValidUntil: "Certificate validity",
  isWithholdingAgent: "Withholding agent",
  defaultAtc: "Default ATC",
  apContactName: "AP contact name",
  apContactPosition: "AP contact position",
  apContactEmail: "AP contact email",
  apContactMobile: "AP contact mobile",
  billingType: "Billing type",
  paymentTerms: "Payment terms",
  creditLimitCents: "Credit limit",
  discountMode: "Discount type",
  discountValueCentsOrBps: "Discount value",
  discountAppliesTo: "Discount applies to",
  partialPaymentsAllowed: "Partial payments allowed",
  overpaymentPolicy: "Overpayment policy",
  smallOverpaymentThresholdCents: "Small-overpayment threshold",
  latePenaltyRateBps: "Late-payment penalty",
  returnedCheckChargeCents: "Returned-check charge",
  invoiceSoaDelivery: "Invoice & SOA delivery",
  accountOwnerId: "Account owner",
  gracePeriodDays: "Grace period (days)",
  autoApplyCredits: "Auto-apply credits",
  status: "Status",
};

function stringifyAuditVal(key: string, val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (
    (key === "creditLimitCents" ||
      key === "returnedCheckChargeCents" ||
      key === "smallOverpaymentThresholdCents") &&
    typeof val === "number"
  ) {
    return formatCentavosToPhp(val);
  }
  if (key === "latePenaltyRateBps" && typeof val === "number") {
    return `${(val / 100).toFixed(2)}% / month`;
  }
  if (Array.isArray(val)) return val.length ? val.join(", ") : null;
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

export function buildCustomerFieldDiffs(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): CustomerFieldDiff[] {
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));
  const diffs: CustomerFieldDiff[] = [];

  for (const key of keys) {
    const oldStr = stringifyAuditVal(key, before[key]);
    const newStr = stringifyAuditVal(key, after[key]);
    if (oldStr !== newStr) {
      diffs.push({
        field: key,
        label: FIELD_LABELS[key] || key,
        oldValue: oldStr,
        newValue: newStr,
      });
    }
  }
  return diffs;
}
