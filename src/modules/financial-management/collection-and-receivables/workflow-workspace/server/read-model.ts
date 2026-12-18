import "server-only";

import {
  extractIsoDate,
  fetchDirectusRows,
  parseFlag,
  toCents,
  type AuthenticatedActor,
  type DirectusConfig,
} from "../../customer-masterlist/server/directusClient";
import type {
  AgingRecord,
  CollectionFollowUpsData,
  FollowUpCustomerRecord,
  PeriodCloseEclData,
  SubscriptionPlansData,
  WorkflowActorView,
} from "../production";
import { periodCloseCapability } from "../../period-close-ecl/server/period-close-ecl";

interface RawPlan {
  id: string | number;
  plan_name?: string | null;
  description?: string | null;
  is_custom_pricing?: unknown;
  monthly_price_cents?: number | string | null;
  allowed_cycles?: unknown;
  status?: string | null;
}

interface RawCustomer {
  id: number;
  customer_code?: string | null;
  customer_name?: string | null;
  customer_email?: string | null;
  contact_number?: string | null;
  company_code?: number | string | null;
}

interface RawInvoice {
  invoice_id: number;
  invoice_no?: string | null;
  customer_code?: string | null;
  invoice_date?: string | null;
  due_date?: string | null;
  payment_status?: string | null;
  transaction_status?: string | null;
  total_amount?: number | string | null;
  net_amount?: number | string | null;
  gross_amount?: number | string | null;
  invoice_type?: string | null;
  document_type?: string | null;
  is_debit_memo?: unknown;
}

interface RawPayment {
  invoice_id: number | string | null;
  paid_amount?: number | string | null;
}

const ALL_CYCLES = [1, 3, 6, 12];
const excludedStatuses = new Set([
  "DRAFT",
  "VOID",
  "VOIDED",
  "CANCELLED",
  "CANCELED",
  "NOT FULFILLED",
  "NOT_FULFILLED",
]);

function parseCycles(value: unknown): number[] {
  let values: unknown[] = Array.isArray(value) ? value : [];
  if (!values.length && typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) values = parsed;
    } catch {
      values = value.split(",");
    }
  }
  const cycles = values
    .map((cycle) => {
      const normalized = String(cycle).trim().toUpperCase();
      return ({ MONTHLY: 1, QUARTERLY: 3, SEMI_ANNUAL: 6, ANNUAL: 12 } as Record<string, number>)[normalized] || Number(normalized.replace(/[^0-9]/g, ""));
    })
    .filter((cycle) => ALL_CYCLES.includes(cycle));
  return [...new Set(cycles)].sort((a, b) => a - b);
}

function actorView(actor: AuthenticatedActor & WorkflowActorView): WorkflowActorView {
  return { id: actor.userId, name: actor.userName, role: actor.role, companyId: actor.companyId };
}

export async function readSubscriptionPlans(
  config: DirectusConfig,
  actor: AuthenticatedActor & WorkflowActorView,
): Promise<SubscriptionPlansData> {
  const companyFilter = actor.companyId
    ? `&filter[company_id][_eq]=${actor.companyId}`
    : "";
  const rows = await fetchDirectusRows<RawPlan>(
    config,
    `items/ar_subscription_plans?fields=id,plan_name,description,is_custom_pricing,monthly_price_cents,allowed_cycles,status&sort=plan_name&limit=-1${companyFilter}`,
  );
  return {
    available: true,
    actor: actorView(actor),
    businessDate: new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila" }).format(new Date()),
    plans: rows.map((row) => ({
      id: String(row.id),
      name: row.plan_name?.trim() || String(row.id),
      description: row.description?.trim() || "",
      monthlyPriceCents:
        parseFlag(row.is_custom_pricing) || row.monthly_price_cents === null || row.monthly_price_cents === undefined
          ? null
          : Math.max(0, Math.trunc(Number(row.monthly_price_cents))),
      cycles: parseCycles(row.allowed_cycles),
      status: row.status?.toLowerCase() === "inactive" ? "Inactive" : "Active",
    })),
    capabilities: { canEdit: actor.isAdmin || ["FM"].includes(actor.role) },
  };
}

