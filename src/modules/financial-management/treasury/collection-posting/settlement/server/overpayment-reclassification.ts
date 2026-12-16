import { NextResponse } from "next/server";

import { getSpringBaseUrl } from "@/modules/financial-management/treasury/server/spring";

const DIRECTUS_URL = (process.env.NEXT_PUBLIC_API_BASE_URL || "").trim().replace(/\/$/, "");
const DIRECTUS_STATIC_TOKEN = (process.env.DIRECTUS_STATIC_TOKEN || "").trim();

/** ERP eligibility rule: held at least 90 days or amount at or below PHP 1,000.00. */
export const OVERPAYMENT_HOLDING_DAYS = 90;
export const OVERPAYMENT_SMALL_AMOUNT_THRESHOLD = 1000;

const OVERAGE_PATTERN = /^adj-overage:[^:]+:(.+)$/i;
const REQUEST_REFERENCE_PREFIX = "OVERPAY-RECLASS-";

export type OverpaymentReclassificationRequest = {
    collectionDetailId: number;
    approvalReference: string;
    reason?: string | null;
};

export type OverpaymentOverageCandidate = {
    collectionDetailId: number;
    collectionId: number;
    collectionDocNo: string | null;
    collectionReceiptNo: string | null;
    collectionDocument: string;
    collectionDate: string | null;
    ageDays: number | null;
    amount: number;
    source: string;
    invoiceId: number | null;
    invoiceNo: string | null;
    customerCode: string | null;
    customerName: string | null;
    eligible: boolean;
    eligibleByHoldingPeriod: boolean;
    eligibleBySmallAmount: boolean;
    alreadyReclassified: boolean;
};

const asString = (value: unknown): string => (typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim());
const asNumber = (value: unknown): number => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
};
const asFlag = (value: unknown): boolean => {
    if (value == null) return false;
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    if (typeof value === "string") return value === "1" || value.toLowerCase() === "true";
    if (typeof value === "object") {
        const buffered = value as { type?: unknown; data?: unknown };
        if (buffered.type === "Buffer" && Array.isArray(buffered.data)) {
            return buffered.data.some((byte) => Number(byte) !== 0);
        }
        if (Array.isArray(value)) return value.some((item) => Number(item) !== 0);
    }
    return false;
};
const dateOnly = (value: unknown): string | null => {
    const raw = asString(value);
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
    return match ? match[1] : null;
};
const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const phtToday = (): string =>
    new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());

const daysBetween = (fromDate: string, toDate: string): number | null => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return null;
    const fromMs = Date.parse(`${fromDate}T00:00:00Z`);
    const toMs = Date.parse(`${toDate}T00:00:00Z`);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
    return Math.floor((toMs - fromMs) / 86_400_000);
};

const chunks = <T,>(values: T[], size: number): T[][] => {
    const groups: T[][] = [];
    for (let start = 0; start < values.length; start += size) groups.push(values.slice(start, start + size));
    return groups;
};

