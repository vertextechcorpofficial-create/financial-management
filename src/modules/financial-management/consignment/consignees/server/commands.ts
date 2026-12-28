import "server-only";
import { z } from "zod";
import { ConsigneeFailure, directusRequest, query } from "./directus";
import { creationInput, draftFields } from "./draft";
import { createFromDraft } from "./creation";
import { detail } from "./reads";

const text = z.string().nullable();
const decimal = z.coerce.number().nullable();
const rowShape = {
  consignee_id: z.coerce.string(), status: z.string(), version: z.coerce.number(),
  created_by_user_id: z.coerce.number().nullable(),
  legal_name: text, trade_name: text, display_name: z.string(), tin: text, vat_treatment: text,
  contact_person: text, email: text, phone: text, address_line: text, city: text, province: text, postal_code: text,
  default_commission_rate: decimal, default_payment_terms_days: decimal,
  default_settlement_frequency: text, default_sales_report_frequency: text,
  default_exposure_limit: decimal, default_shrinkage_responsibility: text,
  default_ewt_rate: decimal, default_price_tolerance: decimal, default_listing_fee_settlement: text,
};
type Row = z.infer<z.ZodObject<typeof rowShape>>;

function manilaTimestamp() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19);
}

function record(input: unknown): Record<string, unknown> {
  const parsed = z.record(z.string(), z.unknown()).safeParse(input);
  if (!parsed.success) throw new ConsigneeFailure(400, "Invalid request.");
  return parsed.data;
}

function versionOf(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function readRow(id: string): Promise<Row> {
  const { items: [row] } = await query("consignment_consignee", rowShape, { consignee_id: { _eq: id } });
  if (!row) throw new ConsigneeFailure(404, "Consignee not found.");
  return row;
}

async function requireWorkflowSchema() {
  const unavailable = new ConsigneeFailure(503, "Consignee workflow schema is unavailable. Apply the consignee workflow schema installer.");
  let fieldResponse: Response;
  let relationResponse: Response;
  try {
    [fieldResponse, relationResponse] = await Promise.all([
      directusRequest("fields/consignment_audit_event/consignee_revision_key"),
      directusRequest("relations/consignment_audit_event/created_consignee_id"),
    ]);
  } catch {
    throw unavailable;
  }
  if (!fieldResponse.ok || !relationResponse.ok) throw unavailable;
  try {
    z.object({
      data: z.object({
        field: z.literal("consignee_revision_key"), type: z.literal("string"),
        schema: z.object({ is_nullable: z.literal(true), is_unique: z.literal(true), max_length: z.literal(64) }),
      }),
    }).parse(await fieldResponse.json());
    z.object({
      data: z.object({
        collection: z.literal("consignment_audit_event"), field: z.literal("created_consignee_id"),
        related_collection: z.literal("consignment_consignee"), meta: z.object({ one_field: z.literal("creation_events") }),
      }),
    }).parse(await relationResponse.json());
  } catch {
    throw unavailable;
  }
}

function auditEvent(actor: number, id: string, timestamp: string, action: string, details: object, nextVersion: number) {
  return {
    actor_user_id: actor, occurred_at: timestamp, action, reference_type: "CONSIGNEE", reference_id: id,
    details_json: JSON.stringify(details), consignee_revision_key: `CONSIGNEE:${id}:${nextVersion}`,
  };
}

async function writeCommand(id: string, fields: object, nextVersion: number, staleMessage: string) {
  await requireWorkflowSchema();
  const path = `items/consignment_consignee/${id}?fields=consignee_id,version`;
  const response = await directusRequest(path, { ...fields, version: nextVersion }).catch(() => null);
  if (!response) throw new ConsigneeFailure(503, "Unable to confirm the consignee change. Reload before retrying.");
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const detail = error?.errors?.[0]?.extensions;
    if (detail?.code === "RECORD_NOT_UNIQUE" || detail?.code === "VALUE_NOT_UNIQUE" || detail?.field === "consignee_revision_key") {
      throw new ConsigneeFailure(409, staleMessage);
    }
    throw new ConsigneeFailure(503, "Unable to confirm the consignee change. Reload before retrying.");
  }
  const saved = z.object({ data: z.object({ version: z.coerce.number() }) }).safeParse(await response.json().catch(() => null));
  if (!saved.success || saved.data.data.version !== nextVersion) {
    throw new ConsigneeFailure(503, "Unable to confirm the consignee change. Reload before retrying.");
  }
}

