import { jsPDF } from "jspdf";
import { heading, table, finish, printMoney as money } from "./_print-kernel";
import type { CashCount } from "../../../../../modules/financial-management/petty-cash/cash-count/master-types";
import { COUNT_TYPES, cashCountStatus } from "../../../../../modules/financial-management/petty-cash/cash-count/master-types";
export function cashCountPdf(data: { count: CashCount; company: Record<string, string> }) {
  const doc = new jsPDF({ format: "a4", compress: true }), c = data.count, p = c.snapshot;
  let y = heading(doc, data.company, "Cash Count Sheet", `${c.docNo} | ${COUNT_TYPES[p.type as keyof typeof COUNT_TYPES]} | ${p.fund.docNo} - ${p.fund.name} | ${c.recordedAt.replace("T", " ").slice(0, 19)}`);
  y = table(doc, y, { head: [["Type", "Denomination", "Quantity", "Amount"]], body: p.lines.filter(l => l.quantity > 0).map(l => [l.kind === "BILL" ? "Bill" : "Coin", money(l.amount), String(l.quantity), money(l.total)]), foot: [["", "", "Total cash counted", money(p.countedCash)]], columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" } } });
  y = table(doc, y, { body: [["Total cash counted", money(p.countedCash)], ["Open vouchers", money(p.openVouchers)], ["Imprest amount", money(p.fund.imprest)], ["Expected cash", money(p.fund.expectedCash)], ["Variance", money(p.variance)], ["Remarks", p.remarks || "-"], ["Approval / posting", cashCountStatus(c)], ["Decided by / at", c.review?.decidedBy ? `${c.review.decidedBy} | ${c.review.decidedAt.replace("T", " ")}` : "-"], ["Approved account", c.review?.account ? `${c.review.account.code} - ${c.review.account.name}` : "-"], ["Decision reason", c.review?.reason || "-"], ["Linked journal", c.resolution || "No GL posting yet"]], columnStyles: { 0: { cellWidth: 52, fontStyle: "bold" } } });
  return finish(doc, y, [`${p.counter}\nCounted by`, `${p.witness}\nWitness`, `${p.fund.custodian}\nCustodian`], c.docNo);
}
