import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { ConsigneeFailure } from "./directus";

const values = z.record(z.string(), z.unknown());
function validatedDraft(input: unknown) {
  const parsed = values.safeParse(input);
  if (!parsed.success) throw new ConsigneeFailure(400, "Invalid draft.");
  const d = parsed.data;
  const terms = values.safeParse(d.defaults ?? {});
  if (!terms.success) throw new ConsigneeFailure(400, "Invalid defaults.");
  const defaults = terms.data;
  const errors: Record<string, string> = {};
  function text(key: string, limit: number) {
    const value = d[key] ?? "";
    if (typeof value !== "string" || value.trim().length > limit) errors[key] = "Use at most " + limit + " characters.";
    return typeof value === "string" ? value.trim() || null : null;
  }
  function choice(key: string, options: string[]) {
    const field = key === "vatTreatment" ? key : "defaults." + key;
    const raw = (key === "vatTreatment" ? d : defaults)[key] ?? "";
    const value = typeof raw === "string" ? raw.trim() : null;
    if (value === null || (value && !options.includes(value))) errors[field] = "Choose a listed option.";
    return value || null;
  }
  function decimal(key: string, max: number, positive?: string) {
    const value = defaults[key];
    if (value == null) return null;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || (key === "exposureLimit" ? value >= max : value > max) ||
        Number(value.toFixed(6)) !== value) {
      const upper = key === "exposureLimit" ? "99999999999999.999999" : max;
      errors["defaults." + key] = "Use 0 to " + upper + " with at most 6 decimal places.";
      return null;
    }
    if (positive && !value) errors["defaults." + key] = positive + " must be greater than zero, or leave it blank.";
    return value;
  }
  const legal = text("legalName", 200);
  if (!legal) errors.legalName = "Enter the registered business name (up to 200 characters).";
  const trade = text("tradeName", 160);
  const tin = text("tin", 32)?.replace(/[- ]/g, "") ?? null;
  if (tin !== null && !/^\d{9}(\d{3})?$/.test(tin)) errors.tin = "Enter a 9- or 12-digit TIN.";
  const email = text("email", 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address.";
  const phone = text("phone", 40);
  if (phone && !/^\d{10,13}$/.test(phone.replace(/\D/g, ""))) errors.phone = "Enter a phone number with 10 to 13 digits.";
  const days = defaults.paymentTermsDays ?? null;
  if (days !== null && (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 120))
    errors["defaults.paymentTermsDays"] = "Use 0 to 120 whole days.";

  // Keep the Spring creation snapshot's field order for retries across the cutover.
  const fields = {
    legal_name: legal, trade_name: trade, display_name: (trade || legal || "").slice(0, 160), tin,
    vat_treatment: choice("vatTreatment", ["VAT", "NON_VAT"]), contact_person: text("contactPerson", 160),
    email, phone, address_line: text("addressLine", 255), city: text("city", 100),
    province: text("province", 100), postal_code: text("postalCode", 20),
    default_commission_rate: decimal("commissionRate", 60, "Commission"), default_payment_terms_days: days,
    default_settlement_frequency: choice("settlementFrequency", ["WEEKLY", "SEMI_MONTHLY", "MONTHLY"]),
    default_sales_report_frequency: choice("salesReportFrequency", ["WEEKLY", "BIWEEKLY", "MONTHLY"]),
    default_exposure_limit: decimal("exposureLimit", 1e14, "Exposure limit"),
    default_shrinkage_responsibility: choice("shrinkageResponsibility", ["CONSIGNEE", "COMPANY"]),
    default_ewt_rate: decimal("ewtRate", 25), default_price_tolerance: decimal("priceTolerance", 50),
    default_listing_fee_settlement: choice("listingFeeSettlement", ["OFFSET", "CASH"]),
  };
  if (Object.keys(errors).length) throw new ConsigneeFailure(400, "Check the highlighted fields.", errors);
  return { data: d, fields };
}

export function draftFields(input: unknown) {
  return validatedDraft(input).fields;
}

export function creationInput(input: unknown, replacesConsigneeId?: string) {
  const { data: d, fields } = validatedDraft(input);
  if (typeof d.requestId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(d.requestId))
    throw new ConsigneeFailure(400, "Check the highlighted fields.", { requestId: "A valid creation request ID is required." });
  return {
    requestId: d.requestId,
    fields: replacesConsigneeId ? { ...fields, replaces_consignee_id: replacesConsigneeId } : fields,
  };
}

export function verifyCreationRetry(payload: string | null, fields: ReturnType<typeof creationInput>["fields"]) {
  // Spring can serialize a decimal as 1E+1 where JavaScript writes 10.
  if (!payload || !isDeepStrictEqual(JSON.parse(payload), fields)) {
    throw new ConsigneeFailure(409, "This creation request was already saved with different values. Reopen the saved draft.");
  }
}
