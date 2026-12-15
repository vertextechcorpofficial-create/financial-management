import test from "node:test";
import assert from "node:assert/strict";
import type { Actor, CollectionInput, InvoiceInput } from "../types";
import {
  aging,
  assertIntegrity,
  availableCredit,
  balance,
  blankCustomer,
  checklist,
  customerCredit,
  deferredRemaining,
  ecl,
  emptyState,
  fifo,
  openAmount,
  promiseStatus,
  transact,
} from "../domain/engine";
import type { AREngine } from "../domain/engine";
import { addMonths, parseMoney } from "../domain/money";
import {
  ARService,
  decodeState,
  MemoryRepository,
} from "../services/repository";
import { bir2307, csv, deferredRevenue } from "../services/reports";
import { DEMO_ACTORS, demoState, invoiceDefaults } from "../services/demo";

const [csr, cash, ar, fm, gm] = DEMO_ACTORS;
function fixture() {
  let state = emptyState("2026-11-01");
  const run = <T>(actor: Actor, fn: (engine: AREngine) => T) => {
    const result = transact(state, actor, fn, "2026-11-01T01:00:00.000Z");
    state = result.state;
    return result.result;
  };
  const customerId = run(csr, (e) =>
    e.saveCustomer({
      ...blankCustomer(),
      name: "Test Corp",
      address: { ...blankCustomer().address, city: "Dagupan", street: "Main" },
      birRegistration: "VAT",
      billingTypes: ["ONE_TIME", "SUBSCRIPTION"],
      terms: 0,
      overpayment: "CREDIT",
    }),
  );
  const invoice = (
    amount = 1120000,
    kind: "SALES" | "SERVICE" = "SALES",
    input: Partial<InvoiceInput> = {},
  ) => {
    const id = run(csr, (e) =>
      e.saveInvoice({
        ...invoiceDefaults(customerId, kind, state.businessDate),
        lines: [
          {
            description: "Product",
            kind: kind === "SALES" ? "GOODS" : "SERVICE",
            unit: "unit",
            quantity: 1,
            price: amount,
          },
        ],
        ...input,
      }),
    );
    run(ar, (e) =>
      e.decideApproval(
        state.approvals.find(
          (a) => a.recordId === id && a.status === "Pending",
        )!.id,
        true,
        "Reviewed",
      ),
    );
    return id;
  };
  const draft = (
    invoiceId: string,
    amount: number,
    overrides: Partial<CollectionInput> = {},
  ) =>
    run(cash, (e) =>
      e.saveCollection({
        customerId,
        date: state.businessDate,
        collector: "Cashier",
        receiptNo: `MANUAL-${state.drafts.length + 1}`,
        mode: "Cash",
        cash: amount,
        cwt: 0,
        credit: 0,
        reference: "",
        bank: "",
        checkDate: "",
        certificate: "",
        atc: "",
        items: [{ invoiceId, amount }],
        ...overrides,
      }),
    );
  const pay = (
    invoiceId: string,
    amount: number,
    overrides: Partial<CollectionInput> = {},
  ) => {
    const id = draft(invoiceId, amount, overrides);
    return run(cash, (e) => e.postCollection(id));
  };
  return {
    get state() {
      return state;
    },
    run,
    customerId,
    invoice,
    draft,
    pay,
  };
}

