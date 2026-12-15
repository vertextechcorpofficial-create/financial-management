import type { ARState } from "../types";
import { aging, deferredRemaining, openAmount, posted } from "../domain/engine";
import { requireValue, sum } from "../domain/money";

export const BUCKETS = [
  "Current",
  "1-30 days",
  "31-60 days",
  "61-90 days",
  "Over 90 days",
];
export function agingReport(state: ARState, customerId = "", bucket = "") {
  return aging(state)
    .filter(
      (r) =>
        (!customerId || r.invoice.customerId === customerId) &&
        (!bucket || String(r.bucket) === bucket),
    )
    .map((r) => ({
      customer: state.customers.find((c) => c.id === r.invoice.customerId)!
        .name,
      invoice: r.invoice.no,
      date: r.invoice.date,
      due: r.invoice.due,
      days: Math.max(0, r.days),
      bucket: BUCKETS[r.bucket],
      amount: r.amount,
    }));
}
export function dailyCollections(
  state: ARState,
  date: string,
  customerId = "",
) {
  return state.receipts
    .filter(
      (r) =>
        ["Posted", "Void Pending"].includes(r.status) &&
        r.date === date &&
        (!customerId || r.customerId === customerId),
    )
    .map((r) => ({
      receipt: r.id,
      customer: state.customers.find((c) => c.id === r.customerId)!.name,
      mode: r.mode,
      collector: r.collector,
      cash: r.cash,
      cwt: r.cwt,
      credit: r.credit,
    }));
}
export function deferredRevenue(state: ARState, customerId = "") {
  return state.invoices
    .filter(
      (i) =>
        posted(i) &&
        i.deferredBase &&
        (!customerId || i.customerId === customerId),
    )
    .map((i) => ({
      invoice: i.no,
      customer: state.customers.find((c) => c.id === i.customerId)!.name,
      from: i.from,
      to: i.to,
      billed: i.deferredBase,
      credits: i.deferredCredits,
      recognized: i.recognized,
      ending: deferredRemaining(i),
    }));
}
export function bir2307(
  state: ARState,
  year: number,
  quarter: number,
  customerId = "",
) {
  requireValue(
    Number.isInteger(year) && quarter >= 1 && quarter <= 4,
    "Choose a valid year and quarter.",
  );
  return state.receipts
    .filter(
      (r) =>
        ["Posted", "Void Pending"].includes(r.status) &&
        r.cwt > 0 &&
        Number(r.date.slice(0, 4)) === year &&
        Math.ceil(Number(r.date.slice(5, 7)) / 3) === quarter &&
        (!customerId || customerId === r.customerId),
    )
    .map((r) => {
      const customer = state.customers.find((c) => c.id === r.customerId)!;
      return {
        date: r.date,
        customer: customer.name,
        tin: customer.tin,
        atc: r.atc,
        certificate: r.certificate,
        receipt: r.id,
        cwt: r.cwt,
      };
    });
}
export function statement(state: ARState, customerId: string) {
  const customer = state.customers.find((c) => c.id === customerId);
  requireValue(customer, "Select a customer for the statement.");
  const rows = state.invoices
    .filter(
      (i) => i.customerId === customerId && posted(i) && openAmount(i) > 0,
    )
    .map((i) => ({
      invoice: i.no,
      number: i.manualNo || "Not numbered",
      date: i.manualDate || i.date,
      due: i.due,
      total: i.total,
      settled: i.paid,
      penalty: i.penalty - i.penaltyPaid,
      outstanding: openAmount(i),
    }));
  return {
    customer,
    asOf: state.businessDate,
    rows,
    total: sum(rows.map((r) => r.outstanding)),
  };
}
export function csv(rows: (string | number)[][]): string {
  // Prefix formula-like text to prevent spreadsheet formula execution on export.
  return rows
    .map((row) =>
      row
        .map((value) => {
          let text = String(value);
          if (typeof value === "string" && /^[\s]*[=+\-@\t\r]/.test(text))
            text = `'${text}`;
          return `"${text.replace(/"/g, '""')}"`;
        })
        .join(","),
    )
    .join("\r\n");
}
