import "server-only";

import {
  extractIsoDate,
  CustomerMasterlistHttpError,
  directusRequest,
  parseFlag,
  toCents,
  type AuthenticatedActor,
  type DirectusConfig,
} from "../../customer-masterlist/server/directusClient";
import type {
  AgingRecord,
  CollectionFollowUpsData,
  CollectionFollowUpRecord,
  FollowUpCustomerRecord,
  PeriodCloseEclData,
  SubscriptionPlansData,
  WorkflowActorView,
} from "../production";
import { periodCloseCapability, ledgerCloseChecks, readRevenueRecognition, readWriteoffs } from "../../period-close-ecl/server/period-close-ecl";
import { selectedPeriod, receiptBusinessDate } from "../../period-close-ecl/domain/period";

async function fetchDirectusRows<T>(config: DirectusConfig, path: string): Promise<T[]> {
  const response = await directusRequest<T[]>(config, path);
  if (!Array.isArray(response.data)) throw new CustomerMasterlistHttpError("Required workflow evidence did not return a row array.", 503);
  return response.data;
}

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
  payment_terms?: number | string | null;
}

interface RawPayment {
  invoice_id: number | string | null;
  paid_amount?: number | string | null;
  date_paid?: string | null;
}

interface RawPaymentTerm {
  id?: number | string | null;
  payment_days?: number | string | null;
}

interface RawCommitment {
  id: number | string;
  invoice_id?: number | string | null;
  invoice_no?: string | null;
  customer_code?: string | null;
  commitment_date?: string | null;
  commitment_type?: string | null;
  status?: string | null;
  committed_amount?: number | string | null;
  assigned_to?: number | string | null;
  created_at?: string | null;
  resolved_at?: string | null;
}

interface RawFollowUpNote {
  commitment_id?: number | string | null;
  note_text?: string | null;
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

function addDaysIso(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + Math.max(0, Math.trunc(days)));
  return result.toISOString().slice(0, 10);
}

export async function readSubscriptionPlans(
  config: DirectusConfig,
  actor: AuthenticatedActor & WorkflowActorView,
): Promise<SubscriptionPlansData> {
  // Missing tenant scope must never become an unrestricted service-token read.
  const rows = actor.companyId ? await fetchDirectusRows<RawPlan>(
    config,
    `items/ar_subscription_plans?fields=id,plan_name,description,is_custom_pricing,monthly_price_cents,allowed_cycles,status&sort=plan_name&limit=-1&filter[company_id][_eq]=${actor.companyId}`,
  ) : [];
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
    capabilities: { canEdit: !!actor.companyId && (actor.isAdmin || ["FM"].includes(actor.role)) },
  };
}

