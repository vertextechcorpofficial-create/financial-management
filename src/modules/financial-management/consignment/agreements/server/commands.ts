import "server-only";
import { z } from "zod";
import { AgreementFailure, directusRequest, query } from "./directus";
import { agreementFields, agreementCreationInput } from "./draft";
import { closureBlockers } from "./closure";
import { createAgreementFromDraft, findAgreementCreation } from "./creation";
import { agreementDetail } from "./reads";

const text = z.string().nullable();
const decimal = z.coerce.number().nullable();
const rowShape = {
  agreement_id: z.coerce.string(), status: z.string(), version: z.coerce.number(),
  consignee_id: z.object({ consignee_id: z.coerce.string() }),
  start_date: z.string(), end_date: z.string(),
  commission_rate: decimal, payment_terms_days: decimal, settlement_frequency: text,
  sales_report_frequency: text, exposure_limit: decimal, shrinkage_responsibility: text,
  ewt_rate: decimal, price_tolerance: decimal, listing_fee_settlement: text, vat_treatment: text,
};
type Row = z.infer<z.ZodObject<typeof rowShape>>;
const ROW_FIELDS = [
  "agreement_id", "status", "version", "consignee_id.consignee_id", "start_date", "end_date",
  "commission_rate", "payment_terms_days", "settlement_frequency", "sales_report_frequency",
  "exposure_limit", "shrinkage_responsibility", "ewt_rate", "price_tolerance", "listing_fee_settlement", "vat_treatment",
].join(",");

function manilaTimestamp() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19);
}

function versionOf(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function readRow(id: string): Promise<Row> {
  const { items: [row] } = await query("consignment_agreement", rowShape, { agreement_id: { _eq: id } }, { fields: ROW_FIELDS });
  if (!row) throw new AgreementFailure(404, "Agreement not found.");
  return row;
}

function rawRow(row: Row) {
  return {
    agreement_id: row.agreement_id, status: row.status, version: row.version,
    consignee_id: Number(row.consignee_id.consignee_id),
    start_date: row.start_date, end_date: row.end_date,
    commission_rate: row.commission_rate, payment_terms_days: row.payment_terms_days,
    settlement_frequency: row.settlement_frequency, sales_report_frequency: row.sales_report_frequency,
    exposure_limit: row.exposure_limit, shrinkage_responsibility: row.shrinkage_responsibility,
    ewt_rate: row.ewt_rate, price_tolerance: row.price_tolerance,
    listing_fee_settlement: row.listing_fee_settlement, vat_treatment: row.vat_treatment,
  };
}

function storedDraft(row: Row) {
  const raw = rawRow(row);
  return {
    consigneeId: raw.consignee_id, startDate: raw.start_date, endDate: raw.end_date,
    terms: {
      commissionRate: raw.commission_rate, paymentTermsDays: raw.payment_terms_days,
      settlementFrequency: raw.settlement_frequency, salesReportFrequency: raw.sales_report_frequency,
      exposureLimit: raw.exposure_limit, shrinkageResponsibility: raw.shrinkage_responsibility,
      ewtRate: raw.ewt_rate, priceTolerance: raw.price_tolerance, listingFeeSettlement: raw.listing_fee_settlement,
    },
  };
}

function validateStored(row: Row) {
  agreementFields(storedDraft(row));
}

async function activeConsignee(consigneeId: number) {
  const { items: [consignee] } = await query("consignment_consignee", {
    status: z.string(), vat_treatment: text,
  }, { consignee_id: { _eq: consigneeId } });
  if (!consignee || consignee.status !== "ACTIVE") {
    throw new AgreementFailure(400, "Check the highlighted fields.", { consigneeId: "Choose an existing Active consignee." });
  }
  return consignee.vat_treatment;
}

async function hasOpenAgreement(consigneeId: number, excludeId: string | null) {
  const filter = {
    consignee_id: { _eq: consigneeId },
    status: { _in: ["DRAFT", "PENDING", "ACTIVE"] },
    ...(excludeId ? { agreement_id: { _neq: excludeId } } : {}),
  };
  const { items } = await query("consignment_agreement", { agreement_id: z.coerce.string() }, filter);
  return items.length > 0;
}

async function requireAgreementWorkflowSchema() {
  const unavailable = new AgreementFailure(503, "Agreement workflow schema is unavailable. Apply the agreement workflow schema installer.");
  let fieldResponse: Response;
  let relationResponse: Response;
  let openResponse: Response;
  try {
    [fieldResponse, relationResponse, openResponse] = await Promise.all([
      directusRequest("fields/consignment_audit_event/agreement_revision_key"),
      directusRequest("relations/consignment_audit_event/created_agreement_id"),
      directusRequest("fields/consignment_agreement/open_consignee_id"),
    ]);
  } catch {
    throw unavailable;
  }
  if (!fieldResponse.ok || !relationResponse.ok || !openResponse.ok) throw unavailable;
  try {
    z.object({
      data: z.object({
        field: z.literal("agreement_revision_key"), type: z.literal("string"),
        schema: z.object({ is_nullable: z.literal(true), is_unique: z.literal(true), max_length: z.literal(64) }),
      }),
    }).parse(await fieldResponse.json());
    z.object({
      data: z.object({
        collection: z.literal("consignment_audit_event"), field: z.literal("created_agreement_id"),
        related_collection: z.literal("consignment_agreement"), meta: z.object({ one_field: z.literal("agreement_events") }),
      }),
    }).parse(await relationResponse.json());
    z.object({
      data: z.object({
        field: z.literal("open_consignee_id"), type: z.literal("bigInteger"),
        schema: z.object({ is_generated: z.literal(true), is_unique: z.literal(true) }),
      }),
    }).parse(await openResponse.json());
  } catch {
    throw unavailable;
  }
}

function auditEvent(actor: number, id: string, timestamp: string, action: string, details: object, nextVersion: number) {
  return {
    actor_user_id: actor, occurred_at: timestamp, action, reference_type: "AGREEMENT", reference_id: id,
    details_json: JSON.stringify(details), agreement_revision_key: `AGREEMENT:${id}:${nextVersion}`,
  };
}

async function writeCommand(
  id: string, fields: object, nextVersion: number, staleMessage: string, openConflictMessage?: string,
) {
  await requireAgreementWorkflowSchema();
  const path = `items/consignment_agreement/${id}?fields=agreement_id,version`;
  const response = await directusRequest(path, { ...fields, version: nextVersion }).catch(() => null);
  if (!response) throw new AgreementFailure(503, "Unable to confirm the agreement change. Reload before retrying.");
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const detail = error?.errors?.[0]?.extensions;
    if (detail?.code === "RECORD_NOT_UNIQUE" || detail?.code === "VALUE_NOT_UNIQUE" || detail?.field === "agreement_revision_key") {
      const openConflict = openConflictMessage && JSON.stringify(error).includes("open_consignee_id");
      throw new AgreementFailure(409, openConflict ? openConflictMessage : staleMessage);
    }
    throw new AgreementFailure(503, "Unable to confirm the agreement change. Reload before retrying.");
  }
  const saved = z.object({ data: z.object({ version: z.coerce.number() }) }).safeParse(await response.json().catch(() => null));
  if (!saved.success || saved.data.data.version !== nextVersion) {
    throw new AgreementFailure(503, "Unable to confirm the agreement change. Reload before retrying.");
  }
}