async function directusList<T>(collection: string, query: Record<string, string>): Promise<T[]> {
    if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
        throw new Error("Directus is not configured for overpayment reads.");
    }
    const params = new URLSearchParams(query);
    const response = await fetch(`${DIRECTUS_URL}/items/${collection}?${params.toString()}`, {
        headers: {
            Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`,
            "Content-Type": "application/json",
        },
        cache: "no-store",
    });
    const text = await response.text();
    if (!response.ok) {
        throw new Error(`Directus ${collection} request failed (${response.status}).`);
    }
    const parsed = JSON.parse(text) as { data?: T[] };
    return Array.isArray(parsed.data) ? parsed.data : [];
}

/**
 * Posted check-source overpayment adjustments waiting to be reclassified from the
 * customer deposit liability to other income. Cash-source overages (CASH_SUMMARY)
 * already belong to cash short and over and are excluded.
 */
export async function listOverpaymentReclassificationCandidates(): Promise<OverpaymentOverageCandidate[]> {
    type DetailRow = {
        id: unknown;
        collection_id: unknown;
        invoice_id: unknown;
        customer_code: unknown;
        amount: unknown;
        remarks: unknown;
        balance_type_id: unknown;
        payment_method: unknown;
    };
    const detailRows = await directusList<DetailRow>("collection_details", {
        fields: "id,collection_id,invoice_id,customer_code,amount,remarks,balance_type_id,payment_method",
        filter: JSON.stringify({
            balance_type_id: { _eq: 1 },
            remarks: { _icontains: "adj-overage:" },
        }),
        sort: "id",
        limit: "1000",
    });

    const parsedDetails = detailRows.flatMap((row) => {
        if (row.payment_method != null) return [];
        if (Number(row.balance_type_id) !== 1) return [];
        const match = OVERAGE_PATTERN.exec(asString(row.remarks));
        if (!match) return [];
        const source = match[1].trim();
        if (/^CASH_SUMMARY$/i.test(source)) return [];
        const collectionDetailId = Number(row.id);
        const collectionId = Number(row.collection_id);
        if (!Number.isInteger(collectionDetailId) || collectionDetailId <= 0 || !Number.isInteger(collectionId) || collectionId <= 0) {
            return [];
        }
        const invoiceId = row.invoice_id == null ? null : Number(row.invoice_id);
        return [{
            collectionDetailId,
            collectionId,
            invoiceId: invoiceId != null && Number.isFinite(invoiceId) && invoiceId > 0 ? invoiceId : null,
            customerCode: asString(row.customer_code) || null,
            amount: Math.abs(asNumber(row.amount)),
            source,
        }];
    });
    if (!parsedDetails.length) return [];

    type CollectionRow = {
        id: unknown;
        docNo: unknown;
        collection_receipt_no: unknown;
        collection_date: unknown;
        isPosted: unknown;
        isCancelled: unknown;
    };
    const collectionById = new Map<number, {
        docNo: string | null;
        receiptNo: string | null;
        collectionDate: string | null;
    }>();
    const collectionIds = [...new Set(parsedDetails.map((detail) => detail.collectionId))];
    for (const batch of chunks(collectionIds, 200)) {
        const rows = await directusList<CollectionRow>("collection", {
            fields: "id,docNo,collection_receipt_no,collection_date,isPosted,isCancelled",
            filter: JSON.stringify({ id: { _in: batch } }),
            limit: String(batch.length),
        });
        for (const row of rows) {
            if (!asFlag(row.isPosted) || asFlag(row.isCancelled)) continue;
            const collectionDate = dateOnly(row.collection_date);
            collectionById.set(Number(row.id), {
                docNo: asString(row.docNo) || null,
                receiptNo: asString(row.collection_receipt_no) || null,
                collectionDate,
            });
        }
    }
    const postedDetails = parsedDetails.filter((detail) => collectionById.has(detail.collectionId));
    if (!postedDetails.length) return [];

    const invoiceIds = [...new Set(postedDetails.map((detail) => detail.invoiceId).filter((id): id is number => id != null))];
    type InvoiceRow = { invoice_id: unknown; invoice_no: unknown; customer_code: unknown };
    const invoiceById = new Map<number, { invoiceNo: string | null; customerCode: string | null }>();
    for (const batch of chunks(invoiceIds, 200)) {
        const rows = await directusList<InvoiceRow>("sales_invoice", {
            fields: "invoice_id,invoice_no,customer_code",
            filter: JSON.stringify({ invoice_id: { _in: batch } }),
            limit: String(batch.length),
        }).catch(() => [] as InvoiceRow[]);
        for (const row of rows) {
            invoiceById.set(Number(row.invoice_id), {
                invoiceNo: asString(row.invoice_no) || null,
                customerCode: asString(row.customer_code) || null,
            });
        }
    }

    const customerCodes = [
        ...new Set([
            ...postedDetails.map((detail) => detail.customerCode ?? ""),
            ...postedDetails.map((detail) => detail.invoiceId != null ? invoiceById.get(detail.invoiceId)?.customerCode ?? "" : ""),
        ].filter(Boolean)),
    ];
    type CustomerRow = { customer_code: unknown; customer_name: unknown };
    const customerNames = new Map<string, string>();
    for (const batch of chunks(customerCodes, 200)) {
        const rows = await directusList<CustomerRow>("customer", {
            fields: "customer_code,customer_name",
            filter: JSON.stringify({ customer_code: { _in: batch } }),
            limit: String(batch.length),
        }).catch(() => [] as CustomerRow[]);
        for (const row of rows) {
            const code = asString(row.customer_code);
            const name = asString(row.customer_name);
            if (code && name) customerNames.set(code, name);
        }
    }

    let reclassifiedReferences = new Set<string>();
    try {
        const rows = await directusList<{ reference: unknown; status: unknown }>("adjusting_entries", {
            fields: "reference,status",
            filter: JSON.stringify({
                reference: { _starts_with: REQUEST_REFERENCE_PREFIX },
            }),
            limit: "2000",
        });
        reclassifiedReferences = new Set(
            rows
                .filter((row) => asString(row.status).toUpperCase() === "POSTED")
                .map((row) => asString(row.reference))
                .filter(Boolean),
        );
    } catch (error) {
        console.warn("[overpayment-reclassification] could not read existing reclassification journals", error);
    }

    const today = phtToday();
    return postedDetails.map((detail): OverpaymentOverageCandidate => {
        const collection = collectionById.get(detail.collectionId)!;
        const invoice = detail.invoiceId != null ? invoiceById.get(detail.invoiceId) : undefined;
        const customerCode = detail.customerCode ?? invoice?.customerCode ?? null;
        const customerName = customerCode ? customerNames.get(customerCode) ?? null : null;
        const ageDays = daysBetween(collection.collectionDate ?? "", today);
        const amount = roundMoney(detail.amount);
        const eligibleByHoldingPeriod = ageDays != null && ageDays >= OVERPAYMENT_HOLDING_DAYS;
        const eligibleBySmallAmount = amount > 0 && amount <= OVERPAYMENT_SMALL_AMOUNT_THRESHOLD;
        return {
            collectionDetailId: detail.collectionDetailId,
            collectionId: detail.collectionId,
            collectionDocNo: collection.docNo,
            collectionReceiptNo: collection.receiptNo,
            collectionDocument: collection.receiptNo || collection.docNo || `#${detail.collectionId}`,
            collectionDate: collection.collectionDate,
            ageDays,
            amount,
            source: detail.source,
            invoiceId: detail.invoiceId,
            invoiceNo: invoice?.invoiceNo ?? null,
            customerCode,
            customerName,
            eligible: amount > 0 && (eligibleByHoldingPeriod || eligibleBySmallAmount),
            eligibleByHoldingPeriod,
            eligibleBySmallAmount,
            alreadyReclassified: reclassifiedReferences.has(`${REQUEST_REFERENCE_PREFIX}${detail.collectionDetailId}`),
        };
    }).sort((a, b) =>
        (a.collectionDate ?? "").localeCompare(b.collectionDate ?? "")
        || a.collectionDetailId - b.collectionDetailId,
    );
}

