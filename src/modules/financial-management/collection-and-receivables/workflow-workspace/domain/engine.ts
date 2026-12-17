import type {
  Account,
  Actor,
  Address,
  Approval,
  ApprovalKind,
  ARState,
  CollectionDraft,
  CollectionInput,
  Customer,
  CustomerInput,
  FollowUpInput,
  Invoice,
  InvoiceInput,
  InvoiceKind,
  JournalLine,
  Memo,
  MemoInput,
  PaymentMode,
  PlanInput,
  PrintTemplate,
  Receipt,
  Role,
  Subscription,
  SubscriptionInput,
  Termination,
  VatClass,
} from "../types";
import {
  addDays,
  addMonths,
  cents,
  dateValue,
  daysBetween,
  monthEnd,
  ratio,
  requireValue,
  sum,
} from "./money";

export const ACCOUNTS: Record<Account, string> = {
  "1010": "Undeposited cash",
  "1020": "Cash in bank",
  "1030": "Checks on hand",
  "1100": "Trade receivables",
  "1109": "ECL allowance",
  "1150": "Creditable withholding tax",
  "2100": "Output VAT",
  "2200": "Unearned revenue",
  "2210": "Customer credits",
  "2220": "Refunds payable",
  "4100": "Subscription revenue",
  "4110": "Sales revenue",
  "4120": "Service revenue",
  "4190": "Returns and allowances",
  "4200": "Penalty income",
  "4210": "Returned check charges",
  "4220": "Termination fees",
  "4230": "Forfeited credits",
  "6100": "Impairment loss",
  "6200": "Short payments absorbed",
};
export const MODES: PaymentMode[] = [
  "Cash",
  "Dated Check",
  "Post-Dated Check",
  "InstaPay",
  "PESONet",
  "Wire",
  "Card",
  "E-Wallet",
];
export const CHANNELS = [
  "Phone call",
  "Email",
  "SMS / chat",
  "Site visit",
  "Demand letter",
  "Meeting",
];
export const OUTCOMES = [
  "Promise to pay",
  "Will pay without date",
  "Disputed",
  "No answer",
  "Already paid - verifying",
  "Requested documents",
  "Other",
];
export const SHORTAGE_REASONS = [
  "Bank charges",
  "Customer deduction or dispute",
  "Partial payment by agreement",
  "CWT certificate not provided",
  "Rounding",
  "Other",
];
export const MEMO_CATEGORIES = [
  "Billing correction",
  "SLA credit",
  "Mid-cycle downgrade",
  "Pricing adjustment",
  "Returned goods",
  "Additional goods or services",
  "Reimbursable charges",
  "Late-payment penalty",
  "Returned check charges",
  "Early termination fee",
  "Cancellation proration",
] as const;
export const isCheck = (mode: PaymentMode) =>
  mode === "Dated Check" || mode === "Post-Dated Check";
const cashAccount = (mode: PaymentMode): Account =>
  mode === "Cash" ? "1010" : isCheck(mode) ? "1030" : "1020";
export const principalOpen = (invoice: Invoice) => invoice.total - invoice.paid;
export const penaltyOpen = (invoice: Invoice) =>
  invoice.penalty - invoice.penaltyPaid;
export const openAmount = (invoice: Invoice) =>
  principalOpen(invoice) + penaltyOpen(invoice);
export const posted = (invoice: Invoice) =>
  !["Draft", "Void"].includes(invoice.status);
export const deferredRemaining = (invoice: Invoice) =>
  invoice.deferredBase - invoice.deferredCredits - invoice.recognized;
export const emptyAddress = (): Address => ({
  region: "",
  province: "",
  city: "",
  barangay: "",
  street: "",
  unit: "",
  zip: "",
  landmark: "",
});
export function blankCustomer(): CustomerInput {
  return {
    name: "",
    tradeName: "",
    customerType: "",
    registrationNo: "",
    industry: "",
    businessLine: "",
    address: emptyAddress(),
    billingSame: true,
    billingAddress: emptyAddress(),
    tin: "",
    birRegistration: "",
    vat: "VAT",
    legalBasis: "",
    certificateUntil: "",
    rdo: "",
    withholdingAgent: false,
    atc: "",
    contactName: "",
    contactPosition: "",
    email: "",
    mobile: "",
    billingTypes: [],
    terms: null,
    creditLimit: null,
    discount: null,
    partial: true,
    overpayment: null,
    smallOverpayment: null,
    penaltyBps: null,
    bounceFee: null,
    grace: null,
    autoApply: false,
    invoiceDelivery: "",
    soaDelivery: "",
    owner: "",
  };
}
export function emptyState(date: string): ARState {
  dateValue(date);
  const templates: PrintTemplate[] = [
    ["TPL-DR", "INVOICE", "Delivery receipt", "DELIVERY RECEIPT"],
    ["TPL-INV", "INVOICE", "Standard invoice", "INVOICE"],
    ["TPL-SV", "INVOICE", "Service invoice", "SERVICE INVOICE"],
    ["TPL-CR", "RECEIPT", "Collection receipt", "COLLECTION RECEIPT"],
    ["TPL-SOA", "SOA", "Statement of account", "STATEMENT OF ACCOUNT"],
    ["TPL-CM", "CM", "Credit memo", "CREDIT MEMO"],
    ["TPL-DMM", "DM", "Debit memo", "DEBIT MEMO"],
  ].map(([id, kind, name, title]) => ({
    id,
    kind: kind as PrintTemplate["kind"],
    name,
    title,
    company: "Company name",
    address: "",
    tin: "",
    footer: "",
    paper: "letter",
  }));
  return {
    version: 1,
    revision: 0,
    businessDate: date,
    sequence: {},
    customers: [],
    plans: [],
    items: [],
    subscriptions: [],
    invoices: [],
    drafts: [],
    receipts: [],
    shortages: [],
    memos: [],
    refunds: [],
    approvals: [],
    followUps: [],
    journals: [],
    audit: [],
    periods: {},
    eclReviews: [],
    eclRates: [1, 3, 10, 25, 50],
    templates,
    outbox: [],
  };
}
export function balance(
  state: ARState,
  account: Account,
  customerId?: string,
): number {
  return sum(
    state.journals.flatMap((j) =>
      j.lines
        .filter(
          (l) =>
            l.account === account &&
            (!customerId || l.customerId === customerId),
        )
        .map((l) => l.debit - l.credit),
    ),
  );
}
export const customerCredit = (state: ARState, customerId: string) =>
  -balance(state, "2210", customerId) || 0;
export function availableCredit(state: ARState, customerId: string): number {
  return (
    customerCredit(state, customerId) -
    sum(
      state.refunds
        .filter(
          (r) =>
            r.customerId === customerId &&
            r.type === "INCOME" &&
            r.status === "Pending",
        )
        .map((r) => r.amount),
    )
  );
}
export function invoiceStatus(invoice: Invoice): void {
  if (!posted(invoice)) return;
  invoice.status =
    openAmount(invoice) === 0
      ? invoice.writtenOff
        ? "Written Off"
        : "Paid"
      : invoice.paid || invoice.penaltyPaid
        ? "Partially Paid"
        : "Unpaid";
}
export function bucket(days: number): number {
  return days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
}
export const aging = (state: ARState) =>
  state.invoices
    .filter((i) => posted(i) && openAmount(i) > 0)
    .map((i) => ({
      invoice: i,
      days: daysBetween(state.businessDate, i.due),
      bucket: bucket(daysBetween(state.businessDate, i.due)),
      amount: openAmount(i),
    }));
export function ecl(state: ARState) {
  const buckets = [0, 0, 0, 0, 0];
  aging(state).forEach((r) => {
    buckets[r.bucket] = sum([buckets[r.bucket], r.amount]);
  });
  const required = sum(
    buckets.map((amount, index) =>
      ratio(amount, Math.round(state.eclRates[index] * 100), 10000),
    ),
  );
  const current = -balance(state, "1109");
  return { buckets, required, current, adjustment: required - current };
}
const eclFingerprint = (state: ARState) =>
  JSON.stringify([
    state.eclRates,
    aging(state).map((r) => [r.invoice.id, r.amount, r.bucket]),
    -balance(state, "1109"),
  ]);