export async function createAgreement(actor: number, input: unknown) {
  const draft = agreementCreationInput(input);
  const prior = await findAgreementCreation(actor, draft);
  if (prior) return agreementDetail(prior, actor);
  const consigneeId = Number(draft.fields.consignee_id);
  const vatTreatment = await activeConsignee(consigneeId);
  if (await hasOpenAgreement(consigneeId, null)) {
    throw new AgreementFailure(400, "Check the highlighted fields.", { consigneeId: "This consignee already has an open agreement." });
  }
  const id = await createAgreementFromDraft(actor, draft, vatTreatment, target => hasOpenAgreement(target, null));
  return agreementDetail(id, actor);
}

export async function updateAgreement(actor: number, id: string, input: unknown) {
  const row = await readRow(id);
  if (row.status !== "DRAFT") throw new AgreementFailure(409, "Only Draft agreements can be edited.");
  const raw = z.record(z.string(), z.unknown()).safeParse(input);
  if (!raw.success || versionOf(raw.data.version) !== row.version) {
    throw new AgreementFailure(409, "This agreement changed since you opened it. Reload the saved draft before editing again.");
  }
  const fields = agreementFields(raw.data);
  const consigneeId = Number(fields.consignee_id);
  const vatTreatment = await activeConsignee(consigneeId);
  if (await hasOpenAgreement(consigneeId, id)) {
    throw new AgreementFailure(400, "Check the highlighted fields.", { consigneeId: "This consignee already has an open agreement." });
  }
  const values = { ...fields, vat_treatment: vatTreatment };
  const before = rawRow(row);
  const previous: Record<string, unknown> = {};
  for (const key of Object.keys(values)) previous[key] = (before as Record<string, unknown>)[key] ?? null;
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const event = auditEvent(actor, id, timestamp, "AGREEMENT_DRAFT_UPDATED", { before: previous, after: values }, nextVersion);
  await writeCommand(id, {
    ...values, updated_at: timestamp, agreement_events: { create: [event] },
  }, nextVersion, "This agreement changed since you opened it. Reload the saved draft before editing again.",
  "This consignee already has an open agreement.");
  return agreementDetail(id, actor);
}

