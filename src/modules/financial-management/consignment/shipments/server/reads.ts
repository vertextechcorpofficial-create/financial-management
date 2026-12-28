import "server-only";
import { z } from "zod";
import { ShipmentFailure, directusRequest, pagination, query } from "./directus";
import type { ShipmentChoice, ShipmentChoices, ShipmentDetail, ShipmentLine, ShipmentPage, ShipmentSummary } from "../../shipment-types";

const text = z.string().nullable();
const int = z.coerce.number().int();
const dec = z.union([z.string(), z.number()]).nullable().transform(value => value === null ? null : String(value));
const numberOrNull = (value: string | null) => value === null ? null : Number(value);

const summaryShape = {
  document_id: int, document_number: text, status: z.string(),
  agreement_id: z.object({ agreement_id: int, agreement_reference: text }).nullable(),
  consignee_id: z.object({ display_name: text }).nullable(),
  document_date: text, external_reference: text, created_by_user_id: int, version: int, updated_at: text,
  submitted_at: text, submitted_by_user_id: int.nullable(), reviewed_at: text, reviewed_by_user_id: int.nullable(),
  posted_at: text, posted_by_user_id: int.nullable(), rejection_reason: text, journal_entry_id: int.nullable(),
};
const SUMMARY_FIELDS = [
  "document_id", "document_number", "status", "agreement_id.agreement_id", "agreement_id.agreement_reference",
  "consignee_id.display_name", "document_date", "external_reference", "created_by_user_id", "version", "updated_at",
  "submitted_at", "submitted_by_user_id", "reviewed_at", "reviewed_by_user_id", "posted_at", "posted_by_user_id",
  "rejection_reason", "journal_entry_id",
].join(",");
const lineShape = {
  document_line_id: int, line_number: int, product_id: int.nullable(), product_code_snapshot: text, product_name_snapshot: text,
  uom_id: int.nullable(), uom_name_snapshot: text, uom_multiplier_snapshot: dec, quantity: dec, unit_cost: dec,
  line_amount: dec, posted_unit_cost: dec, posted_line_amount: dec, cost_source: text,
};
const LINE_FIELDS = [
  "document_line_id", "line_number", "product_id", "product_code_snapshot", "product_name_snapshot", "uom_id",
  "uom_name_snapshot", "uom_multiplier_snapshot", "quantity", "unit_cost", "line_amount", "posted_unit_cost",
  "posted_line_amount", "cost_source",
].join(",");
const choiceShape = {
  agreement_id: int, agreement_reference: text,
  consignee_id: z.object({ display_name: text }).nullable(), start_date: text, end_date: text, exposure_limit: dec,
};
const productChoiceShape = {
  product_id: int, product_code: text, product_name: text,
  unit_of_measurement: z.object({ unit_id: int, unit_name: text }).nullable(), unit_of_measurement_count: dec,
};

function normalizeStatus(status: string | null) {
  if (status === null || status.trim() === "" || status.toUpperCase() === "ALL") return null;
  const value = status.trim().toUpperCase();
  if (!["DRAFT", "PENDING", "POSTED", "REJECTED"].includes(value)) throw new ShipmentFailure(400, "Invalid shipment status.");
  return value;
}

function validateQuery(params: URLSearchParams) {
  const message = "Invalid pagination or search.";
  const { page, pageSize } = pagination(params, message);
  if (pageSize > 100) throw new ShipmentFailure(400, message);
  const search = params.get("search") ?? "";
  if (search.length > 100) throw new ShipmentFailure(400, message);
  return { page, pageSize, term: search.trim() };
}

function summaryOf(row: z.infer<z.ZodObject<typeof summaryShape>>, actor: number): ShipmentSummary {
  const creator = row.created_by_user_id === actor;
  const reviewable = !creator && row.status === "PENDING";
  return {
    id: row.document_id, number: row.document_number ?? "", status: row.status,
    agreementId: row.agreement_id?.agreement_id ?? null, agreementReference: row.agreement_id?.agreement_reference ?? undefined,
    consigneeName: row.consignee_id?.display_name ?? undefined,
    documentDate: row.document_date, deliveryReference: row.external_reference, createdBy: row.created_by_user_id,
    editable: creator && row.status === "DRAFT", version: row.version, updatedAt: row.updated_at,
    canSubmit: creator && row.status === "DRAFT", canPost: reviewable, canReject: reviewable,
    reviewRestriction: creator && row.status === "PENDING" ? "You cannot post or reject your own shipment." : null,
    submittedAt: row.submitted_at, submittedBy: row.submitted_by_user_id, reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by_user_id, postedAt: row.posted_at, postedBy: row.posted_by_user_id,
    rejectionReason: row.rejection_reason, journalEntryId: row.journal_entry_id,
  };
}

async function counts(filter: object) {
  const params = new URLSearchParams({ "aggregate[count]": "document_id", "groupBy[]": "status", filter: JSON.stringify(filter) });
  const response = await directusRequest("items/consignment_document?" + params);
  if (!response.ok) throw new Error("Shipment totals unavailable");
  const groups = z.array(z.object({ status: z.string(), count: z.object({ document_id: z.coerce.number() }) })).parse((await response.json()).data);
  const result: Record<string, number> = { DRAFT: 0, PENDING: 0, POSTED: 0, REJECTED: 0 };
  for (const group of groups) result[group.status] = group.count.document_id;
  return result;
}

