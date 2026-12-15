import type { Actor, InvoiceInput } from "../types";
import { blankCustomer, emptyState, transact } from "../domain/engine";

export const DEMO_ACTORS: Actor[] = [
  {
    id: "demo-csr",
    name: "Demo Billing Officer",
    role: "CSR",
    approvals: false,
  },
  { id: "demo-cash", name: "Demo Cashier", role: "CASH", approvals: false },
  { id: "demo-ar", name: "Demo AR Officer", role: "AR", approvals: true },
  { id: "demo-fm", name: "Demo Finance Manager", role: "FM", approvals: true },
  { id: "demo-gm", name: "Demo General Manager", role: "GM", approvals: true },
];
export function invoiceDefaults(
  customerId: string,
  kind: "SALES" | "SERVICE",
  date: string,
): InvoiceInput {
  return {
    customerId,
    kind,
    date,
    due: date,
    lines: [
      {
        description: "",
        kind: kind === "SALES" ? "GOODS" : "SERVICE",
        unit: "unit",
        quantity: 1,
        price: 0,
      },
    ],
    timing: "RENDERED",
    from: "",
    to: "",
    serviceType: "",
    reference: "",
    renderedBy: "",
    deliveryReceipt: "",
    notes: "",
  };
}
export function demoState() {
  let state = emptyState("2026-11-01");
  const run = <T>(index: number, work: Parameters<typeof transact<T>>[2]) => {
    const next = transact(state, DEMO_ACTORS[index], work);
    state = next.state;
    return next.result;
  };
  const customerId = run(0, (e) =>
    e.saveCustomer({
      ...blankCustomer(),
      name: "Northstar Trading Inc.",
      customerType: "Corporation",
      tin: "123-456-789-00000",
      birRegistration: "VAT",
      address: {
        ...blankCustomer().address,
        city: "Dagupan City",
        street: "Gonzales Street",
      },
      billingTypes: ["ONE_TIME", "SUBSCRIPTION"],
      terms: 15,
      creditLimit: 50000000,
      partial: true,
      penaltyBps: 200,
      overpayment: "CREDIT",
      owner: "Demo Billing Officer",
      email: "ap@example.test",
    }),
  );
  run(3, (e) =>
    e.savePlan({
      name: "Starter",
      description: "Core modules and email support",
      monthlyPrice: 560000,
      cycles: [1, 3, 6, 12],
    }),
  );
  run(3, (e) =>
    e.savePlan({
      name: "Business",
      description: "All standard modules and priority support",
      monthlyPrice: 1120000,
      cycles: [1, 3, 6, 12],
    }),
  );
  state.items = [
    {
      id: "G-ROUTER",
      name: "Business Wi-Fi router",
      kind: "GOODS",
      unit: "unit",
      price: 560000,
      active: true,
    },
    {
      id: "S-SETUP",
      name: "Implementation and setup",
      kind: "SERVICE",
      unit: "day",
      price: 560000,
      active: true,
    },
  ];
  const invoiceId = run(0, (e) =>
    e.saveInvoice({
      ...invoiceDefaults(customerId, "SALES", "2026-11-01"),
      due: "2026-11-16",
      lines: [
        {
          itemId: "G-ROUTER",
          description: "Business Wi-Fi router",
          kind: "GOODS",
          unit: "unit",
          quantity: 4,
          price: 560000,
        },
      ],
    }),
  );
  run(2, (e) =>
    e.decideApproval(
      state.approvals.find((a) => a.recordId === invoiceId)!.id,
      true,
      "Reviewed demo invoice",
    ),
  );
  run(0, (e) =>
    e.setInvoiceNumber(invoiceId, "SI", "DEMO-00001", "2026-11-01"),
  );
  run(2, (e) => e.setBusinessDate("2026-11-21"));
  return state;
}