const springErrorMessage = (payload: unknown, rawText: string, status: number): string => {
    if (payload && typeof payload === "object") {
        const record = payload as Record<string, unknown>;
        for (const key of ["message", "detail", "error"] as const) {
            const value = record[key];
            if (typeof value === "string" && value.trim()) return value.trim();
        }
    }
    if (typeof payload === "string" && payload.trim()) return payload.trim().slice(0, 500);
    if (rawText.trim() && !/^\s*</.test(rawText)) return rawText.trim().slice(0, 500);
    return `The overpayment reclassification service refused the request (HTTP ${status}).`;
};

export async function runOverpaymentReclassification(
    token: string,
    input: OverpaymentReclassificationRequest,
): Promise<NextResponse> {
    const targetUrl = `${getSpringBaseUrl()}/api/v1/collections/overpayment-reclassifications`;
    const body: Record<string, unknown> = {
        collectionDetailId: input.collectionDetailId,
        approvalReference: input.approvalReference,
    };
    const reason = input.reason?.trim();
    if (reason) body.reason = reason;

    try {
        const springRes = await fetch(targetUrl, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
            cache: "no-store",
        });
        const rawText = await springRes.text().catch(() => "");
        let payload: unknown = {};
        if (rawText) {
            try {
                payload = JSON.parse(rawText);
            } catch {
                payload = { message: rawText };
            }
        }
        if (!springRes.ok) {
            const message = springErrorMessage(payload, rawText, springRes.status);
            console.error(`[Spring POST Overpayment Reclassification Error] Status: ${springRes.status}`, rawText);
            return NextResponse.json({ success: false, message }, { status: springRes.status });
        }
        return NextResponse.json({
            success: true,
            data: payload && typeof payload === "object" && !Array.isArray(payload)
                ? payload
                : { message: rawText || "Overpayment reclassified." },
        });
    } catch (error: unknown) {
        console.error("[BFF POST Overpayment Reclassification Exception]:", error);
        return NextResponse.json({
            success: false,
            message: "The overpayment reclassification service is temporarily unavailable. Please retry.",
            detail: error instanceof Error ? error.message : String(error),
        }, { status: 502 });
    }
}
