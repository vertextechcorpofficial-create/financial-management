import type {
  BulkCandidate,
  CustomerOption,
  SendBulkStatementPayload,
  SendStatementPayload,
  StatementAging,
  StatementCustomerInfo,
  StatementLedgerLine,
  StatementOfAccountData,
  StatementOpenInvoice,
  StatementSentRecord,
} from "../types";
import { formatDateMMDDYYYY } from "../utils/formatters";

const API = "/api/fm/collection-and-receivables/statement-of-account";

type AnyRecord = Record<string, unknown>;

function asRecord(value: unknown): AnyRecord {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as AnyRecord;
  }
  return {};
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return [];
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
    if (val === null || val === undefined || val === "") continue;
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

export async function fetchCustomers(): Promise<CustomerOption[]> {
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
      const id = pickStr(rec, ["customerId", "customer_id", "id", "code", "customerCode"]);
      const name = pickStr(rec, ["customerName", "customer_name", "name", "registeredName"], id);
      return {
        id,
        name,
        tin: pickStr(rec, ["tin", "taxId", "vatTin"]),
        address: pickStr(rec, ["address", "businessAddress"]),
        email: pickStr(rec, ["email", "billingEmail"]),
        terms: pickStr(rec, ["terms", "paymentTerms"]),
        vatStatus: pickStr(rec, ["vatStatus", "taxStatus", "vatType"]),
        balanceDue: pickNullableNum(rec, ["balanceDue", "netAmountDue", "balance"]) ?? undefined,
      };
    })
    .filter((c) => c.id.length > 0);
}

function normalizeAging(rawAging: unknown): StatementAging {
  if (Array.isArray(rawAging)) {
    const aging: StatementAging = {
      current: 0,
      days1To30: 0,
      days31To60: 0,
      days61To90: 0,
      over90: 0,
    };
    for (const item of rawAging) {
      const rec = asRecord(item);
      const label = pickStr(rec, ["label", "bucket", "key", "name"]).toLowerCase();
      const amount = pickNum(rec, ["amount", "value", "balance", "total"]);
      if (label.includes("current")) aging.current = amount;
      else if (label.includes("1") && label.includes("30")) aging.days1To30 = amount;
      else if (label.includes("31") && label.includes("60")) aging.days31To60 = amount;
      else if (label.includes("61") && label.includes("90")) aging.days61To90 = amount;
      else if (label.includes("90") || label.includes("over")) aging.over90 = amount;
    }
    return aging;
  }

  const rec = asRecord(rawAging);
  return {
    current: pickNum(rec, ["current", "currentAmount", "notDue"]),
    days1To30: pickNum(rec, ["days1To30", "days_1_30", "d1_30", "bucket1To30", "1_30", "1-30"]),
    days31To60: pickNum(rec, ["days31To60", "days_31_60", "d31_60", "bucket31To60", "31_60", "31-60"]),
    days61To90: pickNum(rec, ["days61To90", "days_61_90", "d61_90", "bucket61To90", "61_90", "61-90"]),
    over90: pickNum(rec, ["over90", "over_90", "daysOver90", "over90Days", "90+"]),
  };
}

