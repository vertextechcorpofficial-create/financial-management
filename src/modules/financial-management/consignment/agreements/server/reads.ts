import "server-only";
import { z } from "zod";
import { AgreementFailure, directusRequest, pagination, query } from "./directus";
import type {
  AgreementClosureReadiness, AgreementConsignee, AgreementConsigneePage, AgreementDetail, AgreementPage, AgreementSummary, AgreementTerms,
} from "../../agreement-types";

const collection = "consignment_agreement";
const text = z.string().nullable();
const decimal = z.coerce.number().nullable();
const user = z.object({ user_id: z.number(), user_fname: text, user_mname: text, user_lname: text }).nullable();
const consigneeFields = {
  consignee_id: z.coerce.string(), consignee_code: z.string(), display_name: z.string(),
  status: z.string(), vat_treatment: text,
  default_commission_rate: decimal, default_payment_terms_days: decimal,
  default_settlement_frequency: text, default_sales_report_frequency: text,
  default_exposure_limit: decimal, default_shrinkage_responsibility: text,
  default_ewt_rate: decimal, default_price_tolerance: decimal, default_listing_fee_settlement: text,
};
const consigneeChoiceShape = z.object(consigneeFields);
const consigneeLite = z.object({ consignee_id: z.coerce.string(), consignee_code: z.string(), display_name: z.string() });

const summaryShape = {
  agreement_id: z.coerce.string(), agreement_reference: text, consignee_id: consigneeLite,
  start_date: z.string(), end_date: z.string(), commission_rate: decimal, status: z.string(),
  created_by_user_id: user, updated_at: text,
};
const listShape = { ...summaryShape };
const detailShape = {
  ...summaryShape, consignee_id: consigneeChoiceShape,
  payment_terms_days: decimal, settlement_frequency: text, sales_report_frequency: text,
  exposure_limit: decimal, shrinkage_responsibility: text, ewt_rate: decimal, price_tolerance: decimal,
  listing_fee_settlement: text, vat_treatment: text,
  created_at: text, submitted_at: text, reviewed_at: text, closed_at: text,
  version: z.coerce.number(), closure_reason: text, rejection_reason: text,
  submitted_by_user_id: user, reviewed_by_user_id: user, closed_by_user_id: user,
};

const LIST_FIELDS = [
  "agreement_id", "agreement_reference", "start_date", "end_date", "commission_rate", "status", "updated_at",
  "consignee_id.consignee_id", "consignee_id.consignee_code", "consignee_id.display_name",
  "created_by_user_id.user_id", "created_by_user_id.user_fname", "created_by_user_id.user_mname", "created_by_user_id.user_lname",
].join(",");
const DETAIL_FIELDS = [
  "agreement_id", "agreement_reference", "start_date", "end_date", "commission_rate", "payment_terms_days",
  "settlement_frequency", "sales_report_frequency", "exposure_limit", "shrinkage_responsibility", "ewt_rate",
  "price_tolerance", "listing_fee_settlement", "vat_treatment", "status", "created_at", "updated_at", "version",
  "closure_reason", "rejection_reason", "submitted_at", "reviewed_at", "closed_at",
  "consignee_id.consignee_id", "consignee_id.consignee_code", "consignee_id.display_name", "consignee_id.status",
  "consignee_id.vat_treatment", "consignee_id.default_commission_rate", "consignee_id.default_payment_terms_days",
  "consignee_id.default_settlement_frequency", "consignee_id.default_sales_report_frequency",
  "consignee_id.default_exposure_limit", "consignee_id.default_shrinkage_responsibility", "consignee_id.default_ewt_rate",
  "consignee_id.default_price_tolerance", "consignee_id.default_listing_fee_settlement",
  "created_by_user_id.user_id", "created_by_user_id.user_fname", "created_by_user_id.user_mname", "created_by_user_id.user_lname",
  "submitted_by_user_id.user_id", "submitted_by_user_id.user_fname", "submitted_by_user_id.user_mname", "submitted_by_user_id.user_lname",
  "reviewed_by_user_id.user_id", "reviewed_by_user_id.user_fname", "reviewed_by_user_id.user_mname", "reviewed_by_user_id.user_lname",
  "closed_by_user_id.user_id", "closed_by_user_id.user_fname", "closed_by_user_id.user_mname", "closed_by_user_id.user_lname",
].join(",");
const CONSIGNEE_FIELDS = Object.keys(consigneeFields).join(",");
const STATUSES = ["DRAFT", "PENDING", "ACTIVE", "CLOSED", "REJECTED"];

function personName(value: z.infer<typeof user>) {
  return value && ([value.user_fname, value.user_mname, value.user_lname].filter(part => part !== null).join(" ").trim() || null);
}

function termsFromRow(row: Record<string, unknown>): AgreementTerms {
  return {
    commissionRate: (row.commission_rate as number | null) ?? null,
    paymentTermsDays: (row.payment_terms_days as number | null) ?? null,
    settlementFrequency: (row.settlement_frequency as string | null) ?? null,
    salesReportFrequency: (row.sales_report_frequency as string | null) ?? null,
    exposureLimit: (row.exposure_limit as number | null) ?? null,
    shrinkageResponsibility: (row.shrinkage_responsibility as string | null) ?? null,
    ewtRate: (row.ewt_rate as number | null) ?? null,
    priceTolerance: (row.price_tolerance as number | null) ?? null,
    listingFeeSettlement: (row.listing_fee_settlement as string | null) ?? null,
  };
}