test("VAT-inclusive amounts and exact money parsing", () => {
  const f = fixture();
  const id = f.invoice();
  const invoice = f.state.invoices.find((i) => i.id === id)!;
  assert.equal(invoice.base, 1000000);
  assert.equal(invoice.vat, 120000);
  assert.equal(balance(f.state, "1100"), 1120000);
  assert.equal(parseMoney("100.01"), 10001);
  assert.throws(() => parseMoney("1.001"));
  assert.throws(() => parseMoney("NaN"));
  assert.throws(() => parseMoney("-1"));
});
test("line discounts reduce transaction price and mixed revenue splits", () => {
  const f = fixture();
  const id = f.invoice(1, "SERVICE", {
    lines: [
      {
        description: "Goods",
        kind: "GOODS",
        unit: "pc",
        quantity: 2,
        price: 560000,
      },
      {
        description: "Install",
        kind: "SERVICE",
        unit: "day",
        quantity: 1,
        price: 560000,
        discount: { type: "FIXED", value: 112000 },
      },
    ],
  });
  const invoice = f.state.invoices.find((i) => i.id === id)!;
  assert.equal(invoice.total, 1568000);
  assert.equal(invoice.base, 1400000);
  assert.equal(-balance(f.state, "4110"), 1000000);
  assert.equal(-balance(f.state, "4120"), 400000);
});
test("percentage discount is per line; fixed discount is capped", () => {
  const f = fixture();
  const id = f.invoice(1, "SALES", {
    lines: [
      {
        description: "A",
        kind: "GOODS",
        unit: "pc",
        quantity: 2,
        price: 560000,
        discount: { type: "PERCENT", value: 10 },
      },
      {
        description: "B",
        kind: "GOODS",
        unit: "pc",
        quantity: 1,
        price: 10000,
        discount: { type: "FIXED", value: 20000 },
      },
    ],
  });
  assert.equal(f.state.invoices.find((i) => i.id === id)!.total, 1008000);
});
test("partial cash and CWT settle invoices and reconcile", () => {
  const f = fixture();
  const id = f.invoice();
  f.pay(id, 600000);
  assert.equal(openAmount(f.state.invoices[0]), 520000);
  assert.equal(f.state.invoices[0].status, "Partially Paid");
  f.pay(id, 500000, {
    cwt: 20000,
    certificate: "2307-1",
    atc: "WC160",
    items: [{ invoiceId: id, amount: 520000 }],
  });
  assert.equal(f.state.invoices[0].status, "Paid");
  assert.equal(balance(f.state, "1150"), 20000);
  assert.equal(bir2307(f.state, 2026, 4).length, 1);
  assertIntegrity(f.state);
});
test("unbalanced collection fails atomically", () => {
  const f = fixture();
  const id = f.invoice();
  const draft = f.draft(id, 1000000, {
    items: [{ invoiceId: id, amount: 1120000 }],
  });
  const before = structuredClone(f.state);
  assert.throws(
    () => f.run(cash, (e) => e.postCollection(draft)),
    /must equal/,
  );
  assert.deepEqual(f.state, before);
});
test("cross-customer, duplicate and reserved invoice allocations are blocked", () => {
  const f = fixture();
  const id = f.invoice();
  f.draft(id, 10000);
  assert.throws(() => f.draft(id, 10000), /reserved/);
  assert.equal(fifo(f.state, f.customerId, 10000).items.length, 0);
  assert.throws(
    () =>
      f.draft(id, 10000, {
        items: [
          { invoiceId: id, amount: 1 },
          { invoiceId: id, amount: 1 },
        ],
      }),
    /once/,
  );
  const second = f.run(csr, (e) =>
    e.saveCustomer({
      ...blankCustomer(),
      name: "Other",
      billingTypes: ["ONE_TIME"],
    }),
  );
  assert.throws(
    () => f.draft(id, 10000, { customerId: second }),
    /another customer/,
  );
});
test("draft deletion releases reservations and retains audit history", () => {
  const f = fixture();
  const id = f.invoice();
  const draft = f.draft(id, 10000);
  f.run(cash, (e) => e.deleteCollection(draft));
  assert.equal(fifo(f.state, f.customerId, 10000).items.length, 1);
  assert.equal(f.state.drafts[0].status, "Deleted");
});
test("shortage OPEN can be absorbed later or collected", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.pay(id, 90000, {
    items: [{ invoiceId: id, amount: 100000 }],
    shortage: {
      amount: 10000,
      reason: "Bank charges",
      remarks: "",
      treatment: "OPEN",
    },
  });
  assert.equal(openAmount(f.state.invoices[0]), 10000);
  const shortageId = f.state.shortages[0].id;
  f.run(ar, (e) => e.absorbShortage(shortageId, 4000, "Rounding", ""));
  f.pay(id, 6000);
  assert.equal(f.state.shortages[0].remaining, 0);
  assert.equal(balance(f.state, "6200"), 4000);
  assert.equal(f.state.invoices[0].status, "Paid");
  assert.throws(() =>
    f.run(ar, (e) => e.absorbShortage(shortageId, 1, "Other", "")),
  );
});
test("full-payment-only rejects OPEN but permits ABSORB", () => {
  const f = fixture();
  f.run(csr, (e) =>
    e.saveCustomer({ ...f.state.customers[0], partial: false }, f.customerId),
  );
  const id = f.invoice(100000);
  const draft = f.draft(id, 99000, {
    items: [{ invoiceId: id, amount: 100000 }],
    shortage: {
      amount: 1000,
      reason: "Bank charges",
      remarks: "",
      treatment: "OPEN",
    },
  });
  assert.throws(
    () => f.run(cash, (e) => e.postCollection(draft)),
    /full-payment-only/i,
  );
  f.run(cash, (e) =>
    e.saveCollection(
      {
        ...f.state.drafts[0],
        shortage: { ...f.state.drafts[0].shortage!, treatment: "ABSORB" },
      },
      draft,
    ),
  );
  f.run(cash, (e) => e.postCollection(draft));
  assert.equal(f.state.invoices[0].status, "Paid");
  assert.equal(balance(f.state, "6200"), 1000);
});
test("overpayment becomes credit and credit offsets a later invoice", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.pay(id, 120000, {
    items: [{ invoiceId: id, amount: 100000 }],
    excess: { amount: 20000, disposition: "CREDIT" },
  });
  assert.equal(customerCredit(f.state, f.customerId), 20000);
  const next = f.invoice(100000);
  f.pay(next, 80000, {
    credit: 20000,
    items: [{ invoiceId: next, amount: 100000 }],
  });
  assert.equal(customerCredit(f.state, f.customerId), 0);
});
test("refund reservation, independent approval and release", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.pay(id, 120000, {
    items: [{ invoiceId: id, amount: 100000 }],
    excess: { amount: 20000, disposition: "CREDIT" },
  });
  const refund = f.run(ar, (e) =>
    e.requestCreditAction(f.customerId, 20000, "REFUND", "Customer request"),
  );
  assert.equal(customerCredit(f.state, f.customerId), 0);
  assert.equal(-balance(f.state, "2220"), 20000);
  assert.throws(
    () => f.run(fm, (e) => e.releaseRefund(refund, "Wire", "PAY-1")),
    /approved/,
  );
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === refund)!.id,
      true,
      "Verified",
    ),
  );
  assert.throws(
    () => f.run(fm, (e) => e.releaseRefund(refund, "Wire", "")),
    /reference/,
  );
  f.run(fm, (e) => e.releaseRefund(refund, "Wire", "PAY-1"));
  assert.equal(balance(f.state, "2220"), 0);
  assert.throws(() =>
    f.run(fm, (e) => e.releaseRefund(refund, "Wire", "PAY-2")),
  );
});
test("income requests reserve available credit and rejection releases it", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.pay(id, 120000, {
    items: [{ invoiceId: id, amount: 100000 }],
    excess: { amount: 20000, disposition: "CREDIT" },
  });
  const request = f.run(ar, (e) =>
    e.requestCreditAction(f.customerId, 20000, "INCOME", "Unclaimed credit"),
  );
  assert.equal(availableCredit(f.state, f.customerId), 0);
  assert.throws(
    () =>
      f.run(ar, (e) =>
        e.requestCreditAction(f.customerId, 1, "REFUND", "Duplicate"),
      ),
    /insufficient/,
  );
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === request)!.id,
      false,
      "Not forfeited",
    ),
  );
  assert.equal(availableCredit(f.state, f.customerId), 20000);
});
test("overpayment refund is reserved and void reversal cancels pending request", () => {
  const f = fixture();
  const id = f.invoice(100000);
  const receipt = f.pay(id, 120000, {
    items: [{ invoiceId: id, amount: 100000 }],
    excess: { amount: 20000, disposition: "REFUND" },
  });
  assert.equal(-balance(f.state, "2220"), 20000);
  f.run(cash, (e) => e.requestReceiptVoid(receipt, "Wrong customer"));
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === receipt)!.id,
      true,
      "Verified void",
    ),
  );
  assert.equal(balance(f.state, "2220"), 0);
  assert.equal(openAmount(f.state.invoices[0]), 100000);
  assert.equal(f.state.refunds[0].status, "Cancelled");
});
test("dishonored checks reverse payment, add fee, invalidate CWT report and impose hold", () => {
  const f = fixture();
  const id = f.invoice(112000);
  const receipt = f.pay(id, 110000, {
    mode: "Post-Dated Check",
    reference: "CHECK-1",
    bank: "BDO",
    checkDate: "2026-12-01",
    cwt: 2000,
    certificate: "2307",
    atc: "WC160",
    items: [{ invoiceId: id, amount: 112000 }],
  });
  assert.equal(balance(f.state, "1030"), 110000);
  f.run(cash, (e) => e.dishonorCheck(receipt, "DAIF"));
  assert.equal(f.state.customers[0].hold, true);
  assert.equal(openAmount(f.state.invoices[0]), 112000);
  assert.equal(f.state.invoices[1].kind, "DM");
  assert.equal(f.state.invoices[1].vat, 0);
  assert.equal(bir2307(f.state, 2026, 4).length, 0);
  const draft = f.draft(id, 112000, {
    mode: "Dated Check",
    reference: "CHK-2",
    bank: "BPI",
    checkDate: "2026-11-01",
  });
  assert.throws(
    () => f.run(cash, (e) => e.postCollection(draft)),
    /credit hold/,
  );
});
test("receipt reversal also reverses absorbed shortage", () => {
  const f = fixture();
  const id = f.invoice(100000);
  const receipt = f.pay(id, 99000, {
    items: [{ invoiceId: id, amount: 100000 }],
    shortage: {
      amount: 1000,
      reason: "Rounding",
      remarks: "",
      treatment: "ABSORB",
    },
  });
  f.run(cash, (e) => e.requestReceiptVoid(receipt, "Error"));
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === receipt)!.id,
      true,
      "Reviewed",
    ),
  );
  assert.equal(balance(f.state, "6200"), 0);
  assert.equal(openAmount(f.state.invoices[0]), 100000);
});
test("invoice numbering is unique per booklet, including void drafts", () => {
  const f = fixture();
  const id = f.run(csr, (e) =>
    e.saveInvoice({
      ...invoiceDefaults(f.customerId, "SALES", f.state.businessDate),
      lines: [
        {
          description: "G",
          kind: "GOODS",
          unit: "pc",
          quantity: 1,
          price: 100,
        },
      ],
    }),
  );
  f.run(csr, (e) => e.setInvoiceNumber(id, "SI", "001", f.state.businessDate));
  f.run(csr, (e) => e.voidInvoice(id, "Spoiled"));
  const next = f.invoice();
  assert.throws(
    () =>
      f.run(csr, (e) =>
        e.setInvoiceNumber(next, "SI", "001", f.state.businessDate),
      ),
    /already used/,
  );
  f.run(csr, (e) =>
    e.setInvoiceNumber(next, "SV", "001", f.state.businessDate),
  );
  assert.throws(
    () => f.run(csr, (e) => e.voidInvoice(next, "Wrong")),
    /Only draft/,
  );
});
test("credit limit override is independent, scoped and posts automatically", () => {
  const f = fixture();
  f.run(csr, (e) =>
    e.saveCustomer(
      { ...f.state.customers[0], creditLimit: 100000 },
      f.customerId,
    ),
  );
  const input = {
    ...invoiceDefaults(f.customerId, "SALES", f.state.businessDate),
    lines: [
      {
        description: "G",
        kind: "GOODS" as const,
        unit: "pc",
        quantity: 1,
        price: 200000,
      },
    ],
  };
  const id = f.run(csr, (e) => e.saveInvoice(input));
  assert.throws(
    () =>
      f.run(ar, (e) =>
        e.decideApproval(
          f.state.approvals.find((a) => a.recordId === id)!.id,
          true,
          "Reviewed",
        ),
      ),
    /Credit limit/,
  );
  f.run(ar, (e) => e.requestOverride(id, "Approved order"));
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === id && a.kind === "OVERRIDE")!
        .id,
      true,
      "Credit exception",
    ),
  );
  assert.equal(f.state.invoices[0].status, "Unpaid");
  assert.throws(() => f.invoice(10000), /Credit limit/);
});
test("TIN validation, duplicates, no-TIN warning and non-VAT buyer treatment", () => {
  const f = fixture();
  const id = f.invoice(100000);
  assert.equal(
    f.state.invoices.find((i) => i.id === id)!.buyerTinMissing,
    true,
  );
  assert.throws(
    () =>
      f.run(csr, (e) =>
        e.saveCustomer({ ...f.state.customers[0], tin: "123" }, f.customerId),
      ),
    /TIN/,
  );
  f.run(csr, (e) =>
    e.saveCustomer(
      { ...f.state.customers[0], tin: "123-456-789-00000" },
      f.customerId,
    ),
  );
  assert.throws(
    () =>
      f.run(csr, (e) =>
        e.saveCustomer({
          ...blankCustomer(),
          name: "Dup",
          billingTypes: ["ONE_TIME"],
          tin: "123-456-789-00000",
        }),
      ),
    /already belongs/,
  );
  f.run(csr, (e) =>
    e.saveCustomer(
      { ...f.state.customers[0], birRegistration: "NONVAT" },
      f.customerId,
    ),
  );
  f.invoice(112000);
  assert.equal(f.state.invoices[1].vat, 12000);
});
test("permission and segregation of duties checks are enforced", () => {
  const f = fixture();
  assert.throws(
    () =>
      f.run(cash, (e) =>
        e.savePlan({
          name: "Bad",
          monthlyPrice: 1,
          description: "",
          cycles: [1],
        }),
      ),
    /not permitted/,
  );
  const id = f.run(fm, (e) =>
    e.saveInvoice({
      ...invoiceDefaults(f.customerId, "SALES", f.state.businessDate),
      lines: [
        {
          description: "G",
          kind: "GOODS",
          unit: "pc",
          quantity: 1,
          price: 10000,
        },
      ],
    }),
  );
  assert.throws(
    () =>
      f.run(fm, (e) =>
        e.decideApproval(
          f.state.approvals.find((a) => a.recordId === id)!.id,
          true,
          "Self",
        ),
      ),
    /different people/,
  );
  assert.throws(
    () =>
      f.run({ ...ar, approvals: false }, (e) =>
        e.decideApproval(
          f.state.approvals.find((a) => a.recordId === id)!.id,
          true,
          "No permission",
        ),
      ),
    /module permission/,
  );
});
test("daily service revenue recognition is idempotent and fully exhausts liability", () => {
  const f = fixture();
  f.invoice(336000, "SERVICE", {
    timing: "OVER_TIME",
    from: "2026-11-01",
    to: "2026-11-30",
  });
  assert.equal(-balance(f.state, "2200"), 300000);
  f.run(ar, (e) => e.setBusinessDate("2026-11-15"));
  assert.equal(
    f.run(ar, (e) => e.recognizeRevenue()),
    150000,
  );
  assert.equal(
    f.run(ar, (e) => e.recognizeRevenue()),
    0,
  );
  f.run(ar, (e) => e.setBusinessDate("2026-11-30"));
  f.run(ar, (e) => e.recognizeRevenue());
  assert.equal(deferredRemaining(f.state.invoices[0]), 0);
  assert.equal(-balance(f.state, "4120"), 300000);
  assert.equal(deferredRevenue(f.state)[0].ending, 0);
});
test("subscription activation, recurring billing, discounts, cycle idempotence", () => {
  const f = fixture();
  f.run(csr, (e) =>
    e.saveCustomer(
      {
        ...f.state.customers[0],
        terms: 30,
        discount: { type: "PERCENT", value: 10, applies: ["SUBSCRIPTION"] },
      },
      f.customerId,
    ),
  );
  const plan = f.run(fm, (e) =>
    e.savePlan({
      name: "Business",
      description: "",
      monthlyPrice: 1120000,
      cycles: [1, 3],
    }),
  );
  const sub = f.run(csr, (e) =>
    e.createSubscription({
      customerId: f.customerId,
      planId: plan,
      cycle: 1,
      rate: 1120000,
      start: f.state.businessDate,
      pricingNote: "",
    }),
  );
  f.run(ar, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === sub)!.id,
      true,
      "Activate",
    ),
  );
  assert.equal(f.run(ar, (e) => e.billingRun()).length, 1);
  assert.equal(f.state.invoices[0].total, 1008000);
  assert.equal(f.run(ar, (e) => e.billingRun()).length, 0);
  assert.throws(
    () => f.run(csr, (e) => e.setCustomerStatus(f.customerId, false, "Retire")),
    /live subscriptions/,
  );
  f.run(ar, (e) => e.setBusinessDate("2026-12-01"));
  assert.equal(f.run(ar, (e) => e.billingRun()).length, 1);
});
test("month-end anchor does not drift after February", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-01-31", 2), "2026-03-31");
});
test("subscription plan cycle controls and last active plan", () => {
  const f = fixture();
  const plan = f.run(fm, (e) =>
    e.savePlan({
      name: "Growth",
      description: "",
      monthlyPrice: 100000,
      cycles: [1],
    }),
  );
  assert.throws(
    () =>
      f.run(fm, (e) =>
        e.savePlan({
          name: "growth",
          description: "",
          monthlyPrice: 1,
          cycles: [1],
        }),
      ),
    /unique/,
  );
  assert.throws(
    () =>
      f.run(csr, (e) =>
        e.createSubscription({
          customerId: f.customerId,
          planId: plan,
          cycle: 3,
          rate: 100000,
          start: f.state.businessDate,
          pricingNote: "",
        }),
      ),
    /allowed cycle/,
  );
  assert.throws(
    () => f.run(fm, (e) => e.setPlanStatus(plan, false)),
    /at least one/,
  );
});
test("monthly penalties are once-only, principal-based and exclude debit memos", () => {
  const f = fixture();
  f.invoice(100000);
  f.run(ar, (e) => e.setBusinessDate("2026-11-02"));
  assert.equal(
    f.run(ar, (e) => e.assessPenalties()),
    2000,
  );
  assert.equal(
    f.run(ar, (e) => e.assessPenalties()),
    0,
  );
  const memo = f.run(csr, (e) =>
    e.createMemo({
      customerId: f.customerId,
      invoiceId: "",
      kind: "DM",
      category: "Late-payment penalty",
      amount: 10000,
      reason: "Interest",
      due: f.state.businessDate,
    }),
  );
  f.run(ar, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === memo)!.id,
      true,
      "Reviewed",
    ),
  );
  f.run(ar, (e) => e.setBusinessDate("2026-12-01"));
  assert.equal(
    f.run(ar, (e) => e.assessPenalties()),
    2000,
  );
});
test("CWT cannot pay penalties", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.run(ar, (e) => e.setBusinessDate("2026-11-02"));
  f.run(ar, (e) => e.assessPenalties());
  const draft = f.draft(id, 0, {
    cash: 0,
    cwt: 102000,
    certificate: "2307",
    atc: "WC160",
    items: [{ invoiceId: id, amount: 102000 }],
  });
  assert.throws(() => f.run(cash, (e) => e.postCollection(draft)), /CWT/);
});
test("credit memo reduces unearned revenue before returns; excess becomes credit", () => {
  const f = fixture();
  const id = f.invoice(112000, "SERVICE", {
    timing: "OVER_TIME",
    from: "2026-11-01",
    to: "2026-11-30",
  });
  f.pay(id, 112000);
  const memo = f.run(csr, (e) =>
    e.createMemo({
      customerId: f.customerId,
      invoiceId: id,
      kind: "CM",
      category: "Billing correction",
      amount: 56000,
      reason: "Overcharge",
      due: f.state.businessDate,
    }),
  );
  f.run(ar, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === memo)!.id,
      true,
      "Reviewed",
    ),
  );
  assert.equal(customerCredit(f.state, f.customerId), 56000);
  assert.equal(-balance(f.state, "2200"), 50000);
  assert.equal(balance(f.state, "4190"), 0);
});
test("large credit memos require Finance Manager", () => {
  const f = fixture();
  const memo = f.run(csr, (e) =>
    e.createMemo({
      customerId: f.customerId,
      invoiceId: "",
      kind: "CM",
      category: "SLA credit",
      amount: 5000001,
      reason: "SLA",
      due: f.state.businessDate,
    }),
  );
  assert.throws(
    () =>
      f.run(ar, (e) =>
        e.decideApproval(
          f.state.approvals.find((a) => a.recordId === memo)!.id,
          true,
          "Review",
        ),
      ),
    /required approver/,
  );
});
test("ECL rates, zero-adjustment reviews, and strict six-check period close", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.run(csr, (e) => e.setInvoiceNumber(id, "SI", "INV1", f.state.businessDate));
  f.run(ar, (e) => e.setBusinessDate("2026-11-30"));
  assert.equal(ecl(f.state).required, 3000);
  assert.throws(
    () => f.run(ar, (e) => e.closePeriod("2026-11", "Override checks")),
    /ECL/,
  );
  f.run(ar, (e) => e.reviewEcl());
  assert.equal(checklist(f.state, "2026-11").length, 6);
  assert.equal(
    checklist(f.state, "2026-11").every((c) => c.ok),
    true,
  );
  const journals = f.state.journals.length;
  f.run(ar, (e) => e.reviewEcl());
  assert.equal(f.state.journals.length, journals);
  f.run(ar, (e) => e.closePeriod("2026-11", "Closed"));
  assert.throws(() => f.invoice(1000), /closed/);
  assert.throws(
    () => f.run(ar, (e) => e.setBusinessDate("2026-10-31")),
    /last posted/,
  );
  assert.throws(
    () => f.run(ar, (e) => e.reopenPeriod("2026-11", "Reason")),
    /not permitted/,
  );
  f.run(fm, (e) => e.reopenPeriod("2026-11", "Audit adjustment"));
});
test("write-off requires AR recommendation, FM review and independent GM sign", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.run(ar, (e) => e.setBusinessDate("2026-11-30"));
  f.run(ar, (e) => e.reviewEcl());
  const approval = f.run(ar, (e) =>
    e.recommendWriteOff(id, "Demand letter and insolvency evidence"),
  );
  assert.throws(
    () => f.run(gm, (e) => e.decideApproval(approval, true, "Skip review")),
    /required approver/,
  );
  f.run(fm, (e) => e.decideApproval(approval, true, "Reviewed evidence"));
  assert.equal(f.state.approvals.find((a) => a.id === approval)!.role, "GM");
  f.run(gm, (e) => e.decideApproval(approval, true, "Approved uncollectible"));
  assert.equal(f.state.invoices[0].status, "Written Off");
  assert.equal(balance(f.state, "1100"), 0);
  assert.equal(balance(f.state, "1109"), 0);
  assertIntegrity(f.state);
});
test("follow-up promises are kept or broken using posted payments", () => {
  const f = fixture();
  const id = f.invoice(100000);
  const follow = f.run(ar, (e) =>
    e.logFollowUp({
      customerId: f.customerId,
      invoiceIds: [id],
      date: f.state.businessDate,
      channel: "Phone call",
      contact: "AP",
      outcome: "Promise to pay",
      notes: "Will pay",
      promisedAmount: 10000,
      promisedDate: "2026-11-03",
      nextDate: "2026-11-04",
    }),
  );
  assert.equal(
    promiseStatus(
      f.state,
      f.state.followUps.find((r) => r.id === follow)!,
    ),
    "Pending",
  );
  f.pay(id, 10000);
  assert.equal(promiseStatus(f.state, f.state.followUps[0]), "Kept");
  assert.equal(aging(f.state).length, 1);
});
test("report CSV neutralizes formulas and quotes correctly", () => {
  assert.equal(
    csv([["=HYPERLINK(1)", 'A"B', 100]]),
    '"\'=HYPERLINK(1)","A""B","100"',
  );
});
test("demo snapshot reconciles and round trips", () => {
  const state = demoState();
  assertIntegrity(state);
  assert.equal(
    JSON.stringify(decodeState(JSON.stringify(state))),
    JSON.stringify(state),
  );
  assert.throws(() => decodeState('{"version":2}'));
});
test("persistence executes atomically and rejects stale writes", async () => {
  const repository = new MemoryRepository();
  const service = new ARService(repository);
  const initial = await service.initialize(emptyState("2026-11-01"));
  const result = await service.execute(initial.revision, csr, (e) =>
    e.saveCustomer({
      ...blankCustomer(),
      name: "Persisted",
      billingTypes: ["ONE_TIME"],
    }),
  );
  assert.equal((await repository.load())!.customers[0].id, result.result);
  await assert.rejects(
    service.execute(initial.revision, csr, (e) =>
      e.saveCustomer({
        ...blankCustomer(),
        name: "Stale",
        billingTypes: ["ONE_TIME"],
      }),
    ),
    /Stale/,
  );
  const before = await repository.load();
  await assert.rejects(
    service.execute(result.state.revision, csr, () => {
      throw new Error("Rollback");
    }),
  );
  assert.deepEqual(await repository.load(), before);
});

