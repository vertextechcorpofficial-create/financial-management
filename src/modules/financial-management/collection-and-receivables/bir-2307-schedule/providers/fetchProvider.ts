import type {
  BIR2307AtcBreakdown,
  BIR2307CustomerOption,
  BIR2307QuarterPoint,
  BIR2307ScheduleData,
  BIR2307ScheduleRow,
} from "../types";
import { formatQuarterLabel } from "../utils/formatters";

const API = "/api/fm/collection-and-receivables/bir-2307-schedule";

type AnyRecord = Record<string, unknown>;

function asRecord(value: unknown): AnyRecord {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as AnyRecord;
  }
  return {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function pickStr(obj: AnyRecord, keys: string[], fallback = ""): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number" && Number.isFinite(val)) return String(val);
  }
  return fallback;
}

function pickNum(obj: AnyRecord, keys: string[], fallback = 0): number {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim().length > 0) {
      const parsed = Number(val.replace(/,/g, "").replace(/%/g, ""));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function unwrapData(raw: unknown): unknown {
  const rec = asRecord(raw);
  if ("data" in rec && rec.data !== undefined && rec.data !== null) {
    return rec.data;
  }
  return raw;
}

async function safeJson(res: Response): Promise<unknown> {
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) return res.json();
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function extractError(data: unknown, fallback: string): string {
  if (!data) return fallback;
  if (typeof data === "string") return data;
  const rec = asRecord(data);
  const msg = pickStr(rec, ["message", "error", "detail"]);
  return msg || fallback;
}

export async function fetchScheduleCustomers(): Promise<BIR2307CustomerOption[]> {
  const res = await fetch(`${API}?resource=customers`, { cache: "no-store" });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(extractError(raw, "Failed to load customers."));
  }
  const unwrapped = unwrapData(raw);
  const list = Array.isArray(unwrapped)
    ? unwrapped
    : asArray(asRecord(unwrapped).customers || asRecord(unwrapped).items);

  return list
    .map((item) => {
      const rec = asRecord(item);
      const id = pickStr(rec, ["customerId", "customer_id", "id", "code"]);
      return {
        id,
        name: pickStr(rec, ["customerName", "customer_name", "name"], id),
      };
    })
    .filter((c) => c.id.length > 0);
}