function summaryOf(row: z.infer<z.ZodObject<typeof summaryShape>>, actor: number): AgreementSummary {
  const status = row.status;
  return {
    id: row.agreement_id, reference: row.agreement_reference,
    consigneeId: row.consignee_id.consignee_id, consigneeCode: row.consignee_id.consignee_code,
    consigneeName: row.consignee_id.display_name,
    startDate: row.start_date, endDate: row.end_date,
    commissionRate: row.commission_rate ?? 0, status,
    createdBy: personName(row.created_by_user_id), createdByMe: row.created_by_user_id?.user_id === actor,
    editable: status === "DRAFT", updatedAt: row.updated_at,
  };
}

function choiceFromRow(row: z.infer<typeof consigneeChoiceShape>): AgreementConsignee {
  return {
    id: row.consignee_id, code: row.consignee_code, name: row.display_name,
    status: row.status, vatTreatment: row.vat_treatment,
    defaults: {
      commissionRate: row.default_commission_rate, paymentTermsDays: row.default_payment_terms_days,
      settlementFrequency: row.default_settlement_frequency, salesReportFrequency: row.default_sales_report_frequency,
      exposureLimit: row.default_exposure_limit, shrinkageResponsibility: row.default_shrinkage_responsibility,
      ewtRate: row.default_ewt_rate, priceTolerance: row.default_price_tolerance,
      listingFeeSettlement: row.default_listing_fee_settlement,
    },
  };
}

function warnings(commission: number | null) {
  return commission !== null && commission > 35 && commission <= 60
    ? ["Commission exceeds 35%. Confirm this commercial term before approval."] : [];
}

function validateFilters(params: URLSearchParams) {
  const message = "Use page >= 1 and page size 10, 25, or 50.";
  const { page, pageSize } = pagination(params, message);
  if (![10, 25, 50].includes(pageSize)) throw new AgreementFailure(400, message);
  const search = params.get("search")?.trim() || "";
  if (search.length > 200) throw new AgreementFailure(400, "Search must not exceed 200 characters.");
  const term = search.replace(/[\\%_]/g, "\\$&");
  return { page, pageSize, term };
}

async function statusCounts(filter: object) {
  const params = new URLSearchParams({
    "aggregate[count]": "agreement_id", "groupBy[]": "status", filter: JSON.stringify(filter),
  });
  const response = await directusRequest("items/" + collection + "?" + params);
  if (!response.ok) throw new Error("Agreement totals unavailable");
  const groups = z.array(z.object({ status: z.string(), count: z.object({ agreement_id: z.coerce.number() }) }))
    .parse((await response.json()).data);
  const counts = Object.fromEntries(STATUSES.map(status => [status, 0]));
  for (const group of groups) counts[group.status] = group.count.agreement_id;
  return counts;
}

export async function listAgreements(params: URLSearchParams, actor: number): Promise<AgreementPage> {
  const status = params.get("status") ?? "ALL";
  if (!["ALL", ...STATUSES].includes(status)) throw new AgreementFailure(400, "Choose a supported agreement status.");
  const { page, pageSize, term } = validateFilters(params);
  const searchFilter = term ? {
    _or: [
      { agreement_reference: { _icontains: term } },
      { consignee_id: { display_name: { _icontains: term } } },
      { consignee_id: { consignee_code: { _icontains: term } } },
    ],
  } : {};
  const scoped = status === "ALL" ? searchFilter : { ...searchFilter, status: { _eq: status } };
  const [{ items, total }, counts] = await Promise.all([
    query(collection, listShape, scoped, { page, pageSize, fields: LIST_FIELDS, sort: "-updated_at,-agreement_id" }),
    statusCounts(searchFilter),
  ]);
  return { items: items.map(row => summaryOf(row, actor)), page, pageSize, total, statusCounts: counts };
}

export async function listAgreementConsignees(params: URLSearchParams): Promise<AgreementConsigneePage> {
  const { page, pageSize, term } = validateFilters(params);
  const filter = {
    status: { _eq: "ACTIVE" },
    ...(term ? { _or: [{ consignee_code: { _icontains: term } }, { display_name: { _icontains: term } }] } : {}),
  };
  const { items, total } = await query("consignment_consignee", consigneeFields, filter, {
    page, pageSize, fields: CONSIGNEE_FIELDS, sort: "display_name,consignee_id",
  });
  return { items: items.map(choiceFromRow), page, pageSize, total };
}

export async function agreementDetail(id: string, actor: number): Promise<AgreementDetail> {
  const { items: [row] } = await query(collection, detailShape, { agreement_id: { _eq: id } }, { fields: DETAIL_FIELDS });
  if (!row) throw new AgreementFailure(404, "Agreement not found.");
  const summary = summaryOf(row, actor);
  const status = row.status;
  const terms = termsFromRow(row);
  return {
    summary, consignee: choiceFromRow(row.consignee_id), terms, vatTreatment: row.vat_treatment,
    createdAt: row.created_at, updatedAt: row.updated_at, version: row.version,
    editable: summary.editable, submittedBy: personName(row.submitted_by_user_id), submittedAt: row.submitted_at,
    reviewedBy: personName(row.reviewed_by_user_id), reviewedAt: row.reviewed_at,
    closedBy: personName(row.closed_by_user_id), closedAt: row.closed_at, closureReason: row.closure_reason,
    rejectionReason: row.rejection_reason,
    canSubmit: status === "DRAFT", canReview: status === "PENDING", canClose: status === "ACTIVE",
    reviewRestriction: null, warnings: warnings(terms.commissionRate),
  };
}

export type { AgreementClosureReadiness };