function draftFromRow(row: Row) {
  return {
    legalName: row.legal_name ?? "", tradeName: row.trade_name ?? "", tin: row.tin ?? "",
    vatTreatment: row.vat_treatment ?? "", contactPerson: row.contact_person ?? "", email: row.email ?? "",
    phone: row.phone ?? "", addressLine: row.address_line ?? "", city: row.city ?? "",
    province: row.province ?? "", postalCode: row.postal_code ?? "",
    defaults: {
      commissionRate: row.default_commission_rate, paymentTermsDays: row.default_payment_terms_days,
      settlementFrequency: row.default_settlement_frequency, salesReportFrequency: row.default_sales_report_frequency,
      exposureLimit: row.default_exposure_limit, shrinkageResponsibility: row.default_shrinkage_responsibility,
      ewtRate: row.default_ewt_rate, priceTolerance: row.default_price_tolerance,
      listingFeeSettlement: row.default_listing_fee_settlement,
    },
  };
}

function validateSubmission(row: Row) {
  const errors: Record<string, string> = {};
  try {
    draftFields(draftFromRow(row));
  } catch (error) {
    if (error instanceof ConsigneeFailure && error.status === 400 && error.fieldErrors) Object.assign(errors, error.fieldErrors);
    else throw error;
  }
  for (const [field, label, value] of [
    ["legalName", "Registered business name", row.legal_name], ["tin", "TIN", row.tin],
    ["vatTreatment", "VAT treatment", row.vat_treatment], ["addressLine", "Business address", row.address_line],
    ["city", "City / municipality", row.city], ["contactPerson", "Contact person", row.contact_person],
    ["email", "Email", row.email], ["phone", "Phone", row.phone],
  ] as const) {
    if (!value || !value.trim()) errors[field] = label + " is required before submission or approval.";
  }
  if (Object.keys(errors).length) throw new ConsigneeFailure(400, "Check the highlighted fields.", errors);
}

export async function editDraft(actor: number, id: string, input: unknown) {
  const raw = record(input);
  const version = versionOf(raw.version);
  const row = await readRow(id);
  if (row.status !== "DRAFT") throw new ConsigneeFailure(409, "Only Draft consignees can be edited.");
  if (version === null || version !== row.version) {
    throw new ConsigneeFailure(409, "This draft changed since you opened it. Reload the saved draft before editing again.");
  }
  const fields = draftFields(raw);
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const before: Record<string, unknown> = {};
  for (const key of Object.keys(fields)) before[key] = (row as Record<string, unknown>)[key] ?? null;
  const event = auditEvent(actor, id, timestamp, "CONSIGNEE_DRAFT_UPDATED", { before, after: fields }, nextVersion);
  await writeCommand(id, {
    ...fields, updated_at: timestamp,
    creation_events: { create: [event] },
  }, nextVersion, "This draft changed since you opened it. Reload the saved draft before editing again.");
  return detail(id, actor);
}