function subscribed() {
  const f = fixture();
  f.run(csr, (e) =>
    e.saveCustomer({ ...f.state.customers[0], terms: 60 }, f.customerId),
  );
  const plan = f.run(fm, (e) =>
    e.savePlan({
      name: "Business",
      description: "",
      monthlyPrice: 1120000,
      cycles: [1, 3, 12],
    }),
  );
  const other = f.run(fm, (e) =>
    e.savePlan({
      name: "Enterprise",
      description: "",
      monthlyPrice: 2240000,
      cycles: [1, 3, 12],
    }),
  );
  const sub = f.run(csr, (e) =>
    e.createSubscription({
      customerId: f.customerId,
      planId: plan,
      cycle: 1,
      start: "2026-11-01",
      rate: 1120000,
      pricingNote: "",
    }),
  );
  f.run(ar, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === sub)!.id,
      true,
      "Activate",
    ),
  );
  f.run(ar, (e) => e.billingRun());
  return { f, plan, other, sub };
}
test("upgrade proration uses exact remaining days and defers adjustment", () => {
  const { f, sub, other } = subscribed();
  f.run(ar, (e) => e.setBusinessDate("2026-11-16"));
  assert.equal(
    f.run(ar, (e) =>
      e.changePlan(sub, other, 2240000, "2026-11-16", "Upgrade"),
    ),
    560000,
  );
  const adjustment = f.state.invoices.find((i) => i.kind === "PRORATION")!;
  assert.equal(adjustment.deferredBase, 500000);
  assert.equal(adjustment.from, "2026-11-16");
  assert.equal(f.state.subscriptions[0].rate, 2240000);
  assertIntegrity(f.state);
});
test("downgrade creates an approval-controlled credit memo", () => {
  const { f, sub, plan } = subscribed();
  f.run(ar, (e) => e.setBusinessDate("2026-11-16"));
  assert.equal(
    f.run(ar, (e) =>
      e.changePlan(sub, plan, 560000, "2026-11-16", "Fewer seats"),
    ),
    -280000,
  );
  assert.equal(f.state.memos[0].status, "Pending");
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.kind === "MEMO")!.id,
      true,
      "Reviewed downgrade",
    ),
  );
  assert.equal(openAmount(f.state.invoices[0]), 840000);
});
test("immediate termination credits only unused days and raises fee approval", () => {
  const { f, sub } = subscribed();
  f.run(ar, (e) => e.setBusinessDate("2026-11-15"));
  f.run(ar, (e) =>
    e.cancelSubscription(sub, {
      date: "2026-11-15",
      notice: "2026-11-14",
      type: "Customer request",
      reason: "Closing site",
      treatment: "CREDIT",
      fee: 112000,
    }),
  );
  assert.equal(f.state.subscriptions[0].status, "Cancelled");
  assert.equal(f.state.memos.find((m) => m.kind === "CM")!.amount, 560000);
  assert.equal(f.state.memos.find((m) => m.kind === "DM")!.amount, 112000);
  assert.equal(f.run(ar, (e) => e.billingRun()).length, 0);
});
test("end-cycle cancellation stops next cycle without unused-period credit", () => {
  const { f, sub } = subscribed();
  f.run(ar, (e) =>
    e.cancelSubscription(sub, {
      date: "2026-11-30",
      notice: "2026-11-01",
      type: "Contract end",
      reason: "No renewal",
      treatment: "CREDIT",
      fee: 0,
    }),
  );
  f.run(ar, (e) => e.setBusinessDate("2026-12-01"));
  assert.equal(f.run(ar, (e) => e.billingRun()).length, 0);
  assert.equal(f.state.memos.length, 0);
  assert.equal(f.state.subscriptions[0].status, "Cancelled");
});
test("termination forfeiture exhausts contract liability without a credit", () => {
  const { f, sub } = subscribed();
  f.run(ar, (e) => e.setBusinessDate("2026-11-15"));
  f.run(ar, (e) =>
    e.cancelSubscription(sub, {
      date: "2026-11-15",
      notice: "2026-11-15",
      type: "Customer request",
      reason: "Nonrefundable",
      treatment: "FORFEIT",
      fee: 0,
    }),
  );
  assert.equal(deferredRemaining(f.state.invoices[0]), 0);
  assert.equal(-balance(f.state, "4100"), 1000000);
  assert.equal(f.state.memos.length, 0);
});
test("paid cancellation refund waits for memo approval then reserves credit", () => {
  const { f, sub } = subscribed();
  f.pay(f.state.invoices[0].id, 1120000);
  f.run(ar, (e) => e.setBusinessDate("2026-11-15"));
  f.run(ar, (e) =>
    e.cancelSubscription(sub, {
      date: "2026-11-15",
      notice: "2026-11-15",
      type: "Customer request",
      reason: "Refund unused days",
      treatment: "REFUND",
      fee: 0,
    }),
  );
  assert.equal(f.state.refunds.length, 0);
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.kind === "MEMO")!.id,
      true,
      "Reviewed",
    ),
  );
  assert.equal(f.state.refunds[0].amount, 560000);
  assert.equal(f.state.refunds[0].status, "Pending");
  assert.equal(customerCredit(f.state, f.customerId), 0);
});
test("existing subscriptions retain negotiated rates after master price change", () => {
  const { f, plan } = subscribed();
  f.run(fm, (e) =>
    e.savePlan(
      { ...f.state.plans.find((p) => p.id === plan)!, monthlyPrice: 9990000 },
      plan,
    ),
  );
  assert.equal(f.state.subscriptions[0].rate, 1120000);
  f.run(ar, (e) => e.setBusinessDate("2026-12-01"));
  f.run(ar, (e) => e.billingRun());
  assert.equal(f.state.invoices[1].total, 1120000);
});
test("custom quarterly rates require notes and plans retain used cycles", () => {
  const { f, plan } = subscribed();
  assert.throws(
    () =>
      f.run(csr, (e) =>
        e.createSubscription({
          customerId: f.customerId,
          planId: plan,
          cycle: 3,
          start: "2026-11-01",
          rate: 4200000,
          pricingNote: "",
        }),
      ),
    /pricing note/,
  );
  f.run(csr, (e) =>
    e.createSubscription({
      customerId: f.customerId,
      planId: plan,
      cycle: 3,
      start: "2026-11-01",
      rate: 4200000,
      pricingNote: "Negotiated",
    }),
  );
  assert.throws(
    () =>
      f.run(fm, (e) =>
        e.savePlan(
          { ...f.state.plans.find((p) => p.id === plan)!, cycles: [1] },
          plan,
        ),
      ),
    /removed billing cycle/,
  );
});
test("automatic retained-credit offset on recurring invoices", () => {
  const { f } = subscribed();
  const invoice = f.state.invoices[0];
  f.pay(invoice.id, 1200000, {
    items: [{ invoiceId: invoice.id, amount: 1120000 }],
    excess: { amount: 80000, disposition: "CREDIT" },
  });
  f.run(csr, (e) =>
    e.saveCustomer({ ...f.state.customers[0], autoApply: true }, f.customerId),
  );
  f.run(ar, (e) => e.setBusinessDate("2026-12-01"));
  f.run(ar, (e) => e.billingRun());
  assert.equal(openAmount(f.state.invoices[1]), 1040000);
  assert.equal(customerCredit(f.state, f.customerId), 0);
});
test("inactive plans prohibit new subscriptions but existing rates still bill", () => {
  const { f, plan } = subscribed();
  f.run(fm, (e) => e.setPlanStatus(plan, false));
  assert.throws(
    () =>
      f.run(csr, (e) =>
        e.createSubscription({
          customerId: f.customerId,
          planId: plan,
          cycle: 1,
          start: "2026-11-01",
          rate: 1120000,
          pricingNote: "",
        }),
      ),
    /active plan/,
  );
  f.run(ar, (e) => e.setBusinessDate("2026-12-01"));
  assert.equal(f.run(ar, (e) => e.billingRun()).length, 1);
});
test("consumed overpayment prevents unsafe check reversal", () => {
  const f = fixture();
  const id = f.invoice(100000);
  const receipt = f.pay(id, 120000, {
    mode: "Dated Check",
    reference: "CHK",
    bank: "BDO",
    checkDate: f.state.businessDate,
    items: [{ invoiceId: id, amount: 100000 }],
    excess: { amount: 20000, disposition: "CREDIT" },
  });
  const next = f.invoice(20000);
  f.pay(next, 0, {
    credit: 20000,
    items: [{ invoiceId: next, amount: 20000 }],
  });
  const before = f.state.revision;
  assert.throws(
    () => f.run(cash, (e) => e.dishonorCheck(receipt, "DAIF")),
    /consumed/,
  );
  assert.equal(f.state.revision, before);
});
test("declined refunds return reserved money to customer credit", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.pay(id, 120000, {
    items: [{ invoiceId: id, amount: 100000 }],
    excess: { amount: 20000, disposition: "REFUND" },
  });
  const approval = f.state.approvals.find((a) => a.kind === "REFUND")!;
  f.run(fm, (e) =>
    e.decideApproval(approval.id, false, "Customer retains credit"),
  );
  assert.equal(customerCredit(f.state, f.customerId), 20000);
  assert.equal(balance(f.state, "2220"), 0);
});
test("credit recognition posts only after independent approval", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.pay(id, 120000, {
    items: [{ invoiceId: id, amount: 100000 }],
    excess: { amount: 20000, disposition: "CREDIT" },
  });
  f.run(ar, (e) =>
    e.requestCreditAction(f.customerId, 20000, "INCOME", "Forfeited credit"),
  );
  assert.equal(balance(f.state, "4230"), 0);
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.kind === "REFUND")!.id,
      true,
      "Confirmed forfeiture",
    ),
  );
  assert.equal(-balance(f.state, "4230"), 20000);
  assert.equal(customerCredit(f.state, f.customerId), 0);
});
test("reports do not mutate accounting data", () => {
  const f = fixture();
  f.invoice();
  const before = JSON.stringify(f.state);
  aging(f.state);
  deferredRevenue(f.state);
  bir2307(f.state, 2026, 4);
  ecl(f.state);
  checklist(f.state, "2026-11");
  assert.equal(JSON.stringify(f.state), before);
});
test("stale ECL review cannot satisfy close after an AR movement", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.run(csr, (e) => e.setInvoiceNumber(id, "SI", "NUM", f.state.businessDate));
  f.run(ar, (e) => e.setBusinessDate("2026-11-30"));
  f.run(ar, (e) => e.reviewEcl());
  f.pay(id, 10000);
  assert.equal(
    checklist(f.state, "2026-11").find((c) => c.label.startsWith("ECL"))!.ok,
    false,
  );
});
test("posted invoices cannot be edited and draft identity is retained", () => {
  const f = fixture();
  const id = f.invoice();
  assert.throws(
    () => f.run(csr, (e) => e.saveInvoice(f.state.invoices[0], id)),
    /Only drafts/,
  );
  const draft = f.run(csr, (e) =>
    e.saveInvoice({
      ...invoiceDefaults(f.customerId, "SALES", f.state.businessDate),
      lines: [
        {
          description: "X",
          kind: "GOODS",
          unit: "pc",
          quantity: 1,
          price: 100,
        },
      ],
    }),
  );
  f.run(csr, (e) =>
    e.saveInvoice(
      {
        ...f.state.invoices.find((i) => i.id === draft)!,
        lines: [
          {
            description: "X",
            kind: "GOODS",
            unit: "pc",
            quantity: 3,
            price: 100,
          },
        ],
      },
      draft,
    ),
  );
  assert.equal(f.state.invoices.find((i) => i.id === draft)!.total, 300);
});
test("zero-rated certificates expire and never silently become VATable", () => {
  const f = fixture();
  f.run(csr, (e) =>
    e.saveCustomer(
      {
        ...f.state.customers[0],
        vat: "ZERO",
        legalBasis: "Special law",
        certificateUntil: "2026-11-01",
      },
      f.customerId,
    ),
  );
  f.invoice(100000);
  assert.equal(f.state.invoices[0].vat, 0);
  f.run(ar, (e) => e.setBusinessDate("2026-11-02"));
  assert.throws(() => f.invoice(100000), /certificate/);
});
test("corrupt ledger snapshots fail rather than silently resetting data", () => {
  const f = fixture();
  f.invoice();
  const bad = structuredClone(f.state);
  bad.journals[0].lines[0].debit++;
  assert.throws(() => decodeState(JSON.stringify(bad)), /out of balance/);
});
test("every financial mutation preserves audit actor and timestamp", () => {
  const f = fixture();
  const id = f.invoice();
  f.pay(id, 10000);
  assert.equal(
    f.state.audit.every(
      (a) =>
        a.actorId && a.actorName && a.timestamp === "2026-11-01T01:00:00.000Z",
    ),
    true,
  );
  assert.equal(
    f.state.journals.every((j) => j.actorId && j.timestamp),
    true,
  );
});