export async function listShipments(params: URLSearchParams, actor: number): Promise<ShipmentPage> {
  const status = normalizeStatus(params.get("status"));
  const { page, pageSize, term } = validateQuery(params);
  const search = term ? { _or: [
    { document_number: { _icontains: term } }, { external_reference: { _icontains: term } },
  ] } : {};
  const baseFilter = { document_type: { _eq: "SHIP" }, ...search };
  const scoped = status ? { ...baseFilter, status: { _eq: status } } : baseFilter;
  const [{ items, total }, statusCounts] = await Promise.all([
    query("consignment_document", summaryShape, scoped, { page, pageSize, fields: SUMMARY_FIELDS, sort: "-updated_at,-document_id" }),
    counts(baseFilter),
  ]);
  return { items: items.map(row => summaryOf(row, actor)), page, pageSize, total, statusCounts };
}

async function readHeader(id: string) {
  const { items: [row] } = await query("consignment_document", summaryShape, {
    document_id: { _eq: id }, document_type: { _eq: "SHIP" },
  }, { fields: SUMMARY_FIELDS });
  if (!row) throw new ShipmentFailure(404, "Shipment not found.");
  return row;
}

async function readLines(id: string): Promise<ShipmentLine[]> {
  const { items } = await query("consignment_document_line", lineShape, { document_id: { _eq: id } }, {
    fields: LINE_FIELDS, sort: "line_number,document_line_id",
  });
  return items.map(row => ({
    id: row.document_line_id, lineNo: row.line_number, productId: row.product_id,
    productCode: row.product_code_snapshot, productName: row.product_name_snapshot,
    uomId: row.uom_id, uomName: row.uom_name_snapshot, multiplier: numberOrNull(row.uom_multiplier_snapshot),
    quantity: row.quantity === null ? null : String(row.quantity),
    unitCost: numberOrNull(row.unit_cost), lineAmount: numberOrNull(row.line_amount),
    postedUnitCost: numberOrNull(row.posted_unit_cost), postedLineAmount: numberOrNull(row.posted_line_amount),
    costSource: row.cost_source,
  }));
}

async function selectedAgreement(agreementId: number | null | undefined): Promise<ShipmentChoice | null> {
  if (!agreementId) return null;
  const { items: [row] } = await query("consignment_agreement", choiceShape, { agreement_id: { _eq: agreementId } }, {
    fields: "agreement_id,agreement_reference,consignee_id.display_name,start_date,end_date,exposure_limit",
  });
  if (!row) return null;
  return {
    id: row.agreement_id, code: row.agreement_reference, name: row.consignee_id?.display_name ?? null,
    uomId: null, uomName: null, multiplier: null, startDate: row.start_date, endDate: row.end_date,
    exposureLimit: numberOrNull(row.exposure_limit),
  };
}

export async function shipmentDetail(id: string, actor: number): Promise<ShipmentDetail> {
  const header = await readHeader(id);
  const [lines, agreement] = await Promise.all([
    readLines(id), selectedAgreement(header.agreement_id?.agreement_id ?? null),
  ]);
  return { summary: summaryOf(header, actor), lines, agreement };
}

export async function shipmentChoices(kind: string, params: URLSearchParams): Promise<ShipmentChoices> {
  const { page, pageSize, term } = validateQuery(params);
  if (kind !== "agreements" && kind !== "products") throw new ShipmentFailure(400, "Unknown choice type.");
  const escaped = term ? term.replace(/[\\%_]/g, "\\$&") : "";
  if (kind === "agreements") {
    const filter = {
      status: { _eq: "ACTIVE" }, consignee_id: { status: { _eq: "ACTIVE" } },
      ...(escaped ? { _or: [
        { agreement_reference: { _icontains: escaped } },
        { consignee_id: { display_name: { _icontains: escaped } } },
      ] } : {}),
    };
    const { items, total } = await query("consignment_agreement", choiceShape, filter, {
      fields: "agreement_id,agreement_reference,consignee_id.display_name,start_date,end_date,exposure_limit",
      sort: "agreement_id", page, pageSize,
    });
    return {
      items: items.map(row => ({
        id: row.agreement_id, code: row.agreement_reference, name: row.consignee_id?.display_name ?? null,
        uomId: null, uomName: null, multiplier: null, startDate: row.start_date, endDate: row.end_date,
        exposureLimit: numberOrNull(row.exposure_limit),
      })), page, pageSize, total,
    };
  }
  const { items, total } = await query("products", productChoiceShape, {
    isActive: { _eq: true },
    ...(escaped ? { _or: [{ product_name: { _icontains: escaped } }, { product_code: { _icontains: escaped } }] } : {}),
  }, {
    fields: "product_id,product_code,product_name,unit_of_measurement.unit_id,unit_of_measurement.unit_name,unit_of_measurement_count",
    sort: "product_name,product_id", page, pageSize,
  });
  return {
    items: items.map(row => ({
      id: row.product_id, code: row.product_code, name: row.product_name,
      uomId: row.unit_of_measurement?.unit_id ?? null, uomName: row.unit_of_measurement?.unit_name ?? null,
      multiplier: numberOrNull(row.unit_of_measurement_count), startDate: null, endDate: null, exposureLimit: null,
    })), page, pageSize, total,
  };
}
