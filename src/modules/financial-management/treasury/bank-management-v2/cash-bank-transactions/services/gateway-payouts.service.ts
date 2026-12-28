import "server-only";

import { getSpringBaseUrl } from "@/modules/financial-management/treasury/server/spring";
import type { GatewayPayoutBody } from "../schemas";
import type {
  GatewayPaymentCandidate,
  GatewayPayoutRecord,
  GatewayPayoutsPayload,
} from "../types";
import {
  dateOnly,
  GATEWAY_PAYMENT_METHOD_IDS,
  listPostedGatewayPayouts,
  loadPostedCollections,
  paymentMethodLabel,
  PAYOUT_ITEM_FIELDS,
  readableRemarks,
  resolvePayoutItems,
  type CollectionHeaderRow,
  type GatewayPayoutEntry,
} from "./collections.service";
import { asNumber, asString, DirectusError, listItems, roundMoney } from "./directus";
import { ValidationError } from "./errors";

/**
 * Gateway payout reads and the ERP hand-off.
 *
 * FM never writes `bank_gateway_payouts`: the ERP owns the payout journal entry, so creating a
 * payout goes through `POST /api/v1/collections/gateway-payouts` and any refusal is surfaced
 * verbatim. Reads here only list unmatched gateway collection lines, posted payouts and the
 * clearing summary the payout dialog shows.
 */

const COLLECTION_DETAIL_LIMIT = 1000;

type GatewayDetailRow = {
  id?: unknown;
  collection_id?: unknown;
  payment_method?: unknown;
  check_no?: unknown;
  amount?: unknown;
  remarks?: unknown;
  customer_code?: unknown;
  invoice_id?: unknown;
};

type GatewayDetail = {
  id: number;
  collectionId: number;
  paymentMethodId: number;
  checkNo: string;
  remarks: string;
  customerCode: string;
  invoiceId: number | null;
  amount: number;
};

type InvoiceLookup = {
  invoice_id: number;
  invoice_no: string | null;
  customer_code: string | null;
};

type PayoutItemRow = {
  id: number | string | null;
  payout_id: number | string | null;
  collection_invoice_id: number | string | null;
  collection_detail_id: number | string | null;
  gross_amount: number | string | null;
};

type GatewayState = {
  candidates: GatewayPaymentCandidate[];
  totalCollections: number;
  itemRows: PayoutItemRow[];
  notice: string | null;
};

function chunks<T>(values: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < values.length; index += size) groups.push(values.slice(index, index + size));
  return groups;
}

async function readGatewayDetails(): Promise<GatewayDetail[]> {
  const { rows } = await listItems<GatewayDetailRow>("collection_details", {
    fields: ["id", "collection_id", "payment_method", "check_no", "amount", "remarks", "customer_code", "invoice_id"],
    filter: { payment_method: { _in: [...GATEWAY_PAYMENT_METHOD_IDS] } },
    sort: "-id",
    limit: COLLECTION_DETAIL_LIMIT,
  });
  const details: GatewayDetail[] = [];
  for (const row of rows) {
    const collectionId = asNumber(row.collection_id);
    const paymentMethodId = asNumber(row.payment_method);
    if (!collectionId || !(GATEWAY_PAYMENT_METHOD_IDS as readonly number[]).includes(paymentMethodId)) continue;
    const amount = roundMoney(Math.abs(asNumber(row.amount)));
    if (amount <= 0) continue;
    details.push({
      id: asNumber(row.id),
      collectionId,
      paymentMethodId,
      checkNo: asString(row.check_no),
      remarks: readableRemarks(row.remarks),
      customerCode: asString(row.customer_code),
      invoiceId: asNumber(row.invoice_id) || null,
      amount,
    });
  }
  return details;
}

async function readCustomerNames(details: GatewayDetail[]): Promise<Map<number, string | null>> {
  const invoiceIds = [...new Set(details.map((detail) => detail.invoiceId).filter((id): id is number => id !== null))];
  const invoiceById = new Map<number, InvoiceLookup>();

  for (const ids of chunks(invoiceIds, 200)) {
    const { rows } = await listItems<InvoiceLookup>("sales_invoice", {
      fields: ["invoice_id", "invoice_no", "customer_code"],
      filter: { invoice_id: { _in: ids } },
      limit: ids.length,
    });
    for (const row of rows) invoiceById.set(asNumber(row.invoice_id), row);
  }

  const codes = [
    ...new Set(
      details
        .flatMap((detail) => [detail.customerCode, invoiceById.get(detail.invoiceId ?? 0)?.customer_code ?? ""])
        .map((code) => asString(code))
        .filter(Boolean),
    ),
  ];
  const customerNameByCode = new Map<string, string>();
  for (const codeChunk of chunks(codes, 200)) {
    const { rows } = await listItems<{ customer_code: string; customer_name: string | null }>("customer", {
      fields: ["customer_code", "customer_name"],
      filter: { customer_code: { _in: codeChunk } },
      limit: codeChunk.length,
    });
    for (const row of rows) {
      const code = asString(row.customer_code);
      const name = asString(row.customer_name);
      if (code && name) customerNameByCode.set(code, name);
    }
  }

  const byDetailId = new Map<number, string | null>();
  for (const detail of details) {
    const invoice = detail.invoiceId ? invoiceById.get(detail.invoiceId) : undefined;
    const code = detail.customerCode || asString(invoice?.customer_code);
    const customer = (code ? customerNameByCode.get(code) : undefined) ?? (code || asString(invoice?.invoice_no) || null);
    byDetailId.set(detail.id, customer);
  }
  return byDetailId;
}

