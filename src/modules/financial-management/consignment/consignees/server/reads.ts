import "server-only";
import { z } from "zod";
import { ConsigneeFailure, directusRequest, pagination, query } from "./directus";
import type { ConsigneeDetail, ConsigneePage, ConsigneeSummary } from "../types";

const collection = "consignment_consignee";
const text = z.string().nullable();
const decimal = z.coerce.number().nullable();
const user = z.object({ user_id: z.number(), user_fname: text, user_mname: text, user_lname: text }).nullable();
const columns = {
  consignee_id: z.coerce.string(), consignee_code: z.string(), display_name: z.string(),
  vat_treatment: text, contact_person: text, email: text, phone: text, status: z.string(),
  created_by_user_id: user, submitted_at: text, updated_at: text, rejection_reason: text,
};
const details = {
  ...columns, legal_name: text, trade_name: text, tin: text, address_line: text, city: text,
  province: text, postal_code: text, reviewed_by_user_id: user, submitted_by_user_id: user,
  created_at: text, reviewed_at: text, replaces_consignee_id: z.coerce.string().nullable(), version: z.coerce.number(),
  default_commission_rate: decimal, default_ewt_rate: decimal, default_exposure_limit: decimal,
  default_listing_fee_settlement: text, default_payment_terms_days: decimal, default_price_tolerance: decimal,
  default_sales_report_frequency: text, default_settlement_frequency: text, default_shrinkage_responsibility: text,
};
function fields(shape: typeof columns) {
  return Object.keys(shape).flatMap(key => key.endsWith("_user_id")
    ? Object.keys(user.unwrap().shape).map(field => key + "." + field) : [key]).join(",");
}
function name(u: z.infer<typeof user>) {
  return u && ([u.user_fname, u.user_mname, u.user_lname].filter(v => v !== null).join(" ").trim() || null);
}
function summary(row: z.infer<z.ZodObject<typeof columns>>, actor: number): ConsigneeSummary {
  return {
    id: row.consignee_id, code: row.consignee_code, name: row.display_name, vatTreatment: row.vat_treatment,
    contactPerson: row.contact_person, email: row.email, phone: row.phone, status: row.status,
    createdBy: name(row.created_by_user_id), createdByMe: row.created_by_user_id?.user_id === actor,
    submittedAt: row.submitted_at, updatedAt: row.updated_at, rejectionReason: row.rejection_reason,
  };
}

async function counts(filter: object) {
  const params = new URLSearchParams({
    "aggregate[count]": "consignee_id", "groupBy[]": "status", filter: JSON.stringify(filter),
  });
  const response = await directusRequest("items/" + collection + "?" + params);
  if (!response.ok) throw new Error("Consignee totals unavailable");
  const groups = z.array(z.object({ status: z.string(), count: z.object({ consignee_id: z.coerce.number() }) }))
    .parse((await response.json()).data);
  return Object.fromEntries(groups.map(group => [group.status, group.count.consignee_id]));
}

export type ConsigneeReadWorkspace = "consignees" | "submissions" | "approvals";
const REVIEW_STATUSES = ["PENDING", "ACTIVE", "REJECTED"];
const SEARCH_FIELDS = ["consignee_code", "display_name", "legal_name", "trade_name"];

export async function register(params: URLSearchParams, actor: number, workspace: ConsigneeReadWorkspace = "consignees"): Promise<ConsigneePage> {
  const message = "Use page >= 1 and page size 10, 25, or 50.";
  const { page, pageSize } = pagination(params, message);
  if (![10, 25, 50].includes(pageSize)) throw new ConsigneeFailure(400, message);
  const status = workspace === "consignees" ? params.get("status") || "ALL" : params.get("status") ?? "PENDING";
  const allowed = workspace === "approvals" ? ["ALL", ...REVIEW_STATUSES] : ["ALL", "DRAFT", ...REVIEW_STATUSES];
  if (!allowed.includes(status)) throw new ConsigneeFailure(400, "Choose a supported consignee status.");
  const search = params.get("search")?.trim() || "";
  if (search.length > 200) throw new ConsigneeFailure(400, "Search must not exceed 200 characters.");
  const term = search.replace(/[\\%_]/g, "\\$&");
  const searchFilter = term ? { _or: SEARCH_FIELDS.map(key => ({ [key]: { _icontains: term } })) } : {};
  const scoped = workspace === "approvals"
    ? { ...searchFilter, status: status === "ALL" ? { _in: REVIEW_STATUSES } : { _eq: status } }
    : workspace === "submissions"
      ? {
          ...searchFilter, created_by_user_id: { _eq: actor },
          ...(status === "ALL" ? {} : { status: { _eq: status } }),
        }
      : status === "ALL" ? searchFilter : { ...searchFilter, status: { _eq: status } };
  const countsFilter = workspace === "approvals"
    ? { ...searchFilter, status: { _in: REVIEW_STATUSES } }
    : workspace === "submissions"
      ? { ...searchFilter, created_by_user_id: { _eq: actor } }
      : searchFilter;
  const [{ items, total }, statusCounts] = await Promise.all([
    query(collection, columns, scoped, { page, pageSize, fields: fields(columns), sort: "-updated_at,-consignee_id" }),
    counts(countsFilter),
  ]);
  return { items: items.map(row => summary(row, actor)), total, statusCounts, page, pageSize };
}

export async function detail(id: string, actor: number, workspace: ConsigneeReadWorkspace = "consignees"): Promise<ConsigneeDetail> {
  const { items: [row] } = await query(collection, details, { consignee_id: { _eq: id } }, { fields: fields(details) });
  if (!row) throw new ConsigneeFailure(404, "Consignee not found.");
  const approvals = workspace === "approvals";
  if (approvals && !REVIEW_STATUSES.includes(row.status)) throw new ConsigneeFailure(404, "Consignee review not found.");
  const item = summary(row, actor);
  const actionable = workspace === "consignees" || workspace === "submissions";
  const editable = actionable && item.status === "DRAFT";
  const canWithdraw = actionable && item.status === "PENDING";
  const canReview = approvals && item.status === "PENDING";
  const canReplace = workspace === "submissions" && item.status === "REJECTED";
  return {
    summary: item, legalName: row.legal_name, tradeName: row.trade_name, tin: row.tin,
    addressLine: row.address_line, city: row.city, province: row.province, postalCode: row.postal_code,
    createdBy: name(row.created_by_user_id), reviewedBy: name(row.reviewed_by_user_id),
    submittedBy: name(row.submitted_by_user_id), rejectionReason: row.rejection_reason,
    createdAt: row.created_at, updatedAt: row.updated_at, submittedAt: row.submitted_at, reviewedAt: row.reviewed_at,
    version: row.version, replacesConsigneeId: row.replaces_consignee_id,
    editable, canSubmit: editable, canWithdraw, canReview, canReplace, reviewRestriction: null,
    defaults: {
      commissionRate: row.default_commission_rate, paymentTermsDays: row.default_payment_terms_days,
      settlementFrequency: row.default_settlement_frequency, salesReportFrequency: row.default_sales_report_frequency,
      exposureLimit: row.default_exposure_limit, shrinkageResponsibility: row.default_shrinkage_responsibility,
      ewtRate: row.default_ewt_rate, priceTolerance: row.default_price_tolerance,
      listingFeeSettlement: row.default_listing_fee_settlement,
    },
  };
}
