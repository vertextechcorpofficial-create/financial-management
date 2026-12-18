import { z } from "zod";
import { ShipmentFailure, query } from "./directus";

const text = z.string().nullable();
const int = z.coerce.number().int();
const dec = z.union([z.string(), z.number()]).nullable().transform(value => value === null ? null : String(value));

export type ShipmentAgreement = {
  id: number; reference: string | null; consigneeId: number; consigneeCode: string | null; consigneeName: string | null;
  startDate: string; endDate: string; exposureLimit: string | null;
};
export type ShipmentProduct = {
  id: number; code: string | null; name: string | null; unitId: number | null; unitName: string | null; multiplier: string | null;
};
export type ValidatedShipmentLine = {
  lineNo: number; productId: number | null; product: ShipmentProduct | null; quantity: string | null; quantityNumber: number | null;
};
export type ValidatedShipmentDraft = {
  version: number | null; agreement: ShipmentAgreement | null; documentDate: string | null;
  deliveryReference: string | null; lines: ValidatedShipmentLine[]; payload: string;
};

const agreementShape = {
  agreement_id: int, agreement_reference: text, status: z.string(), start_date: text, end_date: text, exposure_limit: dec,
  consignee_id: z.object({ consignee_id: int, consignee_code: text, display_name: text, status: z.string() }).nullable(),
};
const productShape = {
  product_id: int, product_code: text, product_name: text,
  unit_of_measurement: z.object({ unit_id: int, unit_name: text }).nullable(), unit_of_measurement_count: dec,
};

export function manilaToday() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

export function shipmentTimestamp(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 19);
}

export function trimReference(value: string | null | undefined) {
  if (value === null || value === undefined || !value.trim()) return null;
  return value.trim();
}

export async function loadShipmentAgreement(id: number): Promise<ShipmentAgreement> {
  const { items: [row] } = await query("consignment_agreement", agreementShape, { agreement_id: { _eq: id } }, {
    fields: "agreement_id,agreement_reference,status,start_date,end_date,exposure_limit,consignee_id.consignee_id,consignee_id.consignee_code,consignee_id.display_name,consignee_id.status",
  });
  if (!row || row.status !== "ACTIVE" || !row.consignee_id || row.consignee_id.status !== "ACTIVE") {
    throw new ShipmentFailure(400, "Check the shipment fields.", { agreementId: "Choose an Active agreement with an Active consignee." });
  }
  return {
    id: row.agreement_id, reference: row.agreement_reference, consigneeId: row.consignee_id.consignee_id,
    consigneeCode: row.consignee_id.consignee_code, consigneeName: row.consignee_id.display_name,
    startDate: row.start_date ?? "0001-01-01", endDate: row.end_date ?? "9999-12-31", exposureLimit: row.exposure_limit,
  };
}

export async function loadShipmentProduct(id: number): Promise<ShipmentProduct> {
  const { items: [row] } = await query("products", productShape, { product_id: { _eq: id }, isActive: { _eq: true } }, {
    fields: "product_id,product_code,product_name,unit_of_measurement.unit_id,unit_of_measurement.unit_name,unit_of_measurement_count",
  });
  if (!row) throw new ShipmentFailure(400, "Check the shipment fields.", { lines: "Product " + id + " is missing or inactive." });
  return {
    id: row.product_id, code: row.product_code, name: row.product_name,
    unitId: row.unit_of_measurement?.unit_id ?? null, unitName: row.unit_of_measurement?.unit_name ?? null,
    multiplier: row.unit_of_measurement_count,
  };
}

export async function loadClosedThroughDate() {
  const { items: [row] } = await query("consignment_policy_settings", { closed_through_date: text }, { policy_id: { _eq: 1 } });
  return row?.closed_through_date ?? null;
}

function parseId(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^[1-9]\d*$/.test(value.trim()) && Number.isSafeInteger(Number(value.trim()))) return Number(value.trim());
  return NaN;
}

function parseDateValue(value: unknown) {
  if (value === null || value === undefined || value === "") return { value: null, invalid: false };
  if (typeof value !== "string") return { value: null, invalid: true };
  const input = value.trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(input) ? new Date(input + "T00:00:00Z") : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== input) return { value: null, invalid: true };
  return { value: input, invalid: false };
}

function parseQuantity(value: unknown) {
  if (value === null || value === undefined || value === "") return { stored: null, number: null, invalid: false };
  const input = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d+(?:\.\d+)?$/.test(input)) return { stored: null, number: null, invalid: true };
  const [whole, fraction = ""] = input.split(".");
  const digits = whole.replace(/^0+(?=\d)/, "");
  const numeric = Number(input);
  if (digits.length > 14 || fraction.length > 6 || !Number.isFinite(numeric) || numeric <= 0) {
    return { stored: null, number: null, invalid: true };
  }
  return { stored: input, number: numeric, invalid: false };
}