export async function submitConsignee(actor: number, id: string, input: unknown) {
  const raw = record(input);
  const row = await readRow(id);
  const version = versionOf(raw.version);
  if (version === null) throw new ConsigneeFailure(400, "Check the highlighted fields.", { version: "Reload the record before continuing." });
  if (row.status !== "DRAFT" || version !== row.version) {
    throw new ConsigneeFailure(409, "This record changed or is no longer eligible. Reload its preview before continuing.");
  }
  validateSubmission(row);
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const event = auditEvent(actor, id, timestamp, "CONSIGNEE_SUBMITTED", { from: "DRAFT", to: "PENDING", reason: null }, nextVersion);
  await writeCommand(id, {
    status: "PENDING", submitted_by_user_id: actor, submitted_at: timestamp, updated_at: timestamp,
    creation_events: { create: [event] },
  }, nextVersion, "This record changed or is no longer eligible. Reload its preview before continuing.");
  return detail(id, actor);
}

export async function withdrawConsignee(actor: number, id: string, input: unknown) {
  const raw = record(input);
  const row = await readRow(id);
  const version = versionOf(raw.version);
  if (version === null) throw new ConsigneeFailure(400, "Check the highlighted fields.", { version: "Reload the record before continuing." });
  if (row.status !== "PENDING" || version !== row.version) {
    throw new ConsigneeFailure(409, "This record changed or is no longer eligible. Reload its preview before continuing.");
  }
  const note = typeof raw.reason === "string" ? raw.reason.trim() : null;
  if (note !== null && note.length > 1000) {
    throw new ConsigneeFailure(400, "Check the highlighted fields.", { reason: "Enter a withdrawal note of up to 1,000 characters." });
  }
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const event = auditEvent(actor, id, timestamp, "CONSIGNEE_WITHDRAWN", {
    from: "PENDING", to: "DRAFT", reason: note || null,
  }, nextVersion);
  await writeCommand(id, {
    status: "DRAFT", submitted_by_user_id: null, submitted_at: null, reviewed_by_user_id: null,
    reviewed_at: null, rejection_reason: null, updated_at: timestamp, creation_events: { create: [event] },
  }, nextVersion, "This record changed or is no longer eligible. Reload its preview before continuing.");
  return detail(id, actor);
}

export async function reviewConsignee(actor: number, id: string, input: unknown, approve: boolean) {
  const raw = record(input);
  const row = await readRow(id);
  const version = versionOf(raw.version);
  if (version === null) throw new ConsigneeFailure(400, "Check the highlighted fields.", { version: "Reload the record before continuing." });
  if (row.status !== "PENDING" || version !== row.version) {
    throw new ConsigneeFailure(409, "This record changed or is no longer eligible. Reload its preview before continuing.");
  }
  let reason: string | null = null;
  if (approve) validateSubmission(row);
  else {
    reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
    if (!reason || reason.length > 1000) {
      throw new ConsigneeFailure(400, "Check the highlighted fields.", { reason: "Enter a rejection reason of 1 to 1,000 characters." });
    }
  }
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const to = approve ? "ACTIVE" : "REJECTED";
  const event = auditEvent(actor, id, timestamp, approve ? "CONSIGNEE_APPROVED" : "CONSIGNEE_REJECTED", {
    from: "PENDING", to, reason: approve ? null : reason,
  }, nextVersion);
  await writeCommand(id, {
    status: to, reviewed_by_user_id: actor, reviewed_at: timestamp,
    rejection_reason: approve ? null : reason, updated_at: timestamp, creation_events: { create: [event] },
  }, nextVersion, "This record changed or is no longer eligible. Reload its preview before continuing.");
  return detail(id, actor, "approvals");
}

export async function createReplacementDraft(actor: number, id: string, input: unknown) {
  const raw = record(input);
  const row = await readRow(id);
  const version = versionOf(raw.version);
  if (version === null) throw new ConsigneeFailure(400, "Check the highlighted fields.", { version: "Reload the record before continuing." });
  if (row.status !== "REJECTED" || version !== row.version) {
    throw new ConsigneeFailure(409, "This record changed or is no longer eligible. Reload its preview before continuing.");
  }
  const draft = creationInput({ ...draftFromRow(row), requestId: raw.requestId }, id);
  return createFromDraft(actor, draft, "submissions");
}