function normalizeStatement(raw: unknown): StatementOfAccountData {
  const root = asRecord(unwrapData(raw));
  const custRec = asRecord(root.customer || root.account || root);
  const summaryRec = asRecord(root.summary || root.kpis || root.totals || root);

  const asOfRaw = pickStr(root, ["asOf", "as_of", "asOfDate", "statementDate", "date"]);
  const asOfLabel = asOfRaw
    ? `As of ${formatDateMMDDYYYY(asOfRaw)} PHT`
    : "As of today PHT";

  const customer: StatementCustomerInfo = {
    id: pickStr(custRec, ["customerId", "customer_id", "id", "code", "accountNo"]),
    name: pickStr(custRec, ["customerName", "customer_name", "name", "registeredName"], "Unknown Customer"),
    address: pickStr(custRec, ["address", "businessAddress", "billingAddress"]),
    tin: pickStr(custRec, ["tin", "taxId", "vatTin"]),
    vatStatus: pickStr(custRec, ["vatStatus", "taxStatus", "vatType", "vatRegistration"]),
    terms: pickStr(custRec, ["terms", "paymentTerms", "paymentTermsLabel"]),
    email: pickStr(custRec, ["email", "billingEmail", "contactEmail"]),
  };

  const receivableBalance = pickNum(summaryRec, [
    "receivableBalance",
    "receivable_balance",
    "totalReceivable",
    "grossReceivable",
    "receivable",
  ]);
  const unappliedCredits = pickNum(summaryRec, [
    "unappliedCredits",
    "unapplied_credits",
    "credits",
    "advances",
  ]);
  const netAmountDue = pickNum(
    summaryRec,
    ["netAmountDue", "net_amount_due", "netDue", "balanceDue", "totalAmountDue"],
    Math.max(0, receivableBalance - unappliedCredits),
  );
  const paidLast90Days = pickNum(summaryRec, [
    "paidLast90Days",
    "paid_last_90_days",
    "paid90Days",
    "collectedLast90Days",
  ]);

  const aging = normalizeAging(root.aging || root.agingBuckets || root.agingSummary || summaryRec.aging);

  const rawLines = asArray(
    root.lines || root.ledger || root.transactions || root.entries || root.statementLines,
  );
  const lines: StatementLedgerLine[] = rawLines.map((item, idx) => {
    const rec = asRecord(item);
    const charges = pickNullableNum(rec, ["charges", "charge", "debit", "debitAmount"]);
    const paymentsCredits = pickNullableNum(rec, [
      "paymentsCredits",
      "payments_credits",
      "payment",
      "credit",
      "creditAmount",
    ]);
    return {
      id: pickStr(rec, ["id", "lineId"], `line-${idx}`),
      date: pickStr(rec, ["date", "transactionDate", "postingDate", "docDate"]),
      documentNo: pickStr(rec, ["documentNo", "document", "docNo", "referenceNo", "refNo"]),
      title: pickStr(rec, ["title", "type", "documentType", "category", "description"]),
      subtitle: pickStr(rec, ["subtitle", "details", "memo", "remarks", "descriptionDetail"]),
      charges: charges !== null && charges !== 0 ? charges : null,
      paymentsCredits:
        paymentsCredits !== null && paymentsCredits !== 0 ? paymentsCredits : null,
      runningBalance: pickNum(rec, ["runningBalance", "running_balance", "balance"]),
    };
  });

  const rawOpenInvoices = asArray(
    root.openInvoices || root.open_invoices || root.unpaidInvoices || root.printableInvoices || root.invoices,
  );
  const openInvoices: StatementOpenInvoice[] = rawOpenInvoices.map((item, idx) => {
    const rec = asRecord(item);
    const amount = pickNum(rec, ["amount", "invoiceAmount", "totalAmount", "charges"]);
    const paid = pickNum(rec, ["paid", "paidAmount", "creditsApplied", "payments"]);
    const balance = pickNum(rec, ["balance", "balanceDue", "outstanding"], Math.max(0, amount - paid));
    const docNo = pickStr(rec, ["documentNo", "invoiceNo", "docNo", "referenceNo"]);
    const desc = pickStr(rec, ["description", "memo", "details", "title"]);
    return {
      id: pickStr(rec, ["id"], `inv-${idx}`),
      documentNo: docNo,
      description: desc ? (docNo && !desc.startsWith(docNo) ? `${docNo} — ${desc}` : desc) : docNo,
      date: pickStr(rec, ["date", "invoiceDate", "docDate"]),
      dueDate: pickStr(rec, ["dueDate", "due_date"]),
      amount,
      paid,
      balance,
    };
  });

  const rawSent = asArray(
    root.statementsSent || root.statements_sent || root.sentStatements || root.sentHistory || root.deliveries,
  );
  const statementsSent: StatementSentRecord[] = rawSent.map((item, idx) => {
    const rec = asRecord(item);
    return {
      id: pickStr(rec, ["id", "deliveryId", "logId"], `sent-${idx}`),
      sentAt: pickStr(rec, ["sentAt", "sent_at", "createdAt", "date"]),
      channel: pickStr(rec, ["channel", "method", "deliveryChannel"], "Email"),
      to: pickStr(rec, ["to", "recipient", "sentTo"]),
      cc: pickStr(rec, ["cc"]),
      subject: pickStr(rec, ["subject"]),
      message: pickStr(rec, ["message", "note"]),
      sentBy: pickStr(rec, ["sentBy", "sent_by", "createdBy", "user"]),
      asOf: pickStr(rec, ["asOf", "as_of"]),
    };
  });

  return {
    asOf: asOfRaw,
    asOfLabel,
    customer,
    summary: {
      receivableBalance,
      unappliedCredits,
      netAmountDue,
      paidLast90Days,
    },
    aging,
    lines,
    openInvoices,
    statementsSent,
  };
}

export async function fetchStatementOfAccount(
  customerId?: string,
): Promise<StatementOfAccountData> {
  const sp = new URLSearchParams();
  if (customerId) sp.set("customerId", customerId);
  const url = sp.toString() ? `${API}?${sp.toString()}` : API;

  const res = await fetch(url, { cache: "no-store" });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(extractError(raw, "Failed to load statement of account."));
  }

  return normalizeStatement(raw);
}

export async function fetchBulkCandidates(): Promise<BulkCandidate[]> {
  const res = await fetch(`${API}?resource=bulk-candidates`, { cache: "no-store" });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(extractError(raw, "Failed to load bulk send candidates."));
  }

  const unwrapped = unwrapData(raw);
  const list = Array.isArray(unwrapped)
    ? unwrapped
    : asArray(asRecord(unwrapped).candidates || asRecord(unwrapped).customers || asRecord(unwrapped).items);

  return list
    .map((item) => {
      const rec = asRecord(item);
      const customerId = pickStr(rec, ["customerId", "customer_id", "id", "code"]);
      return {
        customerId,
        customerName: pickStr(rec, ["customerName", "customer_name", "name"], customerId),
        email: pickStr(rec, ["email", "billingEmail", "to"]),
        balanceDue: pickNum(rec, ["balanceDue", "netAmountDue", "balance", "amountDue"]),
        openInvoicesCount: pickNullableNum(rec, ["openInvoicesCount", "openInvoiceCount", "invoiceCount"]) ?? undefined,
        tin: pickStr(rec, ["tin"]),
      };
    })
    .filter((c) => c.customerId.length > 0);
}

export async function sendStatement(payload: SendStatementPayload): Promise<unknown> {
  const res = await fetch(`${API}?action=send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(extractError(raw, "Failed to send statement of account."));
  }
  return raw;
}

export async function sendBulkStatements(
  payload: SendBulkStatementPayload,
): Promise<unknown> {
  const res = await fetch(`${API}?action=send-bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const raw = await safeJson(res);
  if (!res.ok) {
    throw new Error(extractError(raw, "Failed to send bulk statements."));
  }
  return raw;
}