function buildCandidate(
  detail: GatewayDetail,
  collection: CollectionHeaderRow,
  customer: string | null,
): GatewayPaymentCandidate {
  const receiptNo = asString(collection.collection_receipt_no) || asString(collection.docNo);
  const date = dateOnly(collection.collection_date) || dateOnly(collection.date_posted);
  const reference = detail.checkNo || receiptNo || detail.remarks || `Collection detail ${detail.id}`;
  return {
    collectionDetailId: detail.id,
    collectionId: detail.collectionId,
    collectionInvoiceId: null,
    paymentMethodId: detail.paymentMethodId,
    paymentMethodLabel: paymentMethodLabel(detail.paymentMethodId),
    date,
    reference,
    customer,
    amount: detail.amount,
  };
}

async function loadGatewayState(): Promise<GatewayState> {
  const notices: string[] = [];

  let details: GatewayDetail[] = [];
  try {
    details = await readGatewayDetails();
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("Gateway collection payments could not be read.");
  }

  let postedCollections = new Map<number, CollectionHeaderRow>();
  if (details.length) {
    try {
      postedCollections = await loadPostedCollections(details.map((detail) => detail.collectionId));
    } catch (error) {
      if (!(error instanceof DirectusError)) throw error;
      notices.push("Posted collections could not be checked for gateway payouts.");
    }
  }

  const postedDetails = details.filter((detail) => postedCollections.has(detail.collectionId));
  const totalCollections = roundMoney(postedDetails.reduce((sum, detail) => sum + detail.amount, 0));

  let itemRows: PayoutItemRow[] = [];
  const usedDetailIds = new Set<number>();
  try {
    const { rows } = await listItems<PayoutItemRow>("bank_gateway_payout_items", {
      fields: PAYOUT_ITEM_FIELDS,
      sort: "id",
      limit: -1,
    });
    itemRows = rows;
    for (const row of rows) {
      const detailId = asNumber(row.collection_detail_id);
      if (detailId > 0) usedDetailIds.add(detailId);
    }
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("Gateway payout items could not be read, so matched payments may still appear as unmatched.");
  }

  const unmatchedDetails = postedDetails.filter((detail) => !usedDetailIds.has(detail.id));
  let customerByDetail = new Map<number, string | null>();
  if (unmatchedDetails.length) {
    try {
      customerByDetail = await readCustomerNames(unmatchedDetails);
    } catch (error) {
      if (!(error instanceof DirectusError)) throw error;
      notices.push("Customer names for gateway collections could not be read.");
    }
  }

  const candidates = unmatchedDetails
    .map((detail) =>
      buildCandidate(detail, postedCollections.get(detail.collectionId) as CollectionHeaderRow, customerByDetail.get(detail.id) ?? null),
    )
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return b.collectionDetailId - a.collectionDetailId;
    });

  return {
    candidates,
    totalCollections,
    itemRows,
    notice: notices.length ? [...new Set(notices)].join(" ") : null,
  };
}

function toPayoutRecord(
  payout: GatewayPayoutEntry,
  items: GatewayPayoutRecord["items"],
): GatewayPayoutRecord {
  return {
    id: payout.id,
    payoutNo: payout.payoutNo,
    provider: payout.provider,
    paymentMethodId: payout.paymentMethodId,
    bankAccountId: payout.bankAccountId,
    payoutDate: payout.payoutDate,
    grossAmount: payout.grossAmount,
    feeAmount: payout.feeAmount,
    netAmount: payout.netAmount,
    status: payout.status,
    journalEntryId: payout.journalEntryId,
    remarks: payout.remarks,
    items,
  };
}