test("cancellation recognizes elapsed service first and does not earn unused days awaiting credit approval", () => {
  const { f, sub } = subscribed();
  f.run(ar, (e) => e.setBusinessDate("2026-11-15"));
  f.run(ar, (e) =>
    e.cancelSubscription(sub, {
      date: "2026-11-15",
      notice: "2026-11-15",
      type: "Customer request",
      reason: "Unused days",
      treatment: "CREDIT",
      fee: 0,
    }),
  );
  assert.equal(f.state.invoices[0].recognized, 500000);
  f.run(ar, (e) => e.setBusinessDate("2026-11-30"));
  assert.equal(
    f.run(ar, (e) => e.recognizeRevenue()),
    0,
  );
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.kind === "MEMO")!.id,
      true,
      "Approved unused days",
    ),
  );
  assert.equal(deferredRemaining(f.state.invoices[0]), 0);
  assert.equal(f.state.invoices[0].recognized, 500000);
  assertIntegrity(f.state);
});

test("VAT extracts 12/112 directly at a half-cent tie", () => {
  const f = fixture();
  const id = f.invoice(14);
  const invoice = f.state.invoices.find((i) => i.id === id)!;
  assert.equal(invoice.vat, 2);
  assert.equal(invoice.base, 12);
  assertIntegrity(f.state);
});