export function promiseStatus(
  state: ARState,
  follow: ARState["followUps"][number],
): "Kept" | "Broken" | "Pending" | null {
  if (follow.outcome !== "Promise to pay") return null;
  const paid = sum(
    state.receipts
      .filter(
        (r) =>
          ["Posted", "Void Pending"].includes(r.status) &&
          r.customerId === follow.customerId &&
          r.date >= follow.date &&
          r.date <= follow.promisedDate,
      )
      .map((r) => r.cash + r.cwt),
  );
  return paid >= follow.promisedAmount
    ? "Kept"
    : state.businessDate > follow.promisedDate
      ? "Broken"
      : "Pending";
}
export function needsFollowUp(state: ARState) {
  return state.customers
    .filter(
      (c) =>
        c.status === "Active" &&
        aging(state).some((r) => r.invoice.customerId === c.id && r.days > 0),
    )
    .filter((c) => {
      const follow = state.followUps
        .filter((f) => f.customerId === c.id)
        .sort(
          (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        );
      return (
        !follow.some((f) => promiseStatus(state, f) === "Pending") &&
        !follow.some((f) => f.nextDate > state.businessDate) &&
        (!follow[0] ||
          (daysBetween(state.businessDate, follow[0].date) >= 7 &&
            (!follow[0].nextDate || follow[0].nextDate <= state.businessDate)))
      );
    });
}
export function checklist(state: ARState, month: string) {
  const end = monthEnd(month);
  return [
    {
      label: "Ledger balanced and AR reconciled",
      ok:
        state.journals.every(
          (j) => sum(j.lines.map((l) => l.debit - l.credit)) === 0,
        ) &&
        balance(state, "1100") ===
          sum(state.invoices.filter(posted).map(openAmount)),
    },
    {
      label: "Invoice numbers recorded",
      ok: !state.invoices.some(
        (i) => posted(i) && i.kind !== "DM" && i.date <= end && !i.manualNo,
      ),
    },
    {
      label: "No pending approvals for the period",
      ok: !state.approvals.some((a) => a.status === "Pending" && a.date <= end),
    },
    {
      label: "No unposted collection drafts",
      ok: !state.drafts.some((d) => d.status === "Draft" && d.date <= end),
    },
    {
      label: "Revenue recognized through month-end",
      ok:
        state.businessDate >= end &&
        !state.invoices.some(
          (i) =>
            posted(i) &&
            i.from &&
            i.from <= end &&
            deferredRemaining(i) > 0 &&
            i.recognizedThrough < (i.to < end ? i.to : end),
        ),
    },
    {
      label: "ECL provision reviewed for the month",
      ok: state.eclReviews.some(
        (r) =>
          r.month === month &&
          r.date >= end &&
          r.fingerprint === eclFingerprint(state),
      ),
    },
  ];
}

// A transaction works on a private copy. Errors never leave partial journals or document changes.
export function transact<T>(
  state: ARState,
  actor: Actor,
  work: (engine: AREngine) => T,
  now = new Date().toISOString(),
): { state: ARState; result: T } {
  const next = structuredClone(state);
  requireValue(
    actor.id.trim() &&
      actor.name.trim() &&
      ["CSR", "CASH", "AR", "FM", "GM"].includes(actor.role),
    "A valid actor is required.",
  );
  requireValue(
    Number.isFinite(Date.parse(now)),
    "A valid audit timestamp is required.",
  );
  const result = work(new AREngine(next, actor, now));
  next.revision++;
  assertIntegrity(next);
  return { state: next, result: structuredClone(result) };
}

export class AREngine {
  readonly state: ARState;
  readonly actor: Actor;
  private readonly now: string;
  constructor(state: ARState, actor: Actor, now: string) {
    this.state = state;
    this.actor = actor;
    this.now = now;
  }
  private allow(...roles: Role[]) {
    requireValue(
      roles.includes(this.actor.role),
      "This action is not permitted for the current role.",
    );
  }
  private id(prefix: string) {
    const key = `${prefix}-${this.state.businessDate.slice(0, 4)}`;
    this.state.sequence[key] = (this.state.sequence[key] || 0) + 1;
    return `${key}-${String(this.state.sequence[key]).padStart(5, "0")}`;
  }
  private audit(
    recordId: string,
    action: string,
    before: unknown = null,
    after: unknown = null,
  ) {
    this.state.audit.push({
      id: this.id("AUD"),
      recordId,
      action,
      before: structuredClone(before),
      after: structuredClone(after),
      actorId: this.actor.id,
      actorName: this.actor.name,
      timestamp: this.now,
      businessDate: this.state.businessDate,
    });
  }
  private customer(id: string) {
    const record = this.state.customers.find((c) => c.id === id);
    requireValue(record, "Customer not found.");
    return record;
  }
  private invoice(id: string) {
    const record = this.state.invoices.find((i) => i.id === id);
    requireValue(record, "Invoice not found.");
    return record;
  }
  private subscription(id: string) {
    const record = this.state.subscriptions.find((s) => s.id === id);
    requireValue(record, "Subscription not found.");
    return record;
  }
  private validDate(date: string) {
    dateValue(date);
    requireValue(
      date <= this.state.businessDate,
      "Document date cannot be after the business date.",
    );
  }
  private openPeriod(date: string) {
    this.validDate(date);
    requireValue(
      this.state.periods[date.slice(0, 7)] !== "Closed",
      `Period ${date.slice(0, 7)} is closed.`,
    );
  }
  private journal(
    documentId: string,
    source: string,
    description: string,
    lines: JournalLine[],
    date = this.state.businessDate,
  ): string {
    this.openPeriod(date);
    lines = lines.filter((l) => l.debit || l.credit);
    lines.forEach((l) => {
      cents(l.debit);
      cents(l.credit);
      requireValue(
        ACCOUNTS[l.account] && !(l.debit && l.credit),
        "Invalid journal line.",
      );
    });
    requireValue(
      lines.length >= 2 &&
        sum(lines.map((l) => l.debit)) === sum(lines.map((l) => l.credit)),
      "Journal must balance exactly.",
    );
    const id = this.id("JE");
    this.state.journals.push({
      id,
      date,
      source,
      documentId,
      description,
      lines,
      actorId: this.actor.id,
      timestamp: this.now,
    });
    this.state.outbox.push({
      id: this.id("OUT"),
      kind: "GL",
      recordId: id,
      status: "Not Integrated",
    });
    return id;
  }
  private line(
    account: Account,
    debit: number,
    credit: number,
    customerId?: string,
    invoiceId?: string,
    penalty = false,
  ): JournalLine {
    return { account, debit, credit, customerId, invoiceId, penalty };
  }
  private request(
    kind: ApprovalKind,
    recordId: string,
    customerId: string,
    amount: number,
    reason: string,
    role: Approval["role"],
    revision?: number,
  ) {
    requireValue(reason.trim(), "A documented reason is required.");
    requireValue(
      !this.state.approvals.some(
        (a) =>
          a.recordId === recordId && a.kind === kind && a.status === "Pending",
      ),
      "An approval is already pending.",
    );
    const approval: Approval = {
      id: this.id("APR"),
      kind,
      recordId,
      customerId,
      amount,
      reason,
      date: this.state.businessDate,
      requestedBy: this.actor.id,
      role,
      status: "Pending",
      revision,
    };
    this.state.approvals.push(approval);
    this.audit(recordId, "REQUEST_APPROVAL", null, approval);
    return approval.id;
  }
  saveCustomer(
    input: CustomerInput,
    id?: string,
    firstSubscription?: Omit<SubscriptionInput, "customerId">,
  ) {
    this.allow("CSR", "AR", "FM");
    requireValue(
      input.name.trim() &&
        input.billingTypes.length &&
        input.billingTypes.every((t) =>
          ["ONE_TIME", "SUBSCRIPTION"].includes(t),
        ),
      "Registered name and billing type are required.",
    );
    requireValue(
      !input.tin || /^\d{3}-\d{3}-\d{3}-\d{5}$/.test(input.tin),
      "TIN must use 000-000-000-00000.",
    );
    requireValue(
      !input.tin ||
        !this.state.customers.some((c) => c.id !== id && c.tin === input.tin),
      "TIN already belongs to another customer.",
    );
    requireValue(
      ["VAT", "ZERO", "EXEMPT"].includes(input.vat),
      "Select a valid sales VAT treatment.",
    );
    if (input.vat !== "VAT") {
      requireValue(
        input.legalBasis.trim() && input.certificateUntil,
        "Non-VATable sales require a legal basis and certificate validity.",
      );
      dateValue(input.certificateUntil);
    }
    [input.creditLimit, input.smallOverpayment, input.bounceFee].forEach(
      (value) => {
        if (value !== null) cents(value);
      },
    );
    requireValue(
      input.terms === null || [0, 7, 15, 30, 45, 60].includes(input.terms),
      "Select valid payment terms.",
    );
    requireValue(
      input.penaltyBps === null ||
        (Number.isSafeInteger(input.penaltyBps) &&
          input.penaltyBps >= 0 &&
          input.penaltyBps <= 10000),
      "Penalty rate must be between 0% and 100%.",
    );
    requireValue(
      input.grace === null ||
        (Number.isSafeInteger(input.grace) && input.grace >= 0),
      "Grace must be nonnegative whole days.",
    );
    if (input.discount) this.discount(10000, input.discount);
    for (const address of [input.address, input.billingAddress]) {
      if (address.latitude !== undefined)
        requireValue(
          Number.isFinite(address.latitude) && Math.abs(address.latitude) <= 90,
          "Invalid latitude.",
        );
      if (address.longitude !== undefined)
        requireValue(
          Number.isFinite(address.longitude) &&
            Math.abs(address.longitude) <= 180,
          "Invalid longitude.",
        );
    }
    const current = id ? this.customer(id) : undefined;
    const next: Customer = {
      ...structuredClone(input),
      name: input.name.trim(),
      id: current?.id || this.id("CUS"),
      status: current?.status || "Active",
      hold: current?.hold || false,
    };
    if (current)
      this.state.customers[this.state.customers.indexOf(current)] = next;
    else this.state.customers.push(next);
    this.audit(
      next.id,
      current ? "UPDATE_CUSTOMER" : "REGISTER_CUSTOMER",
      current || null,
      next,
    );
    if (firstSubscription) {
      requireValue(
        !id && input.billingTypes.includes("SUBSCRIPTION"),
        "Initial subscription is only available at registration.",
      );
      this.createSubscription({ ...firstSubscription, customerId: next.id });
    }
    return next.id;
  }
  setCustomerStatus(id: string, active: boolean, reason: string) {
    this.allow("CSR", "AR", "FM");
    const customer = this.customer(id);
    requireValue(reason.trim(), "A reason is required.");
    requireValue(
      active ||
        !this.state.subscriptions.some(
          (s) =>
            s.customerId === id && !["Draft", "Cancelled"].includes(s.status),
        ),
      "Cancel live subscriptions before deactivating this customer.",
    );
    const before = customer.status;
    customer.status = active ? "Active" : "Inactive";
    this.audit(id, "CUSTOMER_STATUS", before, {
      status: customer.status,
      reason,
    });
  }
  releaseHold(id: string, reason: string) {
    this.allow("FM");
    requireValue(reason.trim(), "A release reason is required.");
    this.customer(id).hold = false;
    this.audit(id, "RELEASE_HOLD", true, { hold: false, reason });
  }
  savePlan(input: PlanInput, id?: string) {
    this.allow("CSR", "FM");
    requireValue(input.name.trim(), "Plan name is required.");
    requireValue(
      !this.state.plans.some(
        (p) =>
          p.id !== id &&
          p.name.trim().toLowerCase() === input.name.trim().toLowerCase(),
      ),
      "Plan name must be unique.",
    );
    requireValue(
      input.cycles.length &&
        new Set(input.cycles).size === input.cycles.length &&
        input.cycles.every((c) => [1, 3, 6, 12].includes(c)),
      "Choose valid billing cycles.",
    );
    if (input.monthlyPrice !== null)
      requireValue(
        cents(input.monthlyPrice) > 0,
        "Standard monthly price must be positive; use custom for negotiated pricing.",
      );
    const current = id ? this.state.plans.find((p) => p.id === id) : undefined;
    requireValue(!id || current, "Plan not found.");
    const next = {
      ...structuredClone(input),
      name: input.name.trim(),
      id: current?.id || this.id("PLAN"),
      status: current?.status || ("Active" as const),
    };
    if (current) this.state.plans[this.state.plans.indexOf(current)] = next;
    else this.state.plans.push(next);
    this.audit(next.id, "SAVE_PLAN", current || null, next);
    return next.id;
  }
  setPlanStatus(id: string, active: boolean) {
    this.allow("FM");
    const plan = this.state.plans.find((p) => p.id === id);
    requireValue(plan, "Plan not found.");
    requireValue(
      active ||
        this.state.plans.some((p) => p.id !== id && p.status === "Active"),
      "Keep at least one active plan.",
    );
    const before = plan.status;
    plan.status = active ? "Active" : "Inactive";
    this.audit(id, "PLAN_STATUS", before, plan.status);
  }
  createSubscription(input: SubscriptionInput) {
    this.allow("CSR", "FM");
    const customer = this.customer(input.customerId);
    const plan = this.state.plans.find((p) => p.id === input.planId);
    requireValue(
      customer.billingTypes.includes("SUBSCRIPTION"),
      "Customer is not registered for subscription billing.",
    );
    requireValue(
      plan?.status === "Active" && plan.cycles.includes(input.cycle),
      "Choose an active plan and an allowed cycle.",
    );
    dateValue(input.start);
    requireValue(
      cents(input.rate) > 0,
      "Subscription amount must be positive.",
    );
    const standard =
      plan.monthlyPrice === null
        ? null
        : cents(plan.monthlyPrice * input.cycle);
    requireValue(
      standard === input.rate || input.pricingNote.trim(),
      "Negotiated pricing requires a pricing note.",
    );
    const record: Subscription = {
      ...structuredClone(input),
      id: this.id("SUB"),
      standard,
      status: "Draft",
      nextBill: input.start,
      cycleIndex: 0,
      currentFrom: "",
      currentTo: "",
    };
    this.state.subscriptions.push(record);
    this.request(
      "SUBSCRIPTION",
      record.id,
      customer.id,
      input.rate,
      "Activate subscription",
      "AR",
    );
    this.audit(record.id, "SUBSCRIPTION_DRAFT", null, record);
    return record.id;
  }
  private discount(
    gross: number,
    discount?: { type: string; value: number } | null,
  ) {
    if (!discount || discount.type === "NONE") return 0;
    if (discount.type === "FIXED")
      return Math.min(gross, cents(discount.value, "Discount"));
    requireValue(
      discount.type === "PERCENT" &&
        Number.isFinite(discount.value) &&
        discount.value >= 0 &&
        discount.value <= 100 &&
        Number(discount.value.toFixed(2)) === discount.value,
      "Discount must be a percentage from 0 to 100 with at most two decimals.",
    );
    return ratio(gross, Math.round(discount.value * 100), 10000);
  }
  private buildInvoice(
    input: InvoiceInput,
    id: string,
    vatClass?: VatClass,
  ): Invoice {
    const customer = this.customer(input.customerId);
    this.validDate(input.date);
    dateValue(input.due);
    requireValue(
      input.due >= input.date,
      "Due date cannot precede invoice date.",
    );
    requireValue(input.lines.length, "Add at least one invoice line.");
    const lines = input.lines.map((line) => {
      requireValue(
        ["GOODS", "SERVICE"].includes(line.kind) &&
          line.description.trim() &&
          line.unit.trim() &&
          Number.isFinite(line.quantity) &&
          line.quantity > 0 &&
          Number(line.quantity.toFixed(3)) === line.quantity &&
          Number.isSafeInteger(Math.round(line.quantity * 1000)),
        "Each line needs a description, unit and positive quantity (up to three decimals).",
      );
      requireValue(cents(line.price) > 0, "Unit price must be positive.");
      if (line.itemId)
        requireValue(
          this.state.items.some(
            (item) =>
              item.id === line.itemId && item.active && item.kind === line.kind,
          ),
          "Choose an active item of the correct type.",
        );
      const gross = ratio(line.price, Math.round(line.quantity * 1000), 1000);
      const discount =
        line.discount ||
        (customer.discount?.applies.includes(input.kind)
          ? customer.discount
          : undefined);
      const discountAmount = this.discount(gross, discount);
      return {
        ...structuredClone(line),
        discount: discount
          ? { type: discount.type, value: discount.value }
          : { type: "NONE" as const, value: 0 },
        gross,
        discountAmount,
        total: gross - discountAmount,
      };
    });
    requireValue(
      input.kind !== "SERVICE" || lines.some((l) => l.kind === "SERVICE"),
      "Goods-only invoices belong in Sales Invoices.",
    );
    if (input.timing === "OVER_TIME") {
      dateValue(input.from);
      dateValue(input.to);
      requireValue(input.to >= input.from, "Enter a valid service period.");
    }
    const total = sum(lines.map((l) => l.total));
    requireValue(total > 0, "Invoice net amount must be positive.");
    const vat = vatClass || customer.vat;
    const base = vat === "VAT" ? total - ratio(total, 12, 112) : total;
    const goodsTotal = sum(
      lines.filter((l) => l.kind === "GOODS").map((l) => l.total),
    );
    const goodsBase = ratio(base, goodsTotal, total);
    const deferredBase = input.timing === "OVER_TIME" ? base - goodsBase : 0;
    return {
      ...structuredClone(input),
      id,
      no: "",
      lines,
      vatClass: vat,
      gross: sum(lines.map((l) => l.gross)),
      discountAmount: sum(lines.map((l) => l.discountAmount)),
      base,
      vat: total - base,
      total,
      goodsBase,
      deferredBase,
      deferredCredits: 0,
      recognized: 0,
      recognizedThrough: deferredBase ? addDays(input.from, -1) : "",
      paid: 0,
      penalty: 0,
      penaltyPaid: 0,
      writtenOff: 0,
      lastPenalty: "",
      status: "Draft",
      buyerTinMissing:
        customer.birRegistration === "VAT" && !customer.tin && total >= 100000,
      revision: 1,
    };
  }
  saveInvoice(input: InvoiceInput, id?: string) {
    this.allow("CSR", "FM");
    requireValue(
      ["SALES", "SERVICE"].includes(input.kind),
      "Only sales and service invoices can be manually drafted.",
    );
    const current = id ? this.invoice(id) : undefined;
    requireValue(
      !current || current.status === "Draft",
      "Only drafts can be edited.",
    );
    requireValue(
      !current ||
        !this.state.approvals.some(
          (a) =>
            a.recordId === id &&
            a.status === "Pending" &&
            a.kind === "OVERRIDE",
        ),
      "Resolve the credit-limit override before editing.",
    );
    const next = this.buildInvoice(input, current?.id || this.id("INV"));
    if (current) {
      next.revision = current.revision + 1;
      next.booklet = current.booklet;
      next.manualNo = current.manualNo;
      next.manualDate = current.manualDate;
      this.state.invoices[this.state.invoices.indexOf(current)] = next;
    } else this.state.invoices.push(next);
    const approval = this.state.approvals.find(
      (a) =>
        a.kind === "INVOICE" &&
        a.recordId === next.id &&
        a.status === "Pending",
    );
    if (approval) {
      approval.revision = next.revision;
      approval.amount = next.total;
    } else
      this.request(
        "INVOICE",
        next.id,
        next.customerId,
        next.total,
        "Post invoice draft",
        "AR",
        next.revision,
      );
    this.audit(next.id, "SAVE_INVOICE_DRAFT", current || null, next);
    return next.id;
  }
  setInvoiceNumber(
    id: string,
    booklet: "SI" | "SV",
    number: string,
    date: string,
  ) {
    this.allow("CSR", "AR", "FM");
    const invoice = this.invoice(id);
    this.openPeriod(date);
    requireValue(
      invoice.status !== "Void" && invoice.kind !== "DM",
      "This invoice cannot be numbered.",
    );
    requireValue(
      ["SI", "SV"].includes(booklet) && number.trim(),
      "Booklet and invoice number are required.",
    );
    requireValue(
      !invoice.manualNo,
      "Recorded invoice numbers cannot be silently replaced.",
    );
    requireValue(
      !this.state.invoices.some(
        (i) =>
          i.id !== id &&
          i.booklet === booklet &&
          i.manualNo?.toLowerCase() === number.trim().toLowerCase(),
      ),
      "Invoice number is already used or retired in this booklet.",
    );
    Object.assign(invoice, {
      booklet,
      manualNo: number.trim(),
      manualDate: date,
    });
    this.audit(id, "RECORD_BOOKLET_NUMBER", null, { booklet, number, date });
  }
  voidInvoice(id: string, reason: string) {
    this.allow("CSR", "FM");
    const invoice = this.invoice(id);
    requireValue(
      invoice.status === "Draft",
      "Only draft invoices can be voided. Use a memo for posted corrections.",
    );
    requireValue(reason.trim(), "Void reason is required.");
    invoice.status = "Void";
    this.state.approvals
      .filter((a) => a.recordId === id && a.status === "Pending")
      .forEach((a) => {
        a.status = "Rejected";
      });
    this.audit(id, "VOID_DRAFT", "Draft", { reason, status: "Void" });
  }
  requestOverride(id: string, reason: string) {
    this.allow("CSR", "AR", "FM");
    const invoice = this.invoice(id);
    const customer = this.customer(invoice.customerId);
    requireValue(
      invoice.status === "Draft" && ["SALES", "SERVICE"].includes(invoice.kind),
      "Only a one-time draft can request an override.",
    );
    requireValue(
      customer.creditLimit &&
        balance(this.state, "1100", customer.id) + invoice.total >
          customer.creditLimit,
      "This invoice is within the credit limit.",
    );
    this.request(
      "OVERRIDE",
      id,
      customer.id,
      invoice.total,
      reason,
      "FM",
      invoice.revision,
    );
  }
  private postInvoice(invoice: Invoice, override = false) {
    const customer = this.customer(invoice.customerId);
    requireValue(invoice.status === "Draft", "Only drafts can post.");
    this.openPeriod(invoice.date);
    requireValue(
      customer.status === "Active" &&
        customer.address.city.trim() &&
        customer.address.street.trim(),
      "Posting requires an active customer with a registered street and city.",
    );
    if (invoice.kind === "SALES" || invoice.kind === "SERVICE") {
      requireValue(
        customer.billingTypes.includes("ONE_TIME"),
        "Customer is not registered for one-time billing.",
      );
      requireValue(
        override ||
          !customer.creditLimit ||
          balance(this.state, "1100", customer.id) + invoice.total <=
            customer.creditLimit,
        "Credit limit exceeded. Request a Finance Manager override.",
      );
    }
    if (
      invoice.vatClass !== "VAT" &&
      !["4200", "4210"].includes(invoice.revenueAccount || "")
    )
      requireValue(
        customer.certificateUntil >= invoice.date && customer.legalBasis.trim(),
        "Tax treatment certificate is missing or expired.",
      );
    invoice.no = this.id(
      invoice.kind === "SERVICE" ? "SV" : invoice.kind === "DM" ? "DM" : "SI",
    );
    const revenue: JournalLine[] = [];
    if (invoice.revenueAccount)
      revenue.push(this.line(invoice.revenueAccount, 0, invoice.base));
    else {
      if (invoice.goodsBase)
        revenue.push(this.line("4110", 0, invoice.goodsBase));
      const serviceBase = invoice.base - invoice.goodsBase;
      if (serviceBase)
        revenue.push(
          this.line(invoice.deferredBase ? "2200" : "4120", 0, serviceBase),
        );
    }
    this.journal(
      invoice.id,
      "Invoice",
      invoice.no,
      [
        this.line("1100", invoice.total, 0, customer.id, invoice.id),
        ...revenue,
        this.line("2100", 0, invoice.vat),
      ],
      invoice.date,
    );
    invoice.status = "Unpaid";
    this.audit(invoice.id, "POST_INVOICE", "Draft", {
      no: invoice.no,
      total: invoice.total,
      override,
    });
    if (
      customer.autoApply &&
      ["SUBSCRIPTION", "PRORATION"].includes(invoice.kind)
    ) {
      const amount = Math.min(
        availableCredit(this.state, customer.id),
        principalOpen(invoice),
      );
      if (amount > 0) {
        this.journal(
          invoice.id,
          "Credit offset",
          "Automatic subscription credit offset",
          [
            this.line("2210", amount, 0, customer.id),
            this.line("1100", 0, amount, customer.id, invoice.id),
          ],
          invoice.date,
        );
        invoice.paid += amount;
        invoiceStatus(invoice);
        this.audit(invoice.id, "AUTO_APPLY_CREDIT", null, amount);
      }
    }
  }
  private automaticInvoice(
    customerId: string,
    kind: InvoiceKind,
    amount: number,
    description: string,
    date: string,
    due: string,
    from = "",
    to = "",
    revenueAccount?: Account,
    vat?: VatClass,
  ) {
    const invoice = this.buildInvoice(
      {
        customerId,
        kind,
        date,
        due,
        lines: [
          {
            description,
            kind: "SERVICE",
            unit: "cycle",
            quantity: 1,
            price: amount,
          },
        ],
        timing: from ? "OVER_TIME" : "RENDERED",
        from,
        to,
        serviceType: description,
        reference: "",
        renderedBy: "",
        deliveryReceipt: "",
        notes: "",
      },
      this.id("INV"),
      vat,
    );
    invoice.revenueAccount = revenueAccount;
    this.state.invoices.push(invoice);
    this.postInvoice(invoice);
    return invoice;
  }
  billingRun() {
    this.allow("AR", "FM");
    this.refreshSubscriptions();
    const ids: string[] = [];
    for (const subscription of this.state.subscriptions) {
      if (
        !["Active", "Past Due"].includes(subscription.status) ||
        this.customer(subscription.customerId).status !== "Active"
      )
        continue;
      let count = 0;
      while (
        subscription.nextBill <= this.state.businessDate &&
        (!subscription.termination ||
          subscription.nextBill <= subscription.termination.date)
      ) {
        requireValue(
          ++count <= 1200,
          "Billing catch-up exceeds 1,200 cycles; review subscription dates.",
        );
        const from = subscription.nextBill;
        const next = addMonths(
          subscription.start,
          (subscription.cycleIndex + 1) * subscription.cycle,
        );
        const to = addDays(next, -1);
        requireValue(
          !this.state.invoices.some(
            (i) =>
              i.subscriptionId === subscription.id &&
              i.kind === "SUBSCRIPTION" &&
              i.from === from,
          ),
          "Cycle has already been billed.",
        );
        const customer = this.customer(subscription.customerId);
        const invoice = this.automaticInvoice(
          customer.id,
          "SUBSCRIPTION",
          subscription.rate,
          `Subscription ${subscription.id}`,
          from,
          addDays(from, customer.terms ?? 0),
          from,
          to,
        );
        invoice.subscriptionId = subscription.id;
        ids.push(invoice.id);
        Object.assign(subscription, {
          currentFrom: from,
          currentTo: to,
          nextBill: next,
          cycleIndex: subscription.cycleIndex + 1,
        });
      }
    }
    this.refreshSubscriptions();
    this.audit("BILLING", "BILLING_RUN", null, ids);
    return ids;
  }
  changePlan(
    id: string,
    planId: string,
    rate: number,
    date: string,
    reason: string,
  ) {
    this.allow("AR", "FM");
    const subscription = this.subscription(id);
    this.validDate(date);
    requireValue(reason.trim(), "Plan change reason is required.");
    requireValue(
      ["Active", "Past Due"].includes(subscription.status) &&
        !subscription.termination &&
        subscription.currentFrom &&
        date >= subscription.currentFrom &&
        date <= subscription.currentTo,
      "Effective date must be within a live billed cycle.",
    );
    const plan = this.state.plans.find((p) => p.id === planId);
    requireValue(
      plan?.status === "Active" && plan.cycles.includes(subscription.cycle),
      "Plan must be active and support this cycle.",
    );
    requireValue(cents(rate) > 0, "New amount must be positive.");
    requireValue(
      rate !== subscription.rate || planId !== subscription.planId,
      "Plan and rate have not changed.",
    );
    const totalDays =
      daysBetween(subscription.currentTo, subscription.currentFrom) + 1;
    const remaining = daysBetween(subscription.currentTo, date) + 1;
    const difference = rate - subscription.rate;
    const adjustment =
      ratio(Math.abs(difference), remaining, totalDays) * Math.sign(difference);
    const current = this.state.invoices.find(
      (i) =>
        i.subscriptionId === id &&
        i.kind === "SUBSCRIPTION" &&
        i.from === subscription.currentFrom,
    );
    requireValue(current, "Current billed cycle not found.");
    for (const invoice of this.state.invoices.filter(
      (i) => i.subscriptionId === id && posted(i) && i.from && i.from <= date,
    ))
      this.recognizeInvoice(invoice, addDays(date, -1));
    if (adjustment > 0) {
      const invoice = this.automaticInvoice(
        subscription.customerId,
        "PRORATION",
        adjustment,
        reason,
        this.state.businessDate,
        addDays(
          this.state.businessDate,
          this.customer(subscription.customerId).terms ?? 0,
        ),
        date,
        subscription.currentTo,
      );
      invoice.subscriptionId = id;
    }
    if (adjustment < 0)
      this.createMemo({
        kind: "CM",
        customerId: subscription.customerId,
        invoiceId: current.id,
        category: "Mid-cycle downgrade",
        amount: -adjustment,
        reason,
        due: this.state.businessDate,
      });
    const before = { planId: subscription.planId, rate: subscription.rate };
    subscription.planId = planId;
    subscription.rate = rate;
    subscription.pricingNote = reason;
    this.audit(id, "CHANGE_PLAN", before, {
      planId,
      rate,
      date,
      adjustment,
      remaining,
      totalDays,
    });
    return adjustment;
  }
  cancelSubscription(id: string, termination: Termination) {
    this.allow("AR", "FM");
    const subscription = this.subscription(id);
    requireValue(
      subscription.status !== "Cancelled" && !subscription.termination,
      "Subscription is already cancelled or scheduled.",
    );
    dateValue(termination.date);
    this.validDate(termination.notice);
    requireValue(
      termination.date >= this.state.businessDate &&
        termination.notice <= termination.date &&
        termination.reason.trim() &&
        termination.type.trim(),
      "Enter a current or future effective date, notice, type and reason.",
    );
    cents(termination.fee);
    requireValue(
      ["CREDIT", "REFUND", "FORFEIT"].includes(termination.treatment),
      "Select unused-period treatment.",
    );
    subscription.termination = structuredClone(termination);
    this.audit(id, "SCHEDULE_TERMINATION", null, termination);
    this.refreshSubscriptions();
  }
  private finalizeTermination(subscription: Subscription) {
    const termination = subscription.termination!;
    const current = this.state.invoices.find(
      (i) =>
        i.subscriptionId === subscription.id &&
        i.kind === "SUBSCRIPTION" &&
        i.from === subscription.currentFrom,
    );
    for (const invoice of this.state.invoices.filter(
      (i) =>
        i.subscriptionId === subscription.id &&
        posted(i) &&
        i.from &&
        deferredRemaining(i) > 0,
    )) {
      this.recognizeInvoice(invoice, termination.date);
      const remaining = deferredRemaining(invoice);
      const amount = invoice.base
        ? ratio(remaining, invoice.total, invoice.base)
        : 0;
      if (amount > 0 && termination.treatment !== "FORFEIT") {
        const memoId = this.createMemo({
          kind: "CM",
          customerId: subscription.customerId,
          invoiceId: invoice.id,
          category: "Cancellation proration",
          amount,
          reason: termination.reason,
          due: this.state.businessDate,
        });
        this.state.memos.find((m) => m.id === memoId)!.refundAfter =
          termination.treatment === "REFUND";
      } else if (remaining > 0 && termination.treatment === "FORFEIT") {
        this.journal(invoice.id, "Termination forfeiture", termination.reason, [
          this.line("2200", remaining, 0),
          this.line("4100", 0, remaining),
        ]);
        invoice.recognized += remaining;
        invoice.recognizedThrough = invoice.to;
      }
    }
    if (termination.fee)
      this.createMemo({
        kind: "DM",
        customerId: subscription.customerId,
        invoiceId: current?.id || "",
        category: "Early termination fee",
        amount: termination.fee,
        reason: termination.reason,
        due: addDays(
          this.state.businessDate,
          this.customer(subscription.customerId).terms ?? 0,
        ),
      });
    subscription.status = "Cancelled";
    this.audit(subscription.id, "FINALIZE_TERMINATION", null, termination);
  }
  private refreshSubscriptions() {
    for (const subscription of this.state.subscriptions) {
      if (subscription.status === "Cancelled") continue;
      if (
        subscription.termination &&
        subscription.termination.date <= this.state.businessDate
      ) {
        this.finalizeTermination(subscription);
        continue;
      }
      if (subscription.status === "Draft") continue;
      const overdue = this.state.invoices
        .filter(
          (i) =>
            i.subscriptionId === subscription.id &&
            posted(i) &&
            openAmount(i) > 0,
        )
        .map((i) => daysBetween(this.state.businessDate, i.due));
      const days = Math.max(0, ...overdue);
      const status =
        days > (this.customer(subscription.customerId).grace ?? 7)
          ? "Suspended"
          : days > 0
            ? "Past Due"
            : "Active";
      if (subscription.status !== status) {
        const before = subscription.status;
        subscription.status = status;
        this.audit(subscription.id, "SUBSCRIPTION_STATUS", before, status);
      }
    }
  }
  setBusinessDate(date: string) {
    this.allow("AR", "FM");
    dateValue(date);
    requireValue(
      this.state.journals.every((j) => j.date <= date),
      "Business date cannot precede the last posted journal.",
    );
    const before = this.state.businessDate;
    this.state.businessDate = date;
    this.refreshSubscriptions();
    this.audit("BUSINESS_DATE", "SET_DATE", before, date);
  }
  recognizeRevenue() {
    this.allow("AR", "FM");
    this.openPeriod(this.state.businessDate);
    let total = 0;
    for (const invoice of this.state.invoices.filter(
      (i) =>
        posted(i) &&
        i.from &&
        i.from <= this.state.businessDate &&
        deferredRemaining(i) > 0,
    )) {
      let through =
        this.state.businessDate < invoice.to
          ? this.state.businessDate
          : invoice.to;
      const subscription = this.state.subscriptions.find(
        (s) => s.id === invoice.subscriptionId,
      );
      if (
        subscription?.status === "Cancelled" &&
        subscription.termination?.treatment !== "FORFEIT" &&
        subscription.termination!.date < through
      )
        through = subscription.termination!.date;
      total = sum([total, this.recognizeInvoice(invoice, through)]);
    }
    return total;
  }
  private recognizeInvoice(invoice: Invoice, through: string) {
    through = through < invoice.to ? through : invoice.to;
    if (
      !invoice.from ||
      through < invoice.from ||
      through <= invoice.recognizedThrough ||
      deferredRemaining(invoice) <= 0
    )
      return 0;
    const amount = ratio(
      deferredRemaining(invoice),
      daysBetween(through, invoice.recognizedThrough),
      daysBetween(invoice.to, invoice.recognizedThrough),
    );
    if (amount)
      this.journal(
        invoice.id,
        "Revenue recognition",
        `PFRS 15 through ${through}`,
        [
          this.line("2200", amount, 0),
          this.line(invoice.kind === "SERVICE" ? "4120" : "4100", 0, amount),
        ],
      );
    invoice.recognized += amount;
    invoice.recognizedThrough = through;
    this.audit(invoice.id, "RECOGNIZE_REVENUE", null, { through, amount });
    return amount;
  }
  assessPenalties() {
    this.allow("AR", "FM");
    this.openPeriod(this.state.businessDate);
    let total = 0;
    const month = this.state.businessDate.slice(0, 7);
    for (const invoice of this.state.invoices.filter(
      (i) =>
        posted(i) &&
        i.kind !== "DM" &&
        principalOpen(i) > 0 &&
        i.due < this.state.businessDate &&
        i.lastPenalty !== month,
    )) {
      const amount = ratio(
        principalOpen(invoice),
        this.customer(invoice.customerId).penaltyBps ?? 200,
        10000,
      );
      if (amount) {
        this.journal(
          invoice.id,
          "Penalty",
          "Monthly overdue principal assessment",
          [
            this.line("1100", amount, 0, invoice.customerId, invoice.id, true),
            this.line("4200", 0, amount),
          ],
        );
        invoice.penalty += amount;
        invoiceStatus(invoice);
        total = sum([total, amount]);
      }
      invoice.lastPenalty = month;
      this.audit(invoice.id, "ASSESS_PENALTY", null, { month, amount });
    }
    return total;
  }
  saveCollection(input: CollectionInput, id?: string) {
    this.allow("CASH", "AR", "FM");
    this.customer(input.customerId);
    this.validDate(input.date);
    const current = id ? this.state.drafts.find((d) => d.id === id) : undefined;
    requireValue(
      !id || current?.status === "Draft",
      "Only unposted collection drafts can be edited.",
    );
    requireValue(
      new Set(input.items.map((i) => i.invoiceId)).size === input.items.length,
      "An invoice may appear only once in an allocation.",
    );
    for (const item of input.items) {
      requireValue(
        this.invoice(item.invoiceId).customerId === input.customerId,
        "Cannot allocate another customer's invoice.",
      );
      cents(item.amount);
      requireValue(
        !this.state.drafts.some(
          (d) =>
            d.id !== id &&
            d.status === "Draft" &&
            d.items.some((i) => i.invoiceId === item.invoiceId),
        ),
        "Invoice is reserved by another collection draft.",
      );
    }
    [input.cash, input.cwt, input.credit].forEach((n) => cents(n));
    const draft: CollectionDraft = {
      ...structuredClone(input),
      id: current?.id || this.id("CRD"),
      status: "Draft",
      revision: (current?.revision || 0) + 1,
    };
    if (current) this.state.drafts[this.state.drafts.indexOf(current)] = draft;
    else this.state.drafts.push(draft);
    this.audit(draft.id, "SAVE_COLLECTION_DRAFT", current || null, draft);
    return draft.id;
  }
  deleteCollection(id: string) {
    this.allow("CASH", "AR", "FM");
    const draft = this.state.drafts.find((d) => d.id === id);
    requireValue(
      draft?.status === "Draft",
      "Only unposted drafts can be deleted.",
    );
    draft.status = "Deleted";
    this.audit(id, "DELETE_COLLECTION_DRAFT", "Draft", "Deleted");
  }
  postCollection(id: string) {
    this.allow("CASH", "AR", "FM");
    const draft = this.state.drafts.find((d) => d.id === id);
    requireValue(draft?.status === "Draft", "Collection draft is not open.");
    const problems = collectionProblems(this.state, draft);
    requireValue(!problems.length, problems.join(" "));
    this.openPeriod(draft.date);
    const customer = this.customer(draft.customerId);
    const receipt: Receipt = {
      ...structuredClone(draft),
      id: this.id("CR"),
      draftId: draft.id,
      status: "Posted",
      settlements: [],
      journalIds: [],
      reversalJournalIds: [],
    };
    let shortage = draft.shortage?.amount || 0;
    const cuts = new Map<string, number>();
    for (const item of [...draft.items].reverse()) {
      const cut = Math.min(
        shortage,
        Math.max(0, item.amount - penaltyOpen(this.invoice(item.invoiceId))),
      );
      cuts.set(item.invoiceId, cut);
      shortage -= cut;
    }
    requireValue(
      shortage === 0,
      "Shortage cannot consume penalty allocations; settle penalties first.",
    );
    const lines: JournalLine[] = [
      this.line(cashAccount(draft.mode), draft.cash, 0),
      this.line("1150", draft.cwt, 0, customer.id),
      this.line("2210", draft.credit, 0, customer.id),
    ];
    for (const item of draft.items) {
      const invoice = this.invoice(item.invoiceId);
      const penalty = Math.min(item.amount, penaltyOpen(invoice));
      const cut = cuts.get(item.invoiceId) || 0;
      const principal = item.amount - penalty - cut;
      const absorbed = draft.shortage?.treatment === "ABSORB" ? cut : 0;
      invoice.paid += principal + absorbed;
      invoice.penaltyPaid += penalty;
      invoiceStatus(invoice);
      lines.push(
        this.line("1100", 0, principal + absorbed, customer.id, invoice.id),
        this.line("1100", 0, penalty, customer.id, invoice.id, true),
      );
      if (absorbed) lines.push(this.line("6200", absorbed, 0));
      receipt.settlements.push({
        invoiceId: invoice.id,
        principal,
        penalty,
        absorbed,
      });
      if (cut && !absorbed)
        this.state.shortages.push({
          id: this.id("SHORT"),
          receiptId: receipt.id,
          invoiceId: invoice.id,
          amount: cut,
          remaining: cut,
          absorbed: 0,
          reason: draft.shortage!.reason,
          date: draft.date,
          status: "Open",
        });
      this.audit(invoice.id, "COLLECTION_ALLOCATION", null, {
        receiptId: receipt.id,
        principal,
        penalty,
        absorbed,
      });
    }
    const excess = draft.excess?.amount || 0;
    if (excess)
      lines.push(
        this.line(
          draft.excess!.disposition === "INCOME"
            ? "4230"
            : draft.excess!.disposition === "REFUND"
              ? "2220"
              : "2210",
          0,
          excess,
          customer.id,
        ),
      );
    receipt.journalIds.push(
      this.journal(
        receipt.id,
        "Collection",
        `Collection ${draft.receiptNo}`,
        lines,
        draft.date,
      ),
    );
    this.state.receipts.push(receipt);
    draft.status = "Posted";
    if (excess && draft.excess!.disposition === "REFUND")
      receipt.refundId = this.reserveRefund(
        customer.id,
        excess,
        "REFUND",
        `Overpayment on ${receipt.id}`,
        receipt.id,
      );
    if (draft.cash && (draft.mode === "Cash" || isCheck(draft.mode)))
      this.state.outbox.push({
        id: this.id("OUT"),
        kind: isCheck(draft.mode) ? "CHECK_CLEARING" : "DEPOSIT",
        recordId: receipt.id,
        status: "Not Integrated",
      });
    this.audit(receipt.id, "POST_COLLECTION", null, receipt);
    this.refreshShortages();
    this.refreshSubscriptions();
    return receipt.id;
  }
  private refreshShortages() {
    const budgets = new Map<string, number>();
    for (const shortage of this.state.shortages) {
      if (shortage.status === "Cancelled") continue;
      const receipt = this.state.receipts.find(
        (r) => r.id === shortage.receiptId,
      )!;
      const origin = this.state.journals.findIndex(
        (j) => j.id === receipt.journalIds[0],
      );
      const subsequent = sum(
        this.state.journals
          .slice(origin + 1)
          .flatMap((j) =>
            j.lines
              .filter(
                (l) =>
                  l.account === "1100" &&
                  l.invoiceId === shortage.invoiceId &&
                  !l.penalty,
              )
              .map((l) => l.credit - l.debit),
          ),
      );
      const budget =
        budgets.get(shortage.invoiceId) ??
        principalOpen(this.invoice(shortage.invoiceId));
      // Recompute from immutable movements so a void restores an earlier shortage,
      // while repeated short receipts cannot count the same receivable twice.
      shortage.remaining = Math.min(
        budget,
        shortage.amount,
        Math.max(0, shortage.amount - subsequent),
      );
      budgets.set(shortage.invoiceId, budget - shortage.remaining);
      shortage.status = shortage.remaining ? "Open" : "Settled";
    }
  }
  absorbShortage(id: string, amount: number, reason: string, remarks: string) {
    this.allow("AR", "FM");
    this.refreshShortages();
    const shortage = this.state.shortages.find((s) => s.id === id);
    requireValue(shortage?.status === "Open", "Open shortage not found.");
    requireValue(
      SHORTAGE_REASONS.includes(reason) &&
        (reason !== "Other" || remarks.trim()),
      "Select a reason and explain Other in remarks.",
    );
    requireValue(
      cents(amount) > 0 && amount <= shortage.remaining,
      "Absorption exceeds the outstanding shortage.",
    );
    const invoice = this.invoice(shortage.invoiceId);
    this.journal(
      shortage.receiptId,
      "Shortage absorption",
      `${reason}: ${remarks}`,
      [
        this.line("6200", amount, 0),
        this.line("1100", 0, amount, invoice.customerId, invoice.id),
      ],
    );
    invoice.paid += amount;
    shortage.remaining -= amount;
    shortage.absorbed += amount;
    invoiceStatus(invoice);
    this.refreshShortages();
    this.refreshSubscriptions();
    this.audit(id, "ABSORB_SHORTAGE", null, { amount, reason, remarks });
  }
  requestReceiptVoid(id: string, reason: string) {
    this.allow("CASH", "AR", "FM");
    const receipt = this.state.receipts.find((r) => r.id === id);
    requireValue(
      receipt?.status === "Posted",
      "Only posted receipts can request void.",
    );
    this.request(
      "VOID_RECEIPT",
      id,
      receipt.customerId,
      receipt.cash + receipt.cwt,
      reason,
      "FM",
    );
    receipt.status = "Void Pending";
  }
  private reverseReceipt(
    receipt: Receipt,
    reason: string,
    dishonored: boolean,
  ) {
    requireValue(
      ["Posted", "Void Pending"].includes(receipt.status) && reason.trim(),
      "Receipt cannot be reversed or reason is missing.",
    );
    // Later shortage absorption and credit consumption need their own correction, not a silent negative liability.
    requireValue(
      !this.state.shortages.some(
        (s) => s.receiptId === receipt.id && s.absorbed > 0,
      ),
      "Reverse later shortage absorptions before reversing this receipt.",
    );
    const excess = receipt.excess?.amount || 0;
    if (excess && receipt.excess!.disposition === "CREDIT")
      requireValue(
        availableCredit(this.state, receipt.customerId) >= excess,
        "Receipt credit has been consumed or reserved. Resolve dependent credit movements first.",
      );
    if (receipt.refundId) {
      const refund = this.state.refunds.find((r) => r.id === receipt.refundId)!;
      requireValue(
        refund.status === "Pending",
        "Dependent refund has already been decided; resolve it before reversal.",
      );
      refund.status = "Cancelled";
      this.state.approvals
        .filter((a) => a.recordId === refund.id && a.status === "Pending")
        .forEach((a) => {
          a.status = "Rejected";
        });
    }
    for (const settlement of receipt.settlements) {
      const invoice = this.invoice(settlement.invoiceId);
      requireValue(
        !invoice.writtenOff,
        "A write-off depends on this receipt. Resolve it before reversal.",
      );
      invoice.paid -= settlement.principal + settlement.absorbed;
      invoice.penaltyPaid -= settlement.penalty;
      invoiceStatus(invoice);
    }
    for (const journalId of receipt.journalIds) {
      const original = this.state.journals.find((j) => j.id === journalId)!;
      receipt.reversalJournalIds.push(
        this.journal(
          receipt.id,
          "Receipt reversal",
          reason,
          original.lines.map((l) => ({
            ...l,
            debit: l.credit,
            credit: l.debit,
          })),
        ),
      );
    }
    receipt.status = dishonored ? "Dishonored" : "Voided";
    this.state.shortages
      .filter((s) => s.receiptId === receipt.id)
      .forEach((s) => {
        s.remaining = 0;
        s.status = "Cancelled";
      });
    this.state.outbox.push({
      id: this.id("OUT"),
      kind: "REVERSAL",
      recordId: receipt.id,
      status: "Not Integrated",
    });
    this.audit(receipt.id, receipt.status.toUpperCase(), null, { reason });
    this.refreshShortages();
    this.refreshSubscriptions();
  }
  dishonorCheck(id: string, reason: string) {
    this.allow("CASH", "AR", "FM");
    const receipt = this.state.receipts.find((r) => r.id === id);
    requireValue(
      receipt && isCheck(receipt.mode) && receipt.status === "Posted",
      "Only posted check collections can be dishonored.",
    );
    this.reverseReceipt(receipt, reason, true);
    const customer = this.customer(receipt.customerId);
    customer.hold = true;
    const fee = customer.bounceFee ?? 100000;
    if (fee)
      this.automaticInvoice(
        customer.id,
        "DM",
        fee,
        `Returned check ${receipt.id}: ${reason}`,
        this.state.businessDate,
        this.state.businessDate,
        "",
        "",
        "4210",
        "EXEMPT",
      );
    this.audit(customer.id, "CREDIT_HOLD", false, { hold: true, reason });
  }
  createMemo(input: MemoInput) {
    this.allow("CSR", "AR", "FM");
    this.customer(input.customerId);
    requireValue(
      cents(input.amount) > 0 &&
        input.reason.trim() &&
        MEMO_CATEGORIES.includes(input.category),
      "Memo needs a positive amount, category and reason.",
    );
    dateValue(input.due);
    if (input.invoiceId) {
      const invoice = this.invoice(input.invoiceId);
      requireValue(
        invoice.customerId === input.customerId &&
          posted(invoice) &&
          !invoice.writtenOff,
        "Related invoice must be posted for the same customer and not written off.",
      );
    }
    const memo: Memo = {
      ...structuredClone(input),
      id: this.id(input.kind === "CM" ? "CMD" : "DMD"),
      no: "",
      status: "Pending",
    };
    this.state.memos.push(memo);
    this.request(
      "MEMO",
      memo.id,
      input.customerId,
      input.amount,
      input.reason,
      input.kind === "CM" && input.amount > 5000000 ? "FM" : "AR",
    );
    this.audit(memo.id, "CREATE_MEMO", null, memo);
    return memo.id;
  }
  private postMemo(memo: Memo) {
    requireValue(memo.status === "Pending", "Memo is not pending.");
    const customer = this.customer(memo.customerId);
    const invoice = memo.invoiceId ? this.invoice(memo.invoiceId) : undefined;
    if (invoice)
      requireValue(
        posted(invoice) && !invoice.writtenOff,
        "Related invoice is no longer eligible.",
      );
    if (memo.kind === "DM") {
      const nonVat = [
        "Late-payment penalty",
        "Returned check charges",
      ].includes(memo.category);
      const vat = nonVat ? "EXEMPT" : invoice?.vatClass || customer.vat;
      const account: Account =
        memo.category === "Late-payment penalty"
          ? "4200"
          : memo.category === "Returned check charges"
            ? "4210"
            : memo.category === "Early termination fee"
              ? "4220"
              : memo.category === "Reimbursable charges"
                ? "4110"
                : invoice?.deferredBase
                  ? "2200"
                  : invoice?.kind === "SERVICE"
                    ? "4120"
                    : "4110";
      const from = account === "2200" ? invoice?.from || "" : "";
      const to = from ? invoice!.to : "";
      const dm = this.automaticInvoice(
        customer.id,
        "DM",
        memo.amount,
        memo.reason,
        this.state.businessDate,
        memo.due,
        from,
        to,
        account,
        vat,
      );
      memo.no = dm.no;
    } else {
      const vatClass = invoice?.vatClass || customer.vat;
      const base =
        vatClass === "VAT"
          ? memo.amount - ratio(memo.amount, 12, 112)
          : memo.amount;
      const vat = memo.amount - base;
      const unearned = invoice ? Math.min(base, deferredRemaining(invoice)) : 0;
      const applied = invoice
        ? Math.min(memo.amount, principalOpen(invoice))
        : 0;
      memo.no = this.id("CM");
      this.journal(memo.id, "Credit memo", memo.reason, [
        this.line("2200", unearned, 0),
        this.line("4190", base - unearned, 0),
        this.line("2100", vat, 0),
        this.line("1100", 0, applied, customer.id, invoice?.id),
        this.line("2210", 0, memo.amount - applied, customer.id),
      ]);
      if (invoice) {
        invoice.deferredCredits += unearned;
        invoice.paid += applied;
        invoiceStatus(invoice);
      }
      if (memo.refundAfter && memo.amount > applied)
        this.reserveRefund(
          customer.id,
          memo.amount - applied,
          "REFUND",
          `Termination refund ${memo.no}`,
        );
    }
    memo.status = "Approved";
    this.audit(memo.id, "POST_MEMO", null, memo.no);
    this.refreshShortages();
    this.refreshSubscriptions();
  }
  requestCreditAction(
    customerId: string,
    amount: number,
    type: "REFUND" | "INCOME",
    reason: string,
  ) {
    this.allow("AR", "FM");
    return this.reserveRefund(customerId, amount, type, reason);
  }
  private reserveRefund(
    customerId: string,
    amount: number,
    type: "REFUND" | "INCOME",
    reason: string,
    receiptId?: string,
  ) {
    this.customer(customerId);
    requireValue(
      ["REFUND", "INCOME"].includes(type) && cents(amount) > 0 && reason.trim(),
      "Credit action needs type, positive amount and reason.",
    );
    if (!receiptId)
      requireValue(
        amount <= availableCredit(this.state, customerId),
        "Credit is insufficient or already reserved.",
      );
    const id = this.id("RF");
    if (type === "REFUND" && !receiptId)
      this.journal(id, "Refund reservation", reason, [
        this.line("2210", amount, 0, customerId),
        this.line("2220", 0, amount, customerId),
      ]);
    this.state.refunds.push({
      id,
      customerId,
      amount,
      type,
      reason,
      date: this.state.businessDate,
      status: "Pending",
      receiptId,
    });
    this.request("REFUND", id, customerId, amount, reason, "FM");
    return id;
  }
  releaseRefund(id: string, method: string, reference: string) {
    this.allow("FM");
    const refund = this.state.refunds.find((r) => r.id === id);
    requireValue(
      refund?.type === "REFUND" && refund.status === "Approved",
      "Refund must be approved before release.",
    );
    requireValue(
      method.trim() && reference.trim(),
      "Payout method and reference are required.",
    );
    this.journal(id, "Refund release", `${method}: ${reference}`, [
      this.line("2220", refund.amount, 0, refund.customerId),
      this.line("1020", 0, refund.amount),
    ]);
    Object.assign(refund, { status: "Released", method, reference });
    this.audit(id, "RELEASE_REFUND", null, {
      method,
      reference,
      amount: refund.amount,
    });
  }
  recommendWriteOff(invoiceId: string, evidence: string) {
    this.allow("AR");
    const invoice = this.invoice(invoiceId);
    requireValue(
      posted(invoice) &&
        openAmount(invoice) > 0 &&
        invoice.due < this.state.businessDate,
      "Only overdue open invoices can be recommended for write-off.",
    );
    const approvalId = this.request(
      "WRITE_OFF",
      invoiceId,
      invoice.customerId,
      openAmount(invoice),
      evidence,
      "FM",
      invoice.revision,
    );
    this.audit(invoiceId, "WRITE_OFF_RECOMMENDATION", null, {
      approvalId,
      evidence,
      principal: principalOpen(invoice),
      penalty: penaltyOpen(invoice),
      daysOverdue: daysBetween(this.state.businessDate, invoice.due),
    });
    return approvalId;
  }
  decideApproval(id: string, approved: boolean, remarks: string) {
    requireValue(
      this.actor.approvals,
      "Approvals module permission is required.",
    );
    const approval = this.state.approvals.find((a) => a.id === id);
    requireValue(approval?.status === "Pending", "Approval is not pending.");
    requireValue(
      this.actor.id !== approval.requestedBy &&
        this.actor.id !== approval.reviewedBy,
      "Requester, reviewer and final signer must be different people.",
    );
    requireValue(
      approval.role === this.actor.role ||
        (approval.role === "AR" && this.actor.role === "FM"),
      "The required approver role is missing.",
    );
    requireValue(remarks.trim(), "Decision remarks are required.");
    if (!approved) {
      if (approval.kind === "MEMO")
        this.state.memos.find((m) => m.id === approval.recordId)!.status =
          "Rejected";
      if (approval.kind === "VOID_RECEIPT")
        this.state.receipts.find((r) => r.id === approval.recordId)!.status =
          "Posted";
      if (approval.kind === "REFUND") {
        const refund = this.state.refunds.find(
          (r) => r.id === approval.recordId,
        )!;
        if (refund.type === "REFUND")
          this.journal(refund.id, "Refund declined", remarks, [
            this.line("2220", refund.amount, 0, refund.customerId),
            this.line("2210", 0, refund.amount, refund.customerId),
          ]);
        refund.status = "Declined";
      }
      approval.status = "Rejected";
    } else {
      if (approval.kind === "INVOICE" || approval.kind === "OVERRIDE") {
        const invoice = this.invoice(approval.recordId);
        requireValue(
          invoice.revision === approval.revision &&
            invoice.total === approval.amount,
          "Invoice changed after request; submit a new approval.",
        );
        this.postInvoice(invoice, approval.kind === "OVERRIDE");
        this.state.approvals
          .filter(
            (a) =>
              a.recordId === invoice.id &&
              a.kind !== "WRITE_OFF" &&
              a.status === "Pending",
          )
          .forEach((a) => {
            a.status = "Approved";
          });
      } else if (approval.kind === "SUBSCRIPTION") {
        const subscription = this.subscription(approval.recordId);
        requireValue(
          subscription.status === "Draft" &&
            this.customer(subscription.customerId).status === "Active",
          "Activation requires a draft and active customer.",
        );
        subscription.status = "Active";
      } else if (approval.kind === "MEMO")
        this.postMemo(
          this.state.memos.find((m) => m.id === approval.recordId)!,
        );
      else if (approval.kind === "VOID_RECEIPT")
        this.reverseReceipt(
          this.state.receipts.find((r) => r.id === approval.recordId)!,
          approval.reason,
          false,
        );
      else if (approval.kind === "REFUND") {
        const refund = this.state.refunds.find(
          (r) => r.id === approval.recordId,
        )!;
        requireValue(
          refund.status === "Pending",
          "Credit action is no longer pending.",
        );
        if (refund.type === "INCOME") {
          requireValue(
            customerCredit(this.state, refund.customerId) >= refund.amount,
            "Credit balance is insufficient.",
          );
          this.journal(refund.id, "Credit to income", refund.reason, [
            this.line("2210", refund.amount, 0, refund.customerId),
            this.line("4230", 0, refund.amount),
          ]);
          refund.status = "Recognized";
        } else refund.status = "Approved";
      } else if (approval.kind === "WRITE_OFF") {
        const invoice = this.invoice(approval.recordId);
        requireValue(
          openAmount(invoice) === approval.amount,
          "Invoice balance changed; reject and recommend again with current evidence.",
        );
        if (approval.role === "FM") {
          approval.reviewedBy = this.actor.id;
          approval.role = "GM";
          this.audit(approval.recordId, "WRITE_OFF_REVIEW", null, {
            remarks,
            amount: approval.amount,
          });
          return;
        }
        const allowance = Math.min(
          Math.max(0, -balance(this.state, "1109")),
          approval.amount,
        );
        this.journal(invoice.id, "Write-off", approval.reason, [
          this.line("1109", allowance, 0),
          this.line("6100", approval.amount - allowance, 0),
          this.line(
            "1100",
            0,
            principalOpen(invoice),
            invoice.customerId,
            invoice.id,
          ),
          this.line(
            "1100",
            0,
            penaltyOpen(invoice),
            invoice.customerId,
            invoice.id,
            true,
          ),
        ]);
        invoice.writtenOff += approval.amount;
        invoice.paid = invoice.total;
        invoice.penaltyPaid = invoice.penalty;
        invoiceStatus(invoice);
        this.refreshShortages();
        this.refreshSubscriptions();
      }
      approval.status = "Approved";
    }
    this.audit(approval.recordId, approved ? "APPROVE" : "DECLINE", null, {
      approvalId: id,
      remarks,
      role: this.actor.role,
    });
  }
  logFollowUp(input: FollowUpInput) {
    this.allow("AR", "FM");
    this.customer(input.customerId);
    this.validDate(input.date);
    requireValue(
      new Set(input.invoiceIds).size === input.invoiceIds.length,
      "An invoice may be selected only once.",
    );
    requireValue(
      CHANNELS.includes(input.channel) &&
        OUTCOMES.includes(input.outcome) &&
        input.notes.trim(),
      "Follow-up needs a channel, outcome and discussion notes.",
    );
    input.invoiceIds.forEach((id) => {
      const invoice = this.invoice(id);
      requireValue(
        invoice.customerId === input.customerId &&
          posted(invoice) &&
          openAmount(invoice) > 0 &&
          invoice.due < input.date,
        "Follow-up invoices must be overdue open invoices of the selected customer.",
      );
    });
    if (input.outcome === "Promise to pay") {
      requireValue(
        cents(input.promisedAmount) > 0 && input.promisedDate >= input.date,
        "Promise needs a positive amount and a date on or after contact.",
      );
      dateValue(input.promisedDate);
    }
    if (input.nextDate) {
      dateValue(input.nextDate);
      requireValue(
        input.nextDate >= input.date,
        "Next contact cannot precede this contact.",
      );
    }
    const id = this.id("FU");
    this.state.followUps.push({ ...structuredClone(input), id });
    this.audit(id, "LOG_FOLLOW_UP", null, input);
    this.audit(input.customerId, "FOLLOW_UP", null, id);
    return id;
  }
  reviewEcl() {
    this.allow("AR", "FM");
    this.openPeriod(this.state.businessDate);
    const calculation = ecl(this.state);
    if (calculation.adjustment)
      this.journal(
        "ECL",
        "ECL provision",
        "PFRS 9 aging matrix",
        calculation.adjustment > 0
          ? [
              this.line("6100", calculation.adjustment, 0),
              this.line("1109", 0, calculation.adjustment),
            ]
          : [
              this.line("1109", -calculation.adjustment, 0),
              this.line("6100", 0, -calculation.adjustment),
            ],
      );
    this.state.eclReviews.push({
      month: this.state.businessDate.slice(0, 7),
      date: this.state.businessDate,
      required: calculation.required,
      fingerprint: eclFingerprint(this.state),
    });
    this.audit("ECL", "REVIEW_ECL", null, calculation);
    return calculation;
  }
  setEclRates(rates: ARState["eclRates"], reason: string) {
    this.allow("FM");
    requireValue(
      rates.length === 5 &&
        rates.every(
          (r) =>
            Number.isFinite(r) &&
            r >= 0 &&
            r <= 100 &&
            Number.isInteger(r * 100),
        ) &&
        reason.trim(),
      "Five valid percentage rates and a reason are required.",
    );
    const before = this.state.eclRates;
    this.state.eclRates = [...rates];
    this.audit("ECL", "SET_RATES", before, { rates, reason });
  }
  closePeriod(month: string, remarks: string) {
    this.allow("AR", "FM");
    requireValue(remarks.trim(), "Closing remarks are required.");
    const end = monthEnd(month);
    requireValue(
      this.state.businessDate === end,
      "Close at the selected month's final business date before later posting.",
    );
    requireValue(
      this.state.periods[month] !== "Closed",
      "Period is already closed.",
    );
    const earliest =
      this.state.journals.map((j) => j.date.slice(0, 7)).sort()[0] || month;
    for (
      let prior = earliest;
      prior < month;
      prior = addMonths(`${prior}-01`, 1).slice(0, 7)
    )
      requireValue(
        this.state.periods[prior] === "Closed",
        `Close ${prior} first.`,
      );
    const failures = checklist(this.state, month).filter((c) => !c.ok);
    requireValue(
      !failures.length,
      `Cannot close: ${failures.map((c) => c.label).join("; ")}`,
    );
    this.state.periods[month] = "Closed";
    this.audit(month, "CLOSE_PERIOD", "Open", { remarks, status: "Closed" });
  }
  reopenPeriod(month: string, reason: string, remarks: string) {
    this.allow("FM");
    requireValue(
      this.state.periods[month] === "Closed" && reason.trim() && remarks.trim(),
      "Select a closed period and supply a reason and remarks.",
    );
    requireValue(
      !Object.entries(this.state.periods).some(
        ([key, value]) => key > month && value === "Closed",
      ),
      "Reopen later periods first.",
    );
    this.state.periods[month] = "Open";
    this.audit(month, "REOPEN_PERIOD", "Closed", {
      status: "Open",
      reason,
      remarks,
    });
  }
  saveTemplate(input: PrintTemplate) {
    this.allow("FM");
    requireValue(
      input.id.trim() &&
        input.name.trim() &&
        input.title.trim() &&
        ["letter", "half-letter"].includes(input.paper) &&
        ["INVOICE", "RECEIPT", "SOA", "CM", "DM"].includes(input.kind),
      "Template ID, kind, name, title and paper are required.",
    );
    const index = this.state.templates.findIndex((t) => t.id === input.id);
    const before = index < 0 ? null : this.state.templates[index];
    if (index < 0) this.state.templates.push(structuredClone(input));
    else this.state.templates[index] = structuredClone(input);
    this.audit(input.id, "SAVE_PRINT_TEMPLATE", before, input);
  }
  logPrint(recordId: string, templateId: string) {
    const template = this.state.templates.find((t) => t.id === templateId);
    requireValue(template, "Print template not found.");
    if (template.kind === "INVOICE") {
      const invoice = this.invoice(recordId);
      requireValue(
        posted(invoice) && invoice.manualNo,
        "Only posted, numbered invoices can print.",
      );
    } else if (template.kind === "RECEIPT")
      requireValue(
        this.state.receipts.some((r) => r.id === recordId),
        "Receipt not found.",
      );
    else if (template.kind === "SOA") this.customer(recordId);
    else
      requireValue(
        this.state.memos.some(
          (m) =>
            m.id === recordId &&
            m.kind === template.kind &&
            m.status === "Approved",
        ),
        "Only approved memos can print.",
      );
    this.audit(recordId, "PRINT_REQUESTED", null, { templateId });
  }
  acknowledgeReminders() {
    this.audit("REMINDERS", "ACKNOWLEDGE_REMINDERS", null, {
      overdue: aging(this.state).filter((r) => r.days > 0).length,
      needsFollowUp: needsFollowUp(this.state).map((c) => c.id),
    });
  }
}

export function collectionProblems(
  state: ARState,
  draft: CollectionInput & { id?: string },
): string[] {
  const problems: string[] = [];
  const customer = state.customers.find((c) => c.id === draft.customerId);
  if (!customer) return ["Select a customer."];
  const validMoney = [
    draft.cash,
    draft.cwt,
    draft.credit,
    draft.shortage?.amount || 0,
    draft.excess?.amount || 0,
    ...draft.items.map((i) => i.amount),
  ].every((n) => Number.isSafeInteger(n) && n >= 0);
  if (!validMoney) return ["All amounts must be nonnegative integer centavos."];
  if (!MODES.includes(draft.mode))
    problems.push("Select a valid payment mode.");
  if (!draft.collector.trim() || !draft.receiptNo.trim())
    problems.push("Collector and receipt number are required.");
  if (
    state.receipts.some(
      (r) => r.receiptNo.toLowerCase() === draft.receiptNo.trim().toLowerCase(),
    )
  )
    problems.push("Receipt number is already used or retired.");
  if (!draft.items.length && !draft.excess?.amount)
    problems.push("Select open items or record an unapplied payment.");
  if (draft.cash + draft.cwt + draft.credit <= 0)
    problems.push("A positive settlement is required.");
  const selected = sum(draft.items.map((i) => i.amount));
  const shortage = draft.shortage?.amount || 0;
  const excess = draft.excess?.amount || 0;
  if (
    sum([draft.cash, draft.cwt, draft.credit, shortage]) !==
    sum([selected, excess])
  )
    problems.push(
      "Cash + CWT + credit must equal allocation + unapplied amount - shortage.",
    );
  if (draft.credit > availableCredit(state, customer.id))
    problems.push("Applied credit exceeds the available unreserved credit.");
  if (draft.credit && excess)
    problems.push("Credits cannot be combined with overpayments.");
  if (draft.credit && shortage && draft.shortage?.treatment === "ABSORB")
    problems.push("Remove applied credits before absorbing a shortage.");
  if (shortage && excess)
    problems.push("A receipt cannot be both short and overpaid.");
  if (
    excess &&
    !["CREDIT", "REFUND", "INCOME"].includes(draft.excess!.disposition)
  )
    problems.push("Select the overpayment treatment.");
  if (shortage) {
    if (
      !SHORTAGE_REASONS.includes(draft.shortage!.reason) ||
      (draft.shortage!.reason === "Other" && !draft.shortage!.remarks.trim())
    )
      problems.push("A shortage requires a reason and remarks for Other.");
    if (!["OPEN", "ABSORB"].includes(draft.shortage!.treatment))
      problems.push("Select OPEN or ABSORB shortage treatment.");
    if (!customer.partial && draft.shortage!.treatment === "OPEN")
      problems.push("A full-payment-only shortage cannot remain OPEN.");
  }
  if (new Set(draft.items.map((i) => i.invoiceId)).size !== draft.items.length)
    problems.push("Duplicate invoice allocations are not allowed.");
  let principal = 0;
  let penalties = 0;
  for (const item of draft.items) {
    const invoice = state.invoices.find((i) => i.id === item.invoiceId);
    if (
      !invoice ||
      invoice.customerId !== customer.id ||
      !posted(invoice) ||
      openAmount(invoice) <= 0
    ) {
      problems.push(
        "Allocation must reference an open invoice for this customer.",
      );
      continue;
    }
    if (item.amount <= 0 || item.amount > openAmount(invoice))
      problems.push(
        "Allocation exceeds the invoice open balance or is not positive.",
      );
    if (invoice.date > draft.date)
      problems.push(
        "A collection cannot settle an invoice dated after the collection date.",
      );
    if (!customer.partial && item.amount !== openAmount(invoice))
      problems.push(
        "Full-payment-only customers require the complete invoice balance.",
      );
    const penalty = Math.min(item.amount, penaltyOpen(invoice));
    penalties += penalty;
    principal += item.amount - penalty;
    if (
      state.drafts.some(
        (d) =>
          d.id !== draft.id &&
          d.status === "Draft" &&
          d.items.some((i) => i.invoiceId === item.invoiceId),
      )
    )
      problems.push("Invoice is reserved in another collection draft.");
  }
  if (shortage > principal)
    problems.push(
      "Shortage exceeds allocated principal; penalties must be settled first.",
    );
  if (draft.cwt > principal - shortage || penalties > draft.cash + draft.credit)
    problems.push(
      "CWT can settle principal only, not penalties or overpayments.",
    );
  if (
    isCheck(draft.mode) &&
    (!draft.reference.trim() || !draft.bank.trim() || !draft.checkDate)
  )
    problems.push("Check number, drawee bank and date are required.");
  if (isCheck(draft.mode) && draft.checkDate) {
    try {
      dateValue(draft.checkDate);
      if (draft.checkDate > draft.date !== (draft.mode === "Post-Dated Check"))
        problems.push("Check type does not match check maturity date.");
    } catch {
      problems.push("Invalid check date.");
    }
  }
  if (customer.hold && isCheck(draft.mode))
    problems.push("Customer is on credit hold; checks are not accepted.");
  if (
    draft.mode !== "Cash" &&
    !isCheck(draft.mode) &&
    draft.cash > 0 &&
    !draft.reference.trim()
  )
    problems.push("Electronic payments require a reference number.");
  if (draft.cwt && (!draft.certificate.trim() || !draft.atc.trim()))
    problems.push("CWT needs ATC and BIR 2307 certificate reference.");
  try {
    dateValue(draft.date);
    if (
      draft.date > state.businessDate ||
      state.periods[draft.date.slice(0, 7)] === "Closed"
    )
      problems.push("Collection date is future or belongs to a closed period.");
  } catch {
    problems.push("Collection date is invalid.");
  }
  return [...new Set(problems)];
}

export function fifo(
  state: ARState,
  customerId: string,
  amount: number,
): { items: { invoiceId: string; amount: number }[]; unapplied: number } {
  cents(amount);
  let left = amount;
  const invoices = state.invoices
    .filter(
      (i) =>
        i.customerId === customerId &&
        posted(i) &&
        openAmount(i) > 0 &&
        !state.drafts.some(
          (d) =>
            d.status === "Draft" && d.items.some((a) => a.invoiceId === i.id),
        ),
    )
    .sort(
      (a, b) =>
        a.due.localeCompare(b.due) ||
        a.date.localeCompare(b.date) ||
        a.id.localeCompare(b.id),
    );
  const items = invoices.map((i) => ({ invoiceId: i.id, amount: 0 }));
  invoices.forEach((invoice, index) => {
    const value = Math.min(left, penaltyOpen(invoice));
    items[index].amount += value;
    left -= value;
  });
  invoices.forEach((invoice, index) => {
    const value = Math.min(left, principalOpen(invoice));
    items[index].amount += value;
    left -= value;
  });
  return { items: items.filter((i) => i.amount > 0), unapplied: left };
}

export function assertIntegrity(state: ARState): void {
  requireValue(state.version === 1, "Unsupported AR state version.");
  dateValue(state.businessDate);
  for (const journal of state.journals) {
    dateValue(journal.date);
    requireValue(
      sum(journal.lines.map((l) => l.debit - l.credit)) === 0,
      "Journal is out of balance.",
    );
    journal.lines.forEach((l) => {
      cents(l.debit);
      cents(l.credit);
      requireValue(ACCOUNTS[l.account], "Unknown account.");
    });
  }
  for (const invoice of state.invoices) {
    [
      invoice.total,
      invoice.base,
      invoice.vat,
      invoice.paid,
      invoice.penalty,
      invoice.penaltyPaid,
      invoice.deferredBase,
      invoice.recognized,
      invoice.deferredCredits,
    ].forEach((n) => cents(n));
    requireValue(
      invoice.total === invoice.base + invoice.vat &&
        principalOpen(invoice) >= 0 &&
        penaltyOpen(invoice) >= 0 &&
        deferredRemaining(invoice) >= 0,
      "Invoice balances are invalid.",
    );
    requireValue(
      state.customers.some((c) => c.id === invoice.customerId),
      "Invoice customer does not exist.",
    );
  }
  requireValue(
    balance(state, "1100") ===
      sum(state.invoices.filter(posted).map(openAmount)),
    "AR subledger does not reconcile to the ledger.",
  );
  requireValue(
    -balance(state, "2200") ===
      sum(state.invoices.filter(posted).map(deferredRemaining)),
    "Deferred revenue does not reconcile.",
  );
  for (const customer of state.customers) {
    requireValue(
      availableCredit(state, customer.id) >= 0,
      "Customer credit is negative or over-reserved.",
    );
    const payable = sum(
      state.refunds
        .filter(
          (r) =>
            r.customerId === customer.id &&
            r.type === "REFUND" &&
            ["Pending", "Approved"].includes(r.status),
        )
        .map((r) => r.amount),
    );
    requireValue(
      -balance(state, "2220", customer.id) === payable,
      "Refunds payable does not reconcile.",
    );
  }
  const numbers = state.invoices
    .filter((i) => i.manualNo)
    .map((i) => `${i.booklet}:${i.manualNo!.toLowerCase()}`);
  requireValue(
    new Set(numbers).size === numbers.length,
    "Duplicate booklet numbers.",
  );
  for (const records of [
    state.customers,
    state.plans,
    state.invoices,
    state.subscriptions,
    state.drafts,
    state.receipts,
    state.memos,
    state.refunds,
    state.approvals,
    state.journals,
    state.audit,
  ])
    requireValue(
      new Set(records.map((r) => r.id)).size === records.length,
      "Duplicate record IDs.",
    );
}