export async function submitAgreement(actor: number, id: string, input: unknown) {
  const row = await readRow(id);
  if (row.status !== "DRAFT") throw new AgreementFailure(409, "This action is unavailable while the agreement is " + row.status + ".");
  const raw = z.record(z.string(), z.unknown()).safeParse(input);
  if (!raw.success || versionOf(raw.data.version) !== row.version) {
    throw new AgreementFailure(409, "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  }
  validateStored(row);
  const consigneeId = Number(row.consignee_id.consignee_id);
  await activeConsignee(consigneeId);
  if (await hasOpenAgreement(consigneeId, id)) throw new AgreementFailure(409, "This consignee already has another open agreement.");
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const event = auditEvent(actor, id, timestamp, "AGREEMENT_SUBMITTED", { from: "DRAFT", to: "PENDING" }, nextVersion);
  await writeCommand(id, {
    status: "PENDING", submitted_by_user_id: actor, submitted_at: timestamp,
    reviewed_by_user_id: null, reviewed_at: null, rejection_reason: null, updated_at: timestamp,
    agreement_events: { create: [event] },
  }, nextVersion, "This agreement changed since you opened it. Reload the saved agreement before continuing.",
  "This consignee already has another open agreement.");
  return agreementDetail(id, actor);
}

export async function approveAgreement(actor: number, id: string, input: unknown) {
  const row = await readRow(id);
  if (row.status !== "PENDING") throw new AgreementFailure(409, "This action is unavailable while the agreement is " + row.status + ".");
  const raw = z.record(z.string(), z.unknown()).safeParse(input);
  if (!raw.success || versionOf(raw.data.version) !== row.version) {
    throw new AgreementFailure(409, "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  }
  validateStored(row);
  const consigneeId = Number(row.consignee_id.consignee_id);
  await activeConsignee(consigneeId);
  if (await hasOpenAgreement(consigneeId, id)) throw new AgreementFailure(409, "This consignee already has another open agreement.");
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const event = auditEvent(actor, id, timestamp, "AGREEMENT_APPROVED", { from: "PENDING", to: "ACTIVE" }, nextVersion);
  await writeCommand(id, {
    status: "ACTIVE", reviewed_by_user_id: actor, reviewed_at: timestamp, rejection_reason: null,
    updated_at: timestamp, agreement_events: { create: [event] },
  }, nextVersion, "This agreement changed since you opened it. Reload the saved agreement before continuing.",
  "This consignee already has another open agreement.");
  return agreementDetail(id, actor);
}

export async function rejectAgreement(actor: number, id: string, input: unknown) {
  const row = await readRow(id);
  if (row.status !== "PENDING") throw new AgreementFailure(409, "This action is unavailable while the agreement is " + row.status + ".");
  const raw = z.record(z.string(), z.unknown()).safeParse(input);
  if (!raw.success || versionOf(raw.data.version) !== row.version) {
    throw new AgreementFailure(409, "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  }
  const reason = typeof raw.data.reason === "string" ? raw.data.reason.trim() : "";
  if (!reason || reason.length > 1000) {
    throw new AgreementFailure(400, "Check the highlighted fields.", { reason: "Enter a rejection reason of 1 to 1,000 characters." });
  }
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const event = auditEvent(actor, id, timestamp, "AGREEMENT_REJECTED", { from: "PENDING", to: "REJECTED", reason }, nextVersion);
  await writeCommand(id, {
    status: "REJECTED", reviewed_by_user_id: actor, reviewed_at: timestamp, rejection_reason: reason,
    updated_at: timestamp, agreement_events: { create: [event] },
  }, nextVersion, "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  return agreementDetail(id, actor);
}

export async function closeAgreement(actor: number, id: string, input: unknown) {
  const row = await readRow(id);
  if (row.status !== "ACTIVE") throw new AgreementFailure(409, "Only Active agreements can be closed.");
  const raw = z.record(z.string(), z.unknown()).safeParse(input);
  if (!raw.success || versionOf(raw.data.version) !== row.version) {
    throw new AgreementFailure(409, "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  }
  const reason = typeof raw.data.reason === "string" ? raw.data.reason.trim() : "";
  if (!reason || reason.length > 1000) {
    throw new AgreementFailure(400, "Check the highlighted fields.", { reason: "Enter a closure reason of 1 to 1,000 characters." });
  }
  const blockers = await closureBlockers(id);
  if (blockers.length) {
    throw new AgreementFailure(409, "Closure blocked: " + blockers.map(blocker => blocker.message).join(" "));
  }
  const nextVersion = row.version + 1;
  const timestamp = manilaTimestamp();
  const event = auditEvent(actor, id, timestamp, "AGREEMENT_CLOSED", { from: "ACTIVE", to: "CLOSED", reason, blockers }, nextVersion);
  await writeCommand(id, {
    status: "CLOSED", closed_by_user_id: actor, closed_at: timestamp, closure_reason: reason,
    updated_at: timestamp, agreement_events: { create: [event] },
  }, nextVersion, "This agreement changed since you opened it. Reload the saved agreement before continuing.");
  return agreementDetail(id, actor);
}
