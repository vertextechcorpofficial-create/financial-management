import { jsPDF } from "jspdf";
import { printMoney as money } from "./_print-kernel";
import type { CashCount } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/master-types";
import { COUNT_TYPES, cashCountStatus } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/master-types";
import { heading, table, finish, printMoney } from "./_print-kernel";
import { voucherCents } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/utils/voucherMoney";
import { excludedAdjustments, exclusionLabel, includedAdjustments, varianceTotal } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/utils/replenishmentVariance";
import type { ReplenishmentPreview, ReplenishmentRequest } from "../../../../../modules/financial-management/petty-cash/replenishment-approval/replenishment-types";
export function replenishmentPdf(p: ReplenishmentPreview, r: ReplenishmentRequest | null, journals?: { original?: string; variance?: string; correction?: string }) {
  const doc = new jsPDF({ format: "a4", compress: true });
  const reference = `${r?.docNo || "DRAFT"} | ${p.fund.docNo} - ${p.fund.name} | ${p.date} | ${r?.state || "DRAFT"}`;
  const sum = (values: string[]) => { const cents = values.reduce((total, value) => total + voucherCents(value), 0n); return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`; };
  const counted = !r && p.reconciliation && (!p.reconciliation.countId || !p.reconciliation.current) ? "No approved cash count" : printMoney(p.countedCash);
  let y = heading(doc, p.company, "Petty Cash Replenishment Request", reference);
  const excluded = excludedAdjustments(p.reconciliation), excludedLabel = excluded.length ? exclusionLabel(excluded) : "";
  const summary: string[][] = [["Imprest amount", printMoney(p.fund.imprest)], ["Total cash paid on vouchers", printMoney(sum(p.vouchers.map(v => v.netCash)))], [p.reconciliation ? "Operational cash before replenishment" : "Expected cash", printMoney(p.fund.expectedCash)], ["Actual cash counted", counted], ["Cash over / (short)", `${printMoney(p.variance)}${excluded.length ? ` (${excludedLabel})` : ""}`]];
  if (excluded.length) summary.push(["Variance included in payout", printMoney(varianceTotal(includedAdjustments(p.reconciliation)))]);
  summary.push([p.reimbursement.startsWith("-") ? "Cash to return to bank" : "Amount to replenish", printMoney(p.reimbursement.startsWith("-") ? p.reimbursement.slice(1) : p.reimbursement)]);
  y = table(doc, y, { body: summary, columnStyles: { 0: { fontStyle: "bold" } } });
  if (p.reconciliation) {
    const journalRows: string[][] = [["Approved count", `${p.reconciliation.countDocNo} | ${p.reconciliation.countedAt}`], ["Theoretical cash before variances", printMoney(p.reconciliation.theoreticalCash)], ["Approved shortages", printMoney(p.reconciliation.shortages)], ["Approved overages", printMoney(p.reconciliation.overages)], ["Replenishment journal", journals?.original || (p.lines.length ? "Not posted" : "Not required")], ["Variance journal", journals?.variance || (p.reconciliation.varianceLines.length ? "Not posted" : "Not required")]];
    if (journals?.correction) journalRows.push(["Correction journal", journals.correction]);
    y = table(doc, y, { body: journalRows });
  }
  if (p.reconciliation?.varianceLines.length) y = table(doc, y, { head: [["Cash count variance journal", "Debit", "Credit"]], body: p.reconciliation.varianceLines.map(line => [`${line.account.code} - ${line.account.name}`, printMoney(line.debit), printMoney(line.credit)]) });
  if (p.blockers.length && !r?.docNo) y = table(doc, y, { head: [["Draft preview - resolve before submission"]], body: p.blockers.map(message => [message]) });
  y = table(doc, y, { head: [["Account", "Debit", "Credit"]], body: p.lines.map(line => [`${line.account.code} - ${line.account.name}`, printMoney(line.debit), printMoney(line.credit)]), foot: [["Total", printMoney(sum(p.lines.map(l => l.debit))), printMoney(sum(p.lines.map(l => l.credit)))]], columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } } });
  if (r?.attachments.length) y = table(doc, y, { head: [["Supporting documents", "Status"]], body: r.attachments.map(f => [f.filename, f.state]) });
  y = table(doc, y, { head: [["Voucher", "Date", "Payee", "Receipts", "Gross", "Cash paid"]], body: p.vouchers.length ? p.vouchers.map(v => [v.docNo, v.date, v.payee, v.receipts.join(", "), printMoney(v.gross), printMoney(v.netCash)]) : [["No open vouchers", "", "", "", "", ""]], columnStyles: { 4: { halign: "right" }, 5: { halign: "right" } } });
  const signer = r && !["PENDING", "DRAFT"].includes(r.state) ? r.decidedBy || r.approver || "" : "";
  return finish(doc, y, [`${r?.preparedBy || ""}\nPrepared by`, `${p.fund.custodian}\nReceived by (Custodian)`, `${signer}\n${r?.state === "REJECTED" ? "Rejected by" : "Approved by"}`], r?.docNo || "DRAFT");
}
export function cashCountPdf(data: { count: CashCount; company: Record<string, string> }) {
  const doc = new jsPDF({ format: "a4", compress: true }), c = data.count, p = c.snapshot;
  let y = heading(doc, data.company, "Cash Count Sheet", `${c.docNo} | ${COUNT_TYPES[p.type as keyof typeof COUNT_TYPES]} | ${p.fund.docNo} - ${p.fund.name} | ${c.recordedAt.replace("T", " ").slice(0, 19)}`);
  y = table(doc, y, { head: [["Type", "Denomination", "Quantity", "Amount"]], body: p.lines.filter(l => l.quantity > 0).map(l => [l.kind === "BILL" ? "Bill" : "Coin", money(l.amount), String(l.quantity), money(l.total)]), foot: [["", "", "Total cash counted", money(p.countedCash)]], columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" } } });
  y = table(doc, y, { body: [["Total cash counted", money(p.countedCash)], ["Open vouchers", money(p.openVouchers)], ["Imprest amount", money(p.fund.imprest)], ["Expected cash", money(p.fund.expectedCash)], ["Variance", money(p.variance)], ["Remarks", p.remarks || "-"], ["Approval / posting", cashCountStatus(c)], ["Decided by / at", c.review?.decidedBy ? `${c.review.decidedBy} | ${c.review.decidedAt.replace("T", " ")}` : "-"], ["Approved account", c.review?.account ? `${c.review.account.code} - ${c.review.account.name}` : "-"], ["Decision reason", c.review?.reason || "-"], ["Linked journal", c.resolution || "No GL posting yet"]], columnStyles: { 0: { cellWidth: 52, fontStyle: "bold" } } });
  return finish(doc, y, [`${p.counter}\nCounted by`, `${p.witness}\nWitness`, `${p.fund.custodian}\nCustodian`], c.docNo);
}
