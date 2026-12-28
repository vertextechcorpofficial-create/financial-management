import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { AgreementFailure } from "./directus";

const values = z.record(z.string(), z.unknown());
const STORAGE_MESSAGE = "Enter a number with up to 6 decimal places within the storage range.";

function validatedDraft(input: unknown) {
  const parsed = values.safeParse(input);
  if (!parsed.success) throw new AgreementFailure(400, "Check the highlighted fields.", { draft: "An agreement draft is required." });
  const d = parsed.data;
  const errors: Record<string, string> = {};

  const rawConsignee = d.consigneeId;
  const consigneeId = typeof rawConsignee === "number" ? rawConsignee
    : typeof rawConsignee === "string" && /^[1-9]\d*$/.test(rawConsignee.trim()) ? Number(rawConsignee.trim()) : null;
  if (consigneeId === null || !Number.isSafeInteger(consigneeId) || consigneeId < 1) errors.consigneeId = "Choose an Active consignee.";

  function date(key: "startDate" | "endDate", label: string) {
    const raw = d[key];
    const value = typeof raw === "string" ? raw.trim() : "";
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + "T00:00:00Z") : null;
    const year = Number(value.slice(0, 4));
    if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== value || year < 1000 || year > 9999) {
      errors[key] = "Enter " + (label === "start date" ? "a " : "an ") + label + " between years 1000 and 9999.";
      return null;
    }
    return value;
  }
  const startDate = date("startDate", "start date");
  const endDate = date("endDate", "end date");
  if (startDate && endDate && endDate <= startDate) errors.endDate = "The agreement end date must be after its start date.";

  const termsParsed = d.terms && typeof d.terms === "object" && !Array.isArray(d.terms)
    ? values.safeParse(d.terms) : null;
  if (!termsParsed?.success) errors.terms = "Complete all commercial terms.";
  const terms = termsParsed?.success ? termsParsed.data : {};

  function decimal(key: "commissionRate" | "exposureLimit" | "ewtRate" | "priceTolerance", limit: number, exposure = false) {
    const raw = terms[key];
    const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
    const tooLarge = exposure ? Math.abs(value) >= limit : Math.abs(value) > limit;
    if (!Number.isFinite(value) || tooLarge || Number(value.toFixed(6)) !== value) {
      errors["terms." + key] = STORAGE_MESSAGE;
      return null;
    }
    return value === 0 ? 0 : value;
  }
  function choice(key: "settlementFrequency" | "salesReportFrequency" | "shrinkageResponsibility" | "listingFeeSettlement", options: string[]) {
    const raw = terms[key];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!options.includes(value)) errors["terms." + key] = "Choose a listed option.";
    return value;
  }

  const commissionRate = decimal("commissionRate", 999.999999);
  if (commissionRate !== null && (commissionRate <= 0 || commissionRate > 60)) {
    errors["terms.commissionRate"] = "Commission must be greater than 0% and at most 60%.";
  }
  const rawDays = terms.paymentTermsDays;
  const paymentTermsDays = typeof rawDays === "number" && Number.isInteger(rawDays) ? rawDays : null;
  if (paymentTermsDays === null || paymentTermsDays < 0 || paymentTermsDays > 120) {
    errors["terms.paymentTermsDays"] = "Enter whole payment-term days from 0 to 120.";
  }
  const settlementFrequency = choice("settlementFrequency", ["WEEKLY", "SEMI_MONTHLY", "MONTHLY"]);
  const salesReportFrequency = choice("salesReportFrequency", ["WEEKLY", "BIWEEKLY", "MONTHLY"]);
  const exposureLimit = decimal("exposureLimit", 1e14, true);
  if (exposureLimit !== null && exposureLimit <= 0) errors["terms.exposureLimit"] = "Exposure limit must be greater than zero.";
  const shrinkageResponsibility = choice("shrinkageResponsibility", ["CONSIGNEE", "COMPANY"]);
  const ewtRate = decimal("ewtRate", 999.999999);
  if (ewtRate !== null && (ewtRate < 0 || ewtRate > 25)) errors["terms.ewtRate"] = "EWT rate must be between 0% and 25%.";
  const priceTolerance = decimal("priceTolerance", 999.999999);
  if (priceTolerance !== null && (priceTolerance < 0 || priceTolerance > 50)) errors["terms.priceTolerance"] = "Price tolerance must be between 0% and 50%.";
  const listingFeeSettlement = choice("listingFeeSettlement", ["OFFSET", "CASH"]);

  if (Object.keys(errors).length) throw new AgreementFailure(400, "Check the highlighted fields.", errors);
  const fields = {
    consignee_id: consigneeId, start_date: startDate, end_date: endDate,
    commission_rate: commissionRate, payment_terms_days: paymentTermsDays,
    settlement_frequency: settlementFrequency, sales_report_frequency: salesReportFrequency,
    exposure_limit: exposureLimit, shrinkage_responsibility: shrinkageResponsibility,
    ewt_rate: ewtRate, price_tolerance: priceTolerance, listing_fee_settlement: listingFeeSettlement,
  };
  return { data: d, fields };
}

export function agreementFields(input: unknown) {
  return validatedDraft(input).fields;
}

export function agreementCreationInput(input: unknown) {
  const { data: d, fields } = validatedDraft(input);
  if (typeof d.requestId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(d.requestId)) {
    throw new AgreementFailure(400, "Check the highlighted fields.", { requestId: "A valid creation request ID is required." });
  }
  return { requestId: d.requestId, fields };
}

export function verifyAgreementCreationRetry(payload: string | null, fields: ReturnType<typeof agreementCreationInput>["fields"]) {
  if (!payload || !isDeepStrictEqual(JSON.parse(payload), fields)) {
    throw new AgreementFailure(409, "This creation request was saved with different values. Reopen the saved agreement.");
  }
}
