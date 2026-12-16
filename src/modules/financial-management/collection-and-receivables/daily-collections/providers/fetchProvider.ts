import type {
  DailyCollectionReceipt,
  DailyCollectionsData,
  DailyCollectionsTrendPoint,
  PaymentChannelItem,
  TurnoverRow,
} from "../types";

const API = "/api/fm/collection-and-receivables/daily-collections";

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

const CHANNEL_COLOR_MAP: Record<string, string> = {
  cash: "#0d9488",
  check: "#4f46e5",
  "bank transfer": "#0284c7",
  bank_transfer: "#0284c7",
  card: "#9333ea",
  "e-wallet": "#db2777",
  ewallet: "#db2777",
};

function getChannelColor(label: string): string {
  const key = label.toLowerCase();
  for (const [k, color] of Object.entries(CHANNEL_COLOR_MAP)) {
    if (key.includes(k)) return color;
  }
  return "#0d9488";
}

function extractDayLabel(dateStr: string): string {
  const iso = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[3];
  const d = new Date(dateStr);
  if (!Number.isNaN(d.getTime())) {
    return String(d.getDate()).padStart(2, "0");
  }
  return dateStr.slice(-2);
}

function normalizeDailyCollections(
  raw: unknown,
  requestedDate: string,
): DailyCollectionsData {
  const root = asRecord(unwrapData(raw));
  const summaryRec = asRecord(root.summary || root.kpis || root.totals || root);
  const selectedDate = pickStr(root, ["date", "businessDate", "selectedDate"], requestedDate);

  const rawReceipts = asArray(root.receipts || root.collections || root.items);
  const receipts: DailyCollectionReceipt[] = rawReceipts.map((item, idx) => {
    const rec = asRecord(item);
    return {
      id: pickStr(rec, ["id", "collectionNo", "crNo"], `rcpt-${idx}`),
      collectionNo: pickStr(rec, ["collectionNo", "collection_no", "crNo", "receiptNo"]),
      customerName: pickStr(rec, ["customerName", "customer_name", "customer"]),
      channel: pickStr(rec, ["channel", "paymentChannel", "method", "paymentMethod"]),
      cashAmount: pickNum(rec, ["cashAmount", "cash", "cashCollected", "amount"]),
      cwtAmount: pickNum(rec, ["cwtAmount", "cwt", "taxWithheld"]),
      status: pickStr(rec, ["status"], "Posted"),
    };
  });

  const postedReceipts = receipts.filter(
    (r) =>
      !r.status.toLowerCase().includes("void") &&
      !r.status.toLowerCase().includes("dishonor") &&
      !r.status.toLowerCase().includes("revers"),
  );
  const reversedReceipts = receipts.filter(
    (r) =>
      r.status.toLowerCase().includes("void") ||
      r.status.toLowerCase().includes("dishonor") ||
      r.status.toLowerCase().includes("revers"),
  );

  const cashAndBankCollected = pickNum(
    summaryRec,
    ["cashAndBankCollected", "cashBankCollected", "cashCollected", "cashTotal"],
    postedReceipts.reduce((s, r) => s + r.cashAmount, 0),
  );
  const receiptCount = pickNum(
    summaryRec,
    ["receiptCount", "postedCount", "count"],
    postedReceipts.length,
  );
  const cwtReceived = pickNum(
    summaryRec,
    ["cwtReceived", "cwtTotal", "cwtAmount", "cwt2307"],
    postedReceipts.reduce((s, r) => s + r.cwtAmount, 0),
  );
  const totalSettled = pickNum(
    summaryRec,
    ["totalSettled", "settledTotal", "grandTotal"],
    cashAndBankCollected + cwtReceived,
  );
  const reversedToday = pickNum(
    summaryRec,
    ["reversedToday", "reversedAmount", "voidedAmount"],
    reversedReceipts.reduce((s, r) => s + r.cashAmount + r.cwtAmount, 0),
  );
  const reversedCount = pickNum(
    summaryRec,
    ["reversedCount", "voidedCount"],
    reversedReceipts.length,
  );

  // Last 14 days
  const rawTrend = asArray(
    root.last14Days || root.last_14_days || root.dailyTrend || root.trend || root.history,
  );
  const last14Days: DailyCollectionsTrendPoint[] = rawTrend.map((item) => {
    const rec = asRecord(item);
    const d = pickStr(rec, ["date", "day", "businessDate"]);
    return {
      date: d,
      dayLabel: pickStr(rec, ["dayLabel", "label"], extractDayLabel(d)),
      totalSettled: pickNum(rec, ["totalSettled", "total", "amount", "value"]),
      isSelected:
        typeof rec.isSelected === "boolean"
          ? rec.isSelected
          : d === selectedDate,
    };
  });

  // Payment channels
  const rawChannels = asArray(
    root.byPaymentChannel || root.by_payment_channel || root.paymentChannels || root.channels,
  );
  let byPaymentChannel: PaymentChannelItem[] = rawChannels.map((item, idx) => {
    const rec = asRecord(item);
    const label = pickStr(rec, ["label", "channel", "name", "method"], `Channel ${idx + 1}`);
    return {
      key: pickStr(rec, ["key", "code"], label.toLowerCase()),
      label,
      receiptCount: pickNum(rec, ["receiptCount", "count", "receipts"]),
      amount: pickNum(rec, ["amount", "total", "value"]),
      color: getChannelColor(label),
    };
  });

  if (byPaymentChannel.length === 0) {
    const defaults = ["Cash", "Check", "Bank Transfer", "Card", "E-Wallet"];
    byPaymentChannel = defaults.map((label) => {
      const matching = postedReceipts.filter(
        (r) => r.channel.toLowerCase() === label.toLowerCase(),
      );
      return {
        key: label.toLowerCase(),
        label,
        receiptCount: matching.length,
        amount: matching.reduce((s, r) => s + r.cashAmount, 0),
        color: getChannelColor(label),
      };
    });
  }

  // Turnover to other modules
  const turnoverRec = asRecord(
    root.turnover || root.turnoverToOtherModules || root.handoffs || root.moduleTurnover,
  );
  const rawTurnoverList = asArray(
    root.turnoverItems || turnoverRec.items || turnoverRec.rows,
  );

  let turnoverItems: TurnoverRow[] = [];
  if (rawTurnoverList.length > 0) {
    const dotPalette = ["#0d9488", "#4f46e5", "#d97706", "#0284c7"];
    turnoverItems = rawTurnoverList.map((item, idx) => {
      const rec = asRecord(item);
      const count = pickNum(rec, ["receiptCount", "count"]);
      const mod = pickStr(rec, ["module", "targetModule", "subtitle"]);
      const subtitle = mod
        ? mod.includes("receipt")
          ? mod
          : `${mod} · ${count} receipt(s)`
        : `${count} receipt(s)`;
      return {
        key: pickStr(rec, ["key", "id"], `turnover-${idx}`),
        title: pickStr(rec, ["title", "label", "name"]),
        subtitle,
        amount: pickNum(rec, ["amount", "total", "value"]),
        dotColor: dotPalette[idx % dotPalette.length],
      };
    });
  } else {
    const cashDeposit = asRecord(turnoverRec.cashToBeDeposited || turnoverRec.cashDeposit);
    const datedChecks = asRecord(turnoverRec.datedChecks);
    const pdc = asRecord(turnoverRec.postDatedChecks || turnoverRec.pdc);
    const bankDirect = asRecord(
      turnoverRec.bankTransferCardEWallet ||
        turnoverRec.alreadyInBank ||
        turnoverRec.electronic,
    );

    turnoverItems = [
      {
        key: "cash-deposit",
        title: "Cash to be deposited",
        subtitle: `Deposit module · ${pickNum(cashDeposit, ["receiptCount", "count"])} receipt(s)`,
        amount: pickNum(cashDeposit, ["amount", "total"], 0),
        dotColor: "#0d9488",
      },
      {
        key: "dated-checks",
        title: "Dated checks",
        subtitle: `Check Clearing module · ${pickNum(datedChecks, ["receiptCount", "count"])} receipt(s)`,
        amount: pickNum(datedChecks, ["amount", "total"], 0),
        dotColor: "#4f46e5",
      },
      {
        key: "post-dated-checks",
        title: "Post-dated checks",
        subtitle: `Check Clearing module · ${pickNum(pdc, ["receiptCount", "count"])} receipt(s)`,
        amount: pickNum(pdc, ["amount", "total"], 0),
        dotColor: "#d97706",
      },
      {
        key: "bank-direct",
        title: "Bank transfer, card & e-wallet",
        subtitle: `Already in bank · ${pickNum(bankDirect, ["receiptCount", "count"])} receipt(s)`,
        amount: pickNum(bankDirect, ["amount", "total"], 0),
        dotColor: "#0284c7",
      },
    ];
  }

  const turnoverCwtAmount = pickNum(
    turnoverRec,
    ["cwtCertificates", "cwtAmount", "cwt"],
    cwtReceived,
  );

  return {
    date: selectedDate,
    summary: {
      cashAndBankCollected,
      receiptCount,
      cwtReceived,
      totalSettled,
      reversedToday,
      reversedCount,
    },
    last14Days,
    byPaymentChannel,
    turnoverItems,
    turnoverCwtAmount,
    receipts,
  };
}

export async function fetchDailyCollections(
  date?: string,
): Promise<DailyCollectionsData> {
  const sp = new URLSearchParams();
  if (date) sp.set("date", date);
  const url = sp.toString() ? `${API}?${sp.toString()}` : API;

  const res = await fetch(url, { cache: "no-store" });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(extractError(raw, "Failed to load daily collections."));
  }
  return normalizeDailyCollections(raw, date || "2026-11-21");
}