async function readAging(config: DirectusConfig, actor: AuthenticatedActor & WorkflowActorView, cutoff?: string) {
  const businessDate = cutoff ?? actor.businessDate;
  const evidence: string[] = [];
  // Administrators can review the complete receivables ledger. Non-admin users
  // remain scoped to the customer company_code assigned to their account.
  const customerFilter = actor.companyId && !actor.isAdmin ? `&filter[company_code][_eq]=${actor.companyId}` : "";
  const [customers, invoices, payments, paymentTerms, policies, penalties] = await Promise.all([
    fetchDirectusRows<RawCustomer>(
      config,
      `items/customer?fields=id,customer_code,customer_name,customer_email,contact_number,company_code&limit=-1${customerFilter}`,
    ),
    fetchDirectusRows<RawInvoice>(
      config,
      "items/sales_invoice?fields=invoice_id,invoice_no,customer_code,invoice_date,due_date,payment_terms,payment_status,transaction_status,total_amount,net_amount,gross_amount,invoice_type&sort=-due_date&limit=-1",
    ).catch(() => {
      evidence.push("Sales invoice records cannot be read; historical aging cannot be certified.");
      return [];
    }),
    fetchDirectusRows<RawPayment>(
      config,
      `items/sales_invoice_payments?fields=invoice_id,paid_amount${cutoff ? ",date_paid" : ""}&limit=-1`,
    ),
    fetchDirectusRows<RawPaymentTerm>(config, "items/payment_terms?fields=id,payment_days&limit=-1").catch(() => {
      evidence.push("Payment terms cannot be read; missing due dates cannot be derived.");
      return [];
    }),
    fetchDirectusRows<{ customer_id: number; company_id: number; late_penalty_rate_bps?: number | null }>(config, "items/ar_collection_customer_policies?fields=customer_id,company_id,late_penalty_rate_bps&limit=-1").catch(() => { evidence.push("Customer penalty policies cannot be read."); return []; }),
    fetchDirectusRows<{ invoice_id: number; assessment_period: string }>(config, `items/ar_collection_invoice_penalties?fields=invoice_id,assessment_period&filter[assessment_period][_eq]=${businessDate.slice(0, 7)}&limit=-1`).catch(() => { evidence.push("Existing monthly penalty assessments cannot be read."); return []; }),
  ]);
  const paymentDaysById = new Map(paymentTerms.map((term) => [String(term.id), Math.max(0, Math.trunc(Number(term.payment_days ?? 0)))]));
  const customersByCode = new Map(customers.map((customer) => [String(customer.customer_code || ""), customer]));
  const relevantInvoiceIds = new Set(invoices.filter(invoice => (!actor.companyId || customersByCode.has(String(invoice.customer_code || "")))
    && (!cutoff || !invoice.invoice_date || (extractIsoDate(invoice.invoice_date) ?? "") <= cutoff)).map(invoice => Number(invoice.invoice_id)));
  const paidByInvoice = new Map<number, number>();
  for (const payment of payments) {
    const id = Number(payment.invoice_id);
    if (!relevantInvoiceIds.has(id)) continue;
    const paymentDate = receiptBusinessDate(payment.date_paid);
    if (cutoff && !paymentDate) { evidence.push("Undated invoice payments prevent a complete historical cutoff."); continue; }
    if (cutoff && paymentDate! > cutoff) continue;
    if (Number.isSafeInteger(id)) paidByInvoice.set(id, (paidByInvoice.get(id) || 0) + toCents(payment.paid_amount));
  }
  let missingInvoiceNumbers = 0;
  let draftCount = 0;
  const rows: AgingRecord[] = [];
  for (const invoice of invoices) {
    const code = String(invoice.customer_code || "");
    if (actor.companyId && !customersByCode.has(code)) continue;
    const invoiceDate = receiptBusinessDate(invoice.invoice_date);
    if (cutoff && !invoiceDate) { evidence.push("Invoices without an invoice date cannot be placed at the historical cutoff."); continue; }
    if (cutoff && invoiceDate! > cutoff) continue;
    if (!invoice.invoice_no?.trim()) missingInvoiceNumbers++;
    const status = `${invoice.transaction_status || ""} ${invoice.payment_status || ""}`.toUpperCase();
    if (status.includes("DRAFT")) {
      draftCount++;
      if ((paidByInvoice.get(Number(invoice.invoice_id)) || 0) > 0) evidence.push("Paid draft invoices require reconciliation before closing; they are not automatically posted or voided.");
    }
    if (cutoff && cutoff < actor.businessDate && /VOID|CANCEL/.test(status)) evidence.push("Historical cancellation/void dates are unavailable; prior balances cannot be fully reconstructed.");
    if ([...excludedStatuses].some((excluded) => status.includes(excluded))) continue;
    // Linked memos do not replace the original invoice principal. Memo records
    // are separate documents and are never added to the monthly penalty basis.
    const total = Math.max(0, toCents(invoice.total_amount ?? invoice.net_amount ?? invoice.gross_amount));
    const open = Math.max(0, total - (paidByInvoice.get(Number(invoice.invoice_id)) || 0));
    if (!open) continue;
    const storedDueDate = receiptBusinessDate(invoice.due_date);
    if (invoice.due_date && !storedDueDate) evidence.push("An invalid invoice due date prevents certified aging.");
    const termDays = paymentDaysById.get(String(invoice.payment_terms));
    const derivedDueDate = !storedDueDate && invoiceDate && termDays !== undefined ? addDaysIso(invoiceDate, termDays) : null;
    if (!storedDueDate && !derivedDueDate) evidence.push("Some open invoices have no due date or usable payment terms; aging cannot certify a close.");
    const dueDate = storedDueDate || derivedDueDate || invoiceDate;
    const daysOverdue = dueDate
      ? Math.max(0, Math.floor((Date.parse(`${businessDate}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000))
      : 0;
    const customer = customersByCode.get(code);
    const applicablePolicies = policies.filter(row => Number(row.customer_id) === Number(customer?.id) && (!actor.companyId || Number(row.company_id) === actor.companyId));
    if (applicablePolicies.length > 1) evidence.push("Duplicate customer penalty policies require reconciliation.");
    const penaltyRateBps = applicablePolicies[0]?.late_penalty_rate_bps;
    if (penaltyRateBps !== null && penaltyRateBps !== undefined && (!Number.isSafeInteger(Number(penaltyRateBps)) || Number(penaltyRateBps) < 0)) evidence.push("Invalid customer penalty rates prevent certified assessment.");
    rows.push({
      invoiceId: Number(invoice.invoice_id),
      customerId: customer?.id,
      penaltyEligible: !/DEBIT[ _-]?MEMO/i.test(String(invoice.invoice_type || "")),
      penaltyRateBps: penaltyRateBps === null || penaltyRateBps === undefined ? undefined : Number(penaltyRateBps),
      penaltyAssessedPeriod: penalties.some(row => Number(row.invoice_id) === Number(invoice.invoice_id) && row.assessment_period === businessDate.slice(0, 7)) ? businessDate.slice(0, 7) : undefined,
      invoiceNo: invoice.invoice_no || String(invoice.invoice_id),
      customerName: customer?.customer_name || code || "Unknown customer",
      customerCode: code,
      dueDate,
      daysOverdue,
      openAmountCents: open,
    });
  }
  return { businessDate, rows, customers, evidence: [...new Set(evidence)], missingInvoiceNumbers, draftCount };
}

export async function readCollectionFollowUps(
  config: DirectusConfig,
  actor: AuthenticatedActor & WorkflowActorView,
): Promise<CollectionFollowUpsData> {
  const { businessDate, rows, customers } = await readAging(config, actor);
  const customerCodes = new Set(rows.map((row) => row.customerCode));
  const [commitments, notes] = await Promise.all([
    fetchDirectusRows<RawCommitment>(config, "items/ar_collection_commitments?fields=id,invoice_id,invoice_no,customer_code,commitment_date,commitment_type,status,committed_amount,assigned_to,created_at,resolved_at&sort=-created_at&limit=-1"),
    fetchDirectusRows<RawFollowUpNote>(config, "items/ar_collection_notes?fields=commitment_id,note_text&sort=-created_at&limit=-1"),
  ]);
  const noteCounts = new Map<string, number>();
  const latestNotes = new Map<string, string>();
  for (const note of notes) {
    if (note.commitment_id !== null && note.commitment_id !== undefined) {
      const key = String(note.commitment_id);
      noteCounts.set(key, (noteCounts.get(key) || 0) + 1);
      if (!latestNotes.has(key)) latestNotes.set(key, note.note_text || "");
    }
  }
  const followUps: CollectionFollowUpRecord[] = commitments
    .filter((commitment) => customerCodes.has(String(commitment.customer_code || "")))
    .map((commitment) => {
      const noteText = latestNotes.get(String(commitment.id)) || "";
      const line = (label: string) => noteText.split("\n").find((value) => value.startsWith(`${label}: `))?.slice(label.length + 2) || "";
      return {
      id: String(commitment.id),
      invoiceId: commitment.invoice_id == null ? null : Number(commitment.invoice_id),
      invoiceNo: commitment.invoice_no || "",
      customerCode: String(commitment.customer_code || ""),
      commitmentDate: extractIsoDate(commitment.commitment_date) || "",
      commitmentType: commitment.commitment_type || "full",
      status: commitment.status || "pending",
      committedAmountCents: toCents(commitment.committed_amount),
      assignedTo: commitment.assigned_to == null ? null : Number(commitment.assigned_to),
      createdAt: commitment.created_at || null,
      resolvedAt: commitment.resolved_at || null,
      noteCount: noteCounts.get(String(commitment.id)) || 0,
      channel: line("Channel"),
      contactPerson: line("Contact"),
      outcome: line("Outcome"),
      noteText: noteText.split("\n").filter((value) => !/^(Follow-up date|Channel|Contact|Outcome|Next follow-up): /.test(value)).join("\n"),
    }; });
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
      invoices: [],
    };
    current.openAmountCents += row.openAmountCents;
    current.overdueAmountCents += row.openAmountCents;
    current.overdueInvoiceCount += 1;
    current.invoices.push({
      invoiceId: row.invoiceId || 0,
      invoiceNo: row.invoiceNo,
      openAmountCents: row.openAmountCents,
      dueDate: row.dueDate,
      daysOverdue: row.daysOverdue,
    });
    if (row.dueDate && (!current.oldestDueDate || row.dueDate < current.oldestDueDate)) current.oldestDueDate = row.dueDate;
    byCode.set(row.customerCode, current);
  }
  return {
    available: true,
    actor: actorView(actor),
    businessDate,
    customers: [...byCode.values()].sort((a, b) => b.overdueAmountCents - a.overdueAmountCents),
    followUps,
    capabilities: {
      canLog: actor.isAdmin || ["AR", "FM"].includes(actor.role),
      reason: actor.isAdmin || ["AR", "FM"].includes(actor.role)
        ? "Log a contact outcome or payment promise for the overdue invoices assigned to this account."
        : "Your role is not authorized to log AR follow-ups.",
    },
  };
}

export async function readPeriodCloseEcl(
  config: DirectusConfig,
  actor: AuthenticatedActor & WorkflowActorView,
  requestedPeriod?: unknown,
): Promise<PeriodCloseEclData> {
  let selection;
  try { selection = selectedPeriod(requestedPeriod, actor.businessDate); }
  catch (error) { throw new CustomerMasterlistHttpError((error as Error).message, 422); }
  const { period, asOfDate } = selection;
  const [{ rows, customers, evidence, missingInvoiceNumbers, draftCount }, capability, ledgerChecks, approvals, drafts, recognition, writeoffs] = await Promise.all([
    readAging(config, actor, asOfDate),
    periodCloseCapability(config, actor, period),
    ledgerCloseChecks(config, actor, asOfDate),
    fetchDirectusRows<Record<string, unknown>>(config, "items/ar_collection_approvals?fields=*&limit=-1").catch(() => null),
    fetchDirectusRows<Record<string, unknown>>(config, "items/ar_collection_drafts?fields=id,customer_id,status,pouch_id.business_date,pouch_id.company_id&limit=-1").catch(() => null),
    readRevenueRecognition(config, actor, asOfDate).catch(() => ({ schedules: [], dueCents: 0, blockers: ["Authoritative revenue recognition records unavailable."], canManage: false })),
    readWriteoffs(config, actor).catch(() => null),
  ]);
  const customerIds = new Set(customers.map(row => Number(row.id)));
  const pending = approvals?.filter(row => (!row.requested_at || String(row.requested_at).slice(0, 10) <= asOfDate)
    && (String(row.status).toUpperCase() === "PENDING" || (row.decided_at && String(row.decided_at).slice(0, 10) > asOfDate))
    && (!actor.companyId || customerIds.has(Number(row.customer_id))));
  const pendingWriteoffs = writeoffs?.filter(row => String(row.recommended_at ?? row.created_at ?? "").slice(0, 10) <= asOfDate && !["POSTED", "REJECTED", "CANCELLED"].includes(row.status.toUpperCase())).length ?? 0;
  const openDrafts = drafts?.filter(row => {
    const pouch = typeof row.pouch_id === "object" && row.pouch_id ? row.pouch_id as Record<string, unknown> : null;
    return (!actor.companyId || customerIds.has(Number(row.customer_id))) && (!pouch?.business_date || String(pouch.business_date).slice(0, 10) <= asOfDate)
      && !["POSTED", "VOID", "VOIDED", "CANCELLED", "CANCELED"].includes(String(row.status).toUpperCase());
  });
  const checks: PeriodCloseEclData["checks"] = [
    ledgerChecks[0],
    { key: "invoice-numbers", label: "Invoice numbers", status: missingInvoiceNumbers ? "blocked" : "passed", detail: `${missingInvoiceNumbers} invoice(s) missing their document number.` },
    { key: "approvals", label: "Pending approvals", status: approvals === null || writeoffs === null ? "unknown" : pending?.length || pendingWriteoffs ? "blocked" : "passed", detail: approvals === null || writeoffs === null ? "Approval or write-off records are not readable." : `${pending?.length ?? 0} pending collection approval(s), ${pendingWriteoffs} unresolved write-off(s) through the cutoff.` },
    { key: "drafts", label: "Unposted collection drafts", status: drafts === null ? "unknown" : openDrafts?.length ? "blocked" : "passed", detail: drafts === null ? "Collection draft records are not readable." : `${openDrafts?.length ?? 0} unposted collection draft(s) through the cutoff. ${draftCount} invoice draft(s) are excluded from aging, not automatically posted or voided.` },
    ledgerChecks[1],
    { key: "ecl", label: "ECL review", status: "unknown", detail: capability.ecl.configured ? "Run and review an assessment for this selected period." : "No effective ECL policy exists at this cutoff." },
  ];
  const blocked = [...evidence, ...checks.filter(check => check.status !== "passed" && check.key !== "ecl").map(check => `${check.label}: ${check.detail}`)];
  capability.blockers.push(...blocked);
  if (blocked.length) {
    capability.canPost = false;
    capability.reason = capability.blockers[0];
  }
  if (evidence.length) capability.canAssess = false;
  const labels = ["Current (0)", "1-30 days", "31-60 days", "61-90 days", "90+ days"];
  const amounts = [0, 0, 0, 0, 0];
  for (const row of rows) {
    const index = row.daysOverdue === 0 ? 0 : row.daysOverdue <= 30 ? 1 : row.daysOverdue <= 60 ? 2 : row.daysOverdue <= 90 ? 3 : 4;
    amounts[index] += row.openAmountCents;
  }
  return {
    available: true,
    actor: actorView(actor),
    businessDate: actor.businessDate,
    recognition,
    writeoffs: writeoffs ?? [],
    writeoffsAvailable: writeoffs !== null,
    sourceBlockers: evidence,
    period,
    asOfDate,
    checks,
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