function normalizeRateLabel(rec: AnyRecord): string {
  const direct = pickStr(rec, ["rateLabel", "rate_label"]);
  if (direct) return direct;
  const rawRate = rec.rate ?? rec.taxRate ?? rec.atcRate ?? rec.withholdingRate;
  if (typeof rawRate === "string" && rawRate.includes("%")) return rawRate;
  const num = Number(rawRate);
  if (!Number.isFinite(num) || num <= 0) return "";
  const pct = num < 1 ? num * 100 : num;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(/\.?0+$/, "")}%`;
}

function normalizeSchedule(raw: unknown): BIR2307ScheduleData {
  const root = asRecord(unwrapData(raw));
  const summaryRec = asRecord(root.summary || root.kpis || root.totals || root);

  const rawRows = asArray(
    root.rows || root.certificates || root.entries || root.items || root.schedule,
  );

  const rows: BIR2307ScheduleRow[] = rawRows.map((item, idx) => {
    const rec = asRecord(item);
    const quarter = pickStr(rec, ["quarter", "taxQuarter", "period"]);
    const collectionNo = pickStr(rec, [
      "collectionNo",
      "collection_no",
      "crNo",
      "cr_no",
      "receiptNo",
    ]);
    const status = pickStr(
      rec,
      ["certificateStatus", "status", "verificationStatus", "certificate"],
      "Received",
    );
    const lowerStatus = status.toLowerCase();
    const canVerify =
      typeof rec.canVerify === "boolean"
        ? rec.canVerify
        : lowerStatus === "received" || lowerStatus === "pending" || lowerStatus === "awaiting verification";

    return {
      id: pickStr(rec, ["id"], `${collectionNo || "row"}-${idx}`),
      quarter,
      quarterLabel: formatQuarterLabel(quarter),
      collectionNo,
      receiptDate: pickStr(rec, ["receiptDate", "date", "collectionDate", "crDate"]),
      customerId: pickStr(rec, ["customerId", "customer_id"]),
      customerName: pickStr(rec, [
        "customerName",
        "customer_name",
        "withholdingAgent",
        "customer",
      ]),
      tin: pickStr(rec, ["tin", "customerTin", "taxId"]),
      atc: pickStr(rec, ["atc", "atcCode", "taxCode"]),
      rateLabel: normalizeRateLabel(rec),
      incomePayment: pickNum(rec, [
        "incomePayment",
        "income_payment",
        "taxBase",
        "baseAmount",
      ]),
      taxWithheld: pickNum(rec, [
        "taxWithheld",
        "tax_withheld",
        "cwtAmount",
        "amount",
      ]),
      referenceNo: pickStr(rec, [
        "referenceNo",
        "refNo",
        "certificateNo",
        "bir2307Ref",
        "ref2307",
      ]),
      certificateStatus: status,
      canVerify,
    };
  });

  // Compute fallbacks from rows if summary fields are absent
  const postedRows = rows.filter(
    (r) => !r.certificateStatus.toLowerCase().includes("invalid"),
  );
  const verifiedRows = rows.filter((r) =>
    r.certificateStatus.toLowerCase().includes("verif"),
  );
  const awaitingRows = rows.filter((r) => r.canVerify);
  const invalidatedRows = rows.filter((r) =>
    r.certificateStatus.toLowerCase().includes("invalid"),
  );

  const computedTotal = postedRows.reduce((s, r) => s + r.taxWithheld, 0);
  const computedVerified = verifiedRows.reduce((s, r) => s + r.taxWithheld, 0);
  const computedAwaiting = awaitingRows.reduce((s, r) => s + r.taxWithheld, 0);
  const computedInvalidated = invalidatedRows.reduce(
    (s, r) => s + r.taxWithheld,
    0,
  );

  const summary = {
    creditableTaxWithheld: pickNum(
      summaryRec,
      ["creditableTaxWithheld", "totalTaxWithheld", "totalCreditableTax", "totalWithheld"],
      computedTotal,
    ),
    certificateCount: pickNum(
      summaryRec,
      ["certificateCount", "totalCertificates", "count"],
      postedRows.length,
    ),
    verifiedAmount: pickNum(
      summaryRec,
      ["verifiedAmount", "verifiedTaxWithheld", "verified"],
      computedVerified,
    ),
    verifiedCount: pickNum(
      summaryRec,
      ["verifiedCount", "verifiedCertificates"],
      verifiedRows.length,
    ),
    awaitingVerificationAmount: pickNum(
      summaryRec,
      [
        "awaitingVerificationAmount",
        "awaitingAmount",
        "unverifiedAmount",
        "pendingVerificationAmount",
      ],
      computedAwaiting,
    ),
    awaitingVerificationCount: pickNum(
      summaryRec,
      [
        "awaitingVerificationCount",
        "awaitingCount",
        "unverifiedCount",
        "pendingVerificationCount",
      ],
      awaitingRows.length,
    ),
    invalidatedAmount: pickNum(
      summaryRec,
      ["invalidatedAmount", "reissueAmount", "voidedAmount"],
      computedInvalidated,
    ),
    invalidatedCount: pickNum(
      summaryRec,
      ["invalidatedCount", "reissueCount", "voidedCount"],
      invalidatedRows.length,
    ),
  };

  // By quarter chart data
  const rawByQuarter = asArray(root.byQuarter || root.by_quarter || root.quarterlyBreakdown);
  let byQuarter: BIR2307QuarterPoint[] = rawByQuarter.map((item) => {
    const rec = asRecord(item);
    const q = pickStr(rec, ["quarter", "label", "period"]);
    return {
      quarter: q,
      label: formatQuarterLabel(q),
      amount: pickNum(rec, ["amount", "taxWithheld", "total", "value"]),
    };
  });

  if (byQuarter.length === 0 && postedRows.length > 0) {
    const map = new Map<string, number>();
    for (const r of postedRows) {
      const key = r.quarter || r.quarterLabel;
      map.set(key, (map.get(key) || 0) + r.taxWithheld);
    }
    byQuarter = Array.from(map.entries()).map(([quarter, amount]) => ({
      quarter,
      label: formatQuarterLabel(quarter),
      amount,
    }));
  }

  // By ATC breakdown
  const rawByAtc = asArray(root.byAtc || root.by_atc || root.atcBreakdown);
  let byAtc: BIR2307AtcBreakdown[] = rawByAtc.map((item) => {
    const rec = asRecord(item);
    return {
      atc: pickStr(rec, ["atc", "atcCode", "code"]),
      rateLabel: normalizeRateLabel(rec),
      amount: pickNum(rec, ["amount", "taxWithheld", "total", "value"]),
    };
  });

  if (byAtc.length === 0 && postedRows.length > 0) {
    const map = new Map<string, BIR2307AtcBreakdown>();
    for (const r of postedRows) {
      const key = `${r.atc}|${r.rateLabel}`;
      const existing = map.get(key);
      if (existing) {
        existing.amount += r.taxWithheld;
      } else {
        map.set(key, {
          atc: r.atc || "—",
          rateLabel: r.rateLabel,
          amount: r.taxWithheld,
        });
      }
    }
    byAtc = Array.from(map.values());
  }

  const rawQuarters = asArray(root.availableQuarters || root.quarters)
    .map((q) => (typeof q === "string" ? q : pickStr(asRecord(q), ["quarter", "value"])))
    .filter(Boolean);

  const quarterSet = new Set<string>([
    ...rawQuarters,
    ...rows.map((r) => r.quarter).filter(Boolean),
  ]);

  return {
    summary,
    byQuarter,
    byAtc,
    rows,
    availableQuarters: Array.from(quarterSet).sort().reverse(),
    totalPostedTaxWithheld: pickNum(
      root,
      ["totalPostedTaxWithheld", "totalTaxWithheld"],
      computedTotal,
    ),
  };
}

export async function fetchBIR2307Schedule(params: {
  quarter?: string;
  customerId?: string;
}): Promise<BIR2307ScheduleData> {
  const sp = new URLSearchParams();
  if (params.quarter) sp.set("quarter", params.quarter);
  if (params.customerId) sp.set("customerId", params.customerId);
  const url = sp.toString() ? `${API}?${sp.toString()}` : API;

  const res = await fetch(url, { cache: "no-store" });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(extractError(raw, "Failed to load BIR 2307 schedule."));
  }
  return normalizeSchedule(raw);
}

export async function verifyBIR2307Certificate(
  collectionNo: string,
): Promise<unknown> {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collectionNo }),
  });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(
      extractError(
        raw,
        res.status === 409
          ? "Certificate is already verified or from a voided/dishonored receipt."
          : "Failed to verify certificate.",
      ),
    );
  }
  return raw;
}

export async function fetchBIR2307Csv(params: {
  quarter?: string;
  customerId?: string;
}): Promise<string> {
  const sp = new URLSearchParams();
  sp.set("resource", "export-csv");
  sp.set("quarter", params.quarter || "");
  sp.set("customerId", params.customerId || "");

  const res = await fetch(`${API}?${sp.toString()}`, { cache: "no-store" });
  if (!res.ok) {
    const raw = await safeJson(res);
    throw new Error(extractError(raw, "Failed to export BIR 2307 CSV."));
  }
  return res.text();
}