test("fractional quantities and decimal percentage discounts avoid binary float rejection", () => {
  const f = fixture();
  const id = f.invoice(1, "SALES", {
    lines: [
      {
        description: "Measured",
        kind: "GOODS",
        unit: "kg",
        quantity: 1.001,
        price: 100000,
        discount: { type: "PERCENT", value: 1.1 },
      },
    ],
  });
  assert.equal(f.state.invoices.find((i) => i.id === id)!.total, 98999);
  assertIntegrity(f.state);
});

test("void of a later settlement restores the original open shortage", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.pay(id, 90000, {
    items: [{ invoiceId: id, amount: 100000 }],
    shortage: {
      amount: 10000,
      reason: "Bank charges",
      remarks: "",
      treatment: "OPEN",
    },
  });
  const receipt = f.pay(id, 10000);
  assert.equal(f.state.shortages[0].remaining, 0);
  f.run(cash, (e) => e.requestReceiptVoid(receipt, "Incorrect payment"));
  f.run(fm, (e) =>
    e.decideApproval(
      f.state.approvals.find((a) => a.recordId === receipt)!.id,
      true,
      "Reviewed reversal",
    ),
  );
  assert.equal(f.state.shortages[0].remaining, 10000);
  assert.equal(f.state.shortages[0].status, "Open");
  assertIntegrity(f.state);
});
test("successive short receipts do not double-count one outstanding exposure", () => {
  const f = fixture();
  const id = f.invoice(100000);
  f.pay(id, 80000, {
    items: [{ invoiceId: id, amount: 100000 }],
    shortage: {
      amount: 20000,
      reason: "Bank charges",
      remarks: "",
      treatment: "OPEN",
    },
  });
  f.pay(id, 10000, {
    items: [{ invoiceId: id, amount: 20000 }],
    shortage: {
      amount: 10000,
      reason: "Bank charges",
      remarks: "",
      treatment: "OPEN",
    },
  });
  assert.equal(
    f.state.shortages.reduce((total, s) => total + s.remaining, 0),
    10000,
  );
  assert.equal(openAmount(f.state.invoices[0]), 10000);
});