export async function validateShipmentDraft(input: unknown, complete: boolean): Promise<ValidatedShipmentDraft> {
  const parsed = z.record(z.string(), z.unknown()).safeParse(input);
  if (!parsed.success) throw new ShipmentFailure(400, "Check the shipment fields.", { shipment: "Shipment fields are required." });
  const raw = parsed.data as Record<string, unknown>;
  const errors: Record<string, string> = {};

  const agreementId = parseId(raw.agreementId);
  let agreement: ShipmentAgreement | null = null;
  if (Number.isNaN(agreementId)) throw new ShipmentFailure(400, "Check the shipment fields.", { agreementId: "Choose an Active agreement with an Active consignee." });
  if (agreementId !== null) agreement = await loadShipmentAgreement(agreementId);
  if (complete && agreement === null) errors.agreementId = "An Active agreement is required.";

  const rawDate = raw.documentDate;
  const documentDate = parseDateValue(rawDate);
  if (documentDate.invalid) errors.documentDate = "Enter a valid document date.";
  else if (documentDate.value === null) {
    if (complete) errors.documentDate = "Document date is required.";
  } else {
    if (documentDate.value > manilaToday()) errors.documentDate = "Document date cannot be in the future.";
    if (agreement && (documentDate.value < agreement.startDate || documentDate.value > agreement.endDate)) {
      errors.documentDate = "Document date must be within the agreement term.";
    }
    const closedThrough = await loadClosedThroughDate();
    if (closedThrough && documentDate.value <= closedThrough) errors.documentDate = "This accounting period is closed.";
  }

  const rawReference = raw.deliveryReference;
  const referenceString = typeof rawReference === "string" ? rawReference : null;
  const reference = trimReference(referenceString);
  if (referenceString && referenceString.trim().length > 120) {
    errors.deliveryReference = "Delivery reference must be at most 120 characters.";
  }
  if (complete && !reference) errors.deliveryReference = "Delivery reference is required.";

  if (raw.lines !== undefined && raw.lines !== null && !Array.isArray(raw.lines)) {
    throw new ShipmentFailure(400, "Check the shipment fields.", { lines: "Invalid shipment lines." });
  }
  const inputs = Array.isArray(raw.lines) ? raw.lines : [];
  if (inputs.length > 200) throw new ShipmentFailure(400, "Check the shipment fields.", { lines: "A shipment may contain at most 200 lines." });

  const lines: ValidatedShipmentLine[] = [];
  const payloadLines: { productId: number | null; quantity: number | null }[] = [];
  for (let index = 0; index < inputs.length; index += 1) {
    const inputLine = inputs[index];
    if (!inputLine || typeof inputLine !== "object" || Array.isArray(inputLine)) {
      errors["lines." + index] = "Invalid shipment line.";
      payloadLines.push({ productId: null, quantity: null });
      continue;
    }
    const line = inputLine as Record<string, unknown>;
    const productId = parseId(line.productId);
    if (Number.isNaN(productId)) throw new ShipmentFailure(400, "Check the shipment fields.", { lines: "Product " + String(line.productId) + " is missing or inactive." });
    let product: ShipmentProduct | null = null;
    if (productId !== null) product = await loadShipmentProduct(productId);
    const quantity = parseQuantity(line.quantity);
    if (quantity.invalid) {
      errors["lines." + index + ".quantity"] = "Quantity must be positive with at most six decimals and fourteen integer digits.";
    } else if (complete && quantity.stored === null) {
      errors["lines." + index + ".quantity"] = "Quantity is required.";
    }
    if (productId === null) {
      if (complete) errors["lines." + index + ".productId"] = "Select a product.";
    } else if (complete && (!product || product.unitId === null || product.multiplier === null || Number(product.multiplier) <= 0)) {
      errors["lines." + index + ".uom"] = "Product UOM and a positive master multiplier are required; conversion still awaits verification.";
    }
    lines.push({ lineNo: index + 1, productId, product, quantity: quantity.stored, quantityNumber: quantity.number });
    payloadLines.push({ productId, quantity: quantity.number });
  }
  if (complete && inputs.length === 0) errors.lines = "Add at least one product and quantity.";
  if (Object.keys(errors).length) throw new ShipmentFailure(400, "Check the shipment fields.", errors);

  const version = typeof raw.version === "number" && Number.isSafeInteger(raw.version) ? raw.version : null;
  const payload = {
    requestId: typeof raw.requestId === "string" ? raw.requestId : null,
    version,
    agreementId: Number.isNaN(agreementId) ? null : agreementId,
    documentDate: documentDate.value,
    deliveryReference: referenceString,
    lines: payloadLines,
  };
  return { version, agreement, documentDate: documentDate.value, deliveryReference: reference, lines, payload: JSON.stringify(payload) };
}