export async function getGatewayPayoutsOverview(): Promise<GatewayPayoutsPayload> {
  const state = await loadGatewayState();
  const notices: string[] = [];
  if (state.notice) notices.push(state.notice);

  let payouts: GatewayPayoutEntry[] = [];
  try {
    payouts = await listPostedGatewayPayouts();
  } catch (error) {
    if (!(error instanceof DirectusError)) throw error;
    notices.push("Posted gateway payouts could not be read.");
  }

  const payoutIds = payouts.map((payout) => payout.id);
  const postedPayoutIds = new Set(payoutIds);
  let itemsByPayout = new Map<number, GatewayPayoutRecord["items"]>();
  if (payoutIds.length) {
    try {
      itemsByPayout = await resolvePayoutItems(payoutIds);
    } catch (error) {
      if (!(error instanceof DirectusError)) throw error;
      notices.push("Covered collection lines for posted payouts could not be read.");
    }
  }

  const postedItems = state.itemRows.filter((row) => postedPayoutIds.has(asNumber(row.payout_id)));
  const payoutIdsWithItems = new Set(postedItems.map((row) => asNumber(row.payout_id)));
  const matchedFromItems = postedItems.reduce((sum, row) => sum + asNumber(row.gross_amount), 0);
  const matchedFromPayouts = payouts
    .filter((payout) => !payoutIdsWithItems.has(payout.id))
    .reduce((sum, payout) => sum + payout.grossAmount, 0);
  const grossPayoutsMatched = roundMoney(matchedFromItems + matchedFromPayouts);
  const unmatchedAmount = roundMoney(state.candidates.reduce((sum, candidate) => sum + candidate.amount, 0));

  return {
    candidates: state.candidates,
    payouts: payouts.map((payout) => toPayoutRecord(payout, itemsByPayout.get(payout.id) ?? [])),
    summary: {
      totalGatewayCollections: state.totalCollections,
      grossPayoutsMatched,
      remainingClearingBalance: roundMoney(state.totalCollections - grossPayoutsMatched),
      unmatchedCount: state.candidates.length,
      unmatchedAmount,
      payoutCount: payouts.length,
    },
    notice: notices.length ? [...new Set(notices)].join(" ") : null,
  };
}

/** Refuses to send a payout whose selected lines are no longer unmatched or no longer match. */
export async function validateGatewayPayoutRequest(body: GatewayPayoutBody): Promise<void> {
  if (!body.items.some((item) => item.collectionDetailId)) return;

  const state = await loadGatewayState();
  const candidatesById = new Map(state.candidates.map((candidate) => [candidate.collectionDetailId, candidate]));
  const seen = new Set<number>();

  for (const item of body.items) {
    if (!item.collectionDetailId) continue;
    if (seen.has(item.collectionDetailId)) {
      throw new ValidationError("Each gateway collection payment can only be selected once.", "items");
    }
    seen.add(item.collectionDetailId);

    const candidate = candidatesById.get(item.collectionDetailId);
    if (!candidate) {
      throw new ValidationError(
        "One of the selected gateway collection payments is no longer unmatched. Refresh the list and try again.",
        "items",
      );
    }
    if (candidate.paymentMethodId !== body.paymentMethodId) {
      throw new ValidationError("Selected collection payments must match the payout payment method.", "items");
    }
    if (Math.abs(candidate.amount - item.grossAmount) > 0.005) {
      throw new ValidationError(
        `The amount for ${candidate.reference} does not match the selected collection payment.`,
        "items",
      );
    }
  }
}

export interface SpringGatewayPayoutPayload {
  payoutNo: string;
  provider: string;
  paymentMethodId: number;
  bankAccountId: number;
  payoutDate: string;
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  remarks: string;
  items: Array<{
    collectionInvoiceId: number | null;
    collectionDetailId: number | null;
    grossAmount: number;
  }>;
}

export function toSpringGatewayPayoutPayload(body: GatewayPayoutBody): SpringGatewayPayoutPayload {
  return {
    payoutNo: body.payoutNo.trim(),
    provider: body.provider.trim(),
    paymentMethodId: body.paymentMethodId,
    bankAccountId: body.bankAccountId,
    payoutDate: body.payoutDate,
    grossAmount: roundMoney(body.grossAmount),
    feeAmount: roundMoney(body.feeAmount),
    netAmount: roundMoney(body.netAmount),
    remarks: body.remarks?.trim() ?? "",
    items: body.items.map((item) => ({
      collectionInvoiceId: item.collectionInvoiceId ?? null,
      collectionDetailId: item.collectionDetailId ?? null,
      grossAmount: roundMoney(item.grossAmount),
    })),
  };
}

export class GatewayPayoutUpstreamError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "GatewayPayoutUpstreamError";
    this.status = status;
  }
}

/** Posts the payout through the ERP; the ERP owns the journal entry and payout rows. */
export async function submitGatewayPayoutToSpring(body: GatewayPayoutBody, token: string): Promise<unknown> {
  const targetUrl = `${getSpringBaseUrl()}/api/v1/collections/gateway-payouts`;
  let response: Response;
  try {
    response = await fetch(targetUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(toSpringGatewayPayoutPayload(body)),
      cache: "no-store",
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "network error";
    throw new GatewayPayoutUpstreamError(
      `The ERP gateway payout service could not be reached. ${detail}`,
      503,
    );
  }

  const text = await response.text().catch(() => "");
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const bodyObject = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const upstreamMessage = [bodyObject.message, bodyObject.detail, bodyObject.error].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    );
    const textFallback = /^\s*</.test(text) ? "" : text.trim().slice(0, 300);
    let message = upstreamMessage || textFallback;
    if (!message && (response.status === 404 || response.status === 405)) {
      message = "The ERP gateway payout endpoint is not available yet.";
    }
    if (!message) {
      message = `The ERP gateway payout request failed (HTTP ${response.status}).`;
    }
    throw new GatewayPayoutUpstreamError(message, response.status);
  }

  return payload ?? { success: true, message: text.trim() || "Gateway payout posted." };
}