async function readAging(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView) {
  const customerFilter = actor.companyId ? `&filter[company_code][_eq]=${actor.companyId}` : "";
  const [customers, invoices, payments] = await Promise.all([
    fetchDirectusRows<RawCustomer>(
      config,
      `items/customer?fields=id,customer_code,customer_name,customer_email,contact_number,company_code&limit=-1${customerFilter}`,
    ),
    fetchDirectusRows<RawInvoice>(
      config,
      "items/sales_invoice?fields=invoice_id,invoice_no,customer_code,invoice_date,due_date,payment_status,transaction_status,total_amount,net_amount,gross_amount,invoice_type,document_type,is_debit_memo&sort=-due_date&limit=5000",
    ).catch(() => fetchDirectusRows<RawInvoice>(
      config,
      "items/sales_invoice?fields=invoice_id,invoice_no,customer_code,invoice_date,due_date,payment_status,transaction_status,total_amount,net_amount,gross_amount&sort=-due_date&limit=5000",
    )),
    fetchDirectusRows<RawPayment>(
      config,
      "items/sales_invoice_payments?fields=invoice_id,paid_amount&limit=10000",
    ),
  ]);
  const customersByCode = new Map(customers.map((customer) => [String(customer.customer_code || ""), customer]));
  const paidByInvoice = new Map<number, number>();
  for (const payment of payments) {
    const id = Number(payment.invoice_id);
    if (Number.isSafeInteger(id)) paidByInvoice.set(id, (paidByInvoice.get(id) || 0) + toCents(payment.paid_amount));
  }
  const businessDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila" }).format(new Date());
  const rows: AgingRecord[] = [];
  for (const invoice of invoices) {
    const status = `${invoice.transaction_status || ""} ${invoice.payment_status || ""}`.toUpperCase();
    if ([...excludedStatuses].some((excluded) => status.includes(excluded))) continue;
    const documentType = `${invoice.invoice_type || ""} ${invoice.document_type || ""}`.toUpperCase();
    if (parseFlag(invoice.is_debit_memo) || documentType.includes("DEBIT MEMO") || documentType.includes("DEBIT_MEMO") || status.includes("DEBIT MEMO") || status.includes("DEBIT_MEMO")) continue;
    const code = String(invoice.customer_code || "");
    if (actor.companyId && !customersByCode.has(code)) continue;
    const total = Math.max(0, toCents(invoice.total_amount ?? invoice.net_amount ?? invoice.gross_amount));
    const open = Math.max(0, total - (paidByInvoice.get(invoice.invoice_id) || 0));
    if (!open) continue;
    const dueDate = extractIsoDate(invoice.due_date || invoice.invoice_date);
    const daysOverdue = dueDate
      ? Math.max(0, Math.floor((Date.parse(`${businessDate}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000))
      : 0;
    const customer = customersByCode.get(code);
    rows.push({
      invoiceNo: invoice.invoice_no || String(invoice.invoice_id),
      customerName: customer?.customer_name || code || "Unknown customer",
      customerCode: code,
      dueDate,
      daysOverdue,
      openAmountCents: open,
    });
  }
  return { businessDate, rows, customers };
}

export async function readCollectionFollowUps(
  config: DirectusConfig,
  actor: AuthenticatedActor & WorkflowActorView,
): Promise<CollectionFollowUpsData> {
  const { businessDate, rows, customers } = await readAging(config, actor);
  const byCode = new Map<string, FollowUpCustomerRecord>();
  for (const row of rows) {
    if (!row.daysOverdue) continue;
    const customer = customers.find((candidate) => String(candidate.customer_code || "") === row.customerCode);
    const current = byCode.get(row.customerCode) || {
      id: String(customer?.id || row.customerCode),
      code: row.customerCode,
      name: row.customerName,
      email: customer?.customer_email || "",
      phone: customer?.contact_number || "",
      openAmountCents: 0,
      overdueAmountCents: 0,
      overdueInvoiceCount: 0,
      oldestDueDate: row.dueDate,
    };
    current.openAmountCents += row.openAmountCents;
    current.overdueAmountCents += row.openAmountCents;
    current.overdueInvoiceCount += 1;
    if (row.dueDate && (!current.oldestDueDate || row.dueDate < current.oldestDueDate)) current.oldestDueDate = row.dueDate;
    byCode.set(row.customerCode, current);
  }
  return {
    available: true,
    actor: actorView(actor),
    businessDate,
    customers: [...byCode.values()].sort((a, b) => b.overdueAmountCents - a.overdueAmountCents),
    followUps: [],
    capabilities: {
      canLog: false,
      reason: "No authorized AR follow-up transaction collection is configured. Contact logging is disabled until that server contract is provisioned.",
    },
  };
}

export async function readPeriodCloseEcl(
  config: DirectusConfig,
  actor: AuthenticatedActor & WorkflowActorView,
): Promise<PeriodCloseEclData> {
  const [{ businessDate, rows }, capability] = await Promise.all([
    readAging(config, actor),
    periodCloseCapability(config, actor),
  ]);
  const labels = ["Current (0)", "1-30 days", "31-60 days", "61-90 days", "90+ days"];
  const amounts = [0, 0, 0, 0, 0];
  for (const row of rows) {
    const index = row.daysOverdue === 0 ? 0 : row.daysOverdue <= 30 ? 1 : row.daysOverdue <= 60 ? 2 : row.daysOverdue <= 90 ? 3 : 4;
    amounts[index] += row.openAmountCents;
  }
  return {
    available: true,
    actor: actorView(actor),
    businessDate,
    aging: rows.sort((a, b) => b.openAmountCents - a.openAmountCents),
    buckets: labels.map((label, index) => ({ label, openAmountCents: amounts[index] })),
    ecl: {
      configured: capability.ecl.configured,
      rateCount: capability.ecl.rateCount,
      reason: capability.ecl.reason,
    },
    capabilities: capability,
  };
}
