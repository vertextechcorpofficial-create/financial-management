import type {
  ARCollectionsDashboardData,
  DashboardActionAlert,
  DashboardAgingBucket,
  DashboardAgingBucketKey,
  DashboardAlertKey,
  DashboardAlertSeverity,
  DashboardMonthlyBillingCollectionPoint,
  DashboardTopOverdueCustomer,
} from "../types";

const API = "/api/fm/collection-and-receivables/ar-collections-dashboard";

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
      const parsed = Number(val.replace(/,/g, ""));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function pickNullableNum(obj: AnyRecord, keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (val === null || val === undefined) continue;
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim().length > 0) {
      const parsed = Number(val.replace(/,/g, ""));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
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

const DEFAULT_BUCKETS: Array<{ key: DashboardAgingBucketKey; label: string }> = [
  { key: "current", label: "Current" },
  { key: "days1To30", label: "1–30 days" },
  { key: "days31To60", label: "31–60 days" },
  { key: "days61To90", label: "61–90 days" },
  { key: "over90", label: "Over 90 days" },
];

function normalizeBucketKey(rawKey: string, idx: number): DashboardAgingBucketKey {
  const k = rawKey.toLowerCase();
  if (k.includes("current")) return "current";
  if (k.includes("1to30") || k.includes("1-30") || k.includes("1–30")) return "days1To30";
  if (k.includes("31to60") || k.includes("31-60") || k.includes("31–60")) return "days31To60";
  if (k.includes("61to90") || k.includes("61-90") || k.includes("61–90")) return "days61To90";
  if (k.includes("over") || k.includes("90")) return "over90";
  return DEFAULT_BUCKETS[idx]?.key ?? "current";
}

function normalizeSeverity(raw: string, count: number): DashboardAlertSeverity {
  const s = raw.toLowerCase();
  if (count <= 0) return "clear";
  if (s === "critical" || s === "warning" || s === "info" || s === "clear") {
    return s;
  }
  return "warning";
}

function normalizeAlertKey(raw: string, idx: number): DashboardAlertKey {
  const k = raw.toLowerCase();
  if (k.includes("approval")) return "pending_approvals";
  if (k.includes("draft") || k.includes("unposted")) return "unposted_drafts";
  if (k.includes("follow")) return "needs_follow_up";
  if (k.includes("hold") || k.includes("credit")) return "credit_hold";
  const order: DashboardAlertKey[] = [
    "pending_approvals",
    "unposted_drafts",
    "needs_follow_up",
    "credit_hold",
  ];
  return order[idx % order.length];
}

function normalizeDashboardPayload(raw: unknown): ARCollectionsDashboardData {
  const root = asRecord(unwrapData(raw));
  const kpisRec = asRecord(root.kpis || root.summary || root);

  const todayIso = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Manila",
  }).format(new Date());

  const businessDate = pickStr(root, ["businessDate", "date"], todayIso);
  const currentMonthLabel = pickStr(root, ["currentMonthLabel", "monthLabel"], "This month");

  const openAr = pickNum(kpisRec, ["openAr", "totalOpenAr", "totalOutstanding"]);
  const openInvoiceCount = pickNum(kpisRec, ["openInvoiceCount", "invoiceCount"]);
  const activeDebtorCount = pickNum(kpisRec, ["activeDebtorCount", "customerCount"]);
  const pastDueAr = pickNum(kpisRec, ["pastDueAr", "overdueAr"]);
  const overdueInvoiceCount = pickNum(kpisRec, ["overdueInvoiceCount", "overdueCount"]);
  const overdueCustomerCount = pickNum(kpisRec, ["overdueCustomerCount"]);
  const pastDueSharePct = pickNum(
    kpisRec,
    ["pastDueSharePct"],
    openAr > 0 ? (pastDueAr / openAr) * 100 : 0,
  );
  const collectionsThisMonth = pickNum(kpisRec, ["collectionsThisMonth", "monthlyCollections"]);
  const collectionsCashBankAmount = pickNum(
    kpisRec,
    ["collectionsCashBankAmount"],
    collectionsThisMonth,
  );
  const collectionsCwtAmount = pickNum(kpisRec, ["collectionsCwtAmount"]);
  const monthlyReceiptCount = pickNum(kpisRec, ["monthlyReceiptCount", "receiptCount"]);
  const checksOnHandAmount = pickNum(kpisRec, ["checksOnHandAmount", "checksOnHand"]);
  const checksOnHandCount = pickNum(kpisRec, ["checksOnHandCount", "checkCount"]);
  const datedCheckCount = pickNum(kpisRec, ["datedCheckCount"]);
  const postDatedCheckCount = pickNum(kpisRec, ["postDatedCheckCount", "pdcCount"]);

  const rawBuckets = asArray(root.agingBuckets || root.aging);
  let agingBuckets: DashboardAgingBucket[] = [];
  if (rawBuckets.length > 0) {
    agingBuckets = rawBuckets.map((item, idx) => {
      const rec = asRecord(item);
      const key = normalizeBucketKey(
        pickStr(rec, ["key", "label", "range"], DEFAULT_BUCKETS[idx]?.key ?? "current"),
        idx,
      );
      const amount = pickNum(rec, ["amount", "balance", "value"]);
      return {
        key,
        label: pickStr(rec, ["label", "range"], DEFAULT_BUCKETS[idx]?.label ?? "Current"),
        amount,
        invoiceCount: pickNum(rec, ["invoiceCount", "count"]),
        sharePct: pickNum(
          rec,
          ["sharePct", "percentage"],
          openAr > 0 ? (amount / openAr) * 100 : 0,
        ),
      };
    });
  } else {
    agingBuckets = DEFAULT_BUCKETS.map((b) => ({
      key: b.key,
      label: b.label,
      amount: 0,
      invoiceCount: 0,
      sharePct: 0,
    }));
  }

  const rawMonthly = asArray(root.billingVsCollections || root.monthlyTrend);
  const billingVsCollections: DashboardMonthlyBillingCollectionPoint[] = rawMonthly.map(
    (item, idx) => {
      const rec = asRecord(item);
      const monthKey = pickStr(rec, ["monthKey", "month"], `m-${idx}`);
      return {
        monthKey,
        monthLabel: pickStr(rec, ["monthLabel", "label"], monthKey),
        billedAmount: pickNum(rec, ["billedAmount", "billed", "billing"]),
        collectedAmount: pickNum(rec, ["collectedAmount", "collected", "collections"]),
      };
    },
  );

  const rawOverdue = asArray(root.topOverdueCustomers || root.overdueCustomers);
  const topOverdueCustomers: DashboardTopOverdueCustomer[] = rawOverdue.map((item, idx) => {
    const rec = asRecord(item);
    const pastDueAmount = pickNum(rec, ["pastDueAmount", "overdueAmount", "amount"]);
    return {
      customerId: pickNullableNum(rec, ["customerId", "id"]),
      customerCode: pickStr(rec, ["customerCode", "code"], `CUST-${idx + 1}`),
      customerName: pickStr(rec, ["customerName", "name"], "Unknown Customer"),
      pastDueAmount,
      totalOpenAmount: pickNum(rec, ["totalOpenAmount", "openAmount"], pastDueAmount),
      overdueInvoiceCount: pickNum(rec, ["overdueInvoiceCount", "invoiceCount"], 1),
      oldestOverdueDays: pickNum(rec, ["oldestOverdueDays", "maxOverdueDays", "daysOverdue"]),
      shareOfPastDuePct: pickNum(
        rec,
        ["shareOfPastDuePct"],
        pastDueAr > 0 ? (pastDueAmount / pastDueAr) * 100 : 0,
      ),
    };
  });

  const rawAlerts = asArray(root.alerts);
  const alerts: DashboardActionAlert[] = rawAlerts.map((item, idx) => {
    const rec = asRecord(item);
    const count = pickNum(rec, ["count"]);
    return {
      key: normalizeAlertKey(pickStr(rec, ["key", "title"]), idx),
      title: pickStr(rec, ["title", "label"], "Action item"),
      subtitle: pickStr(rec, ["subtitle", "description"], ""),
      count,
      amount: pickNullableNum(rec, ["amount", "value"]),
      href: pickStr(rec, ["href", "url"], "/fm/accounting/accounts-receivable"),
      actionLabel: pickStr(rec, ["actionLabel"], "Review"),
      severity: normalizeSeverity(pickStr(rec, ["severity"]), count),
    };
  });

  return {
    businessDate,
    currentMonthLabel,
    kpis: {
      openAr,
      openInvoiceCount,
      activeDebtorCount,
      pastDueAr,
      overdueInvoiceCount,
      overdueCustomerCount,
      pastDueSharePct,
      collectionsThisMonth,
      collectionsCashBankAmount,
      collectionsCwtAmount,
      monthlyReceiptCount,
      checksOnHandAmount,
      checksOnHandCount,
      datedCheckCount,
      postDatedCheckCount,
    },
    agingBuckets,
    billingVsCollections,
    topOverdueCustomers,
    alerts,
  };
}

export async function fetchARCollectionsDashboard(
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<ARCollectionsDashboardData> {
  const url = forceRefresh ? `${API}?refresh=true` : API;
  const res = await fetch(url, { cache: "no-store", signal });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(extractError(raw, "Failed to load AR & collections dashboard."));
  }
  return normalizeDashboardPayload(raw);
}
