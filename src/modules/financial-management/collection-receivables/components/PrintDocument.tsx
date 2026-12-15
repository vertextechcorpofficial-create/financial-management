"use client";

import { createRoot } from "react-dom/client";
import { useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import type { ARState, PrintTemplate } from "../types";
import { customerCredit, openAmount } from "../domain/engine";
import { money } from "../domain/money";
import { statement } from "../services/reports";

export function PrintDocument({
  state,
  template,
  recordId,
}: {
  state: ARState;
  template: PrintTemplate;
  recordId: string;
}) {
  const invoice = state.invoices.find((i) => i.id === recordId);
  const receipt = state.receipts.find((r) => r.id === recordId);
  const memo = state.memos.find((m) => m.id === recordId);
  const customer = state.customers.find(
    (c) =>
      c.id ===
      (invoice?.customerId ||
        receipt?.customerId ||
        memo?.customerId ||
        recordId),
  );
  const soa =
    template.kind === "SOA" && customer ? statement(state, customer.id) : null;
  const rows: (string | number)[][] = invoice
    ? invoice.lines.map((l) => [
        l.description,
        `${l.quantity} ${l.unit}`,
        money(l.price),
        money(l.discountAmount),
        money(l.total),
      ])
    : receipt
      ? receipt.settlements.map((s) => [
          state.invoices.find((i) => i.id === s.invoiceId)?.no || s.invoiceId,
          "",
          money(s.principal),
          money(s.penalty),
          money(s.principal + s.penalty + s.absorbed),
        ])
      : soa
        ? soa.rows.map((r) => [
            r.invoice,
            r.due,
            money(r.total),
            money(r.settled),
            money(r.outstanding),
          ])
        : memo
          ? [[memo.category, memo.reason, "", "", money(memo.amount)]]
          : [];
  const address =
    customer && !customer.billingSame
      ? customer.billingAddress
      : customer?.address;
  return (
    <article
      style={{
        color: "#102d3b",
        fontFamily: "Arial, sans-serif",
        padding: "24px",
        maxWidth: "850px",
        margin: "auto",
        fontSize: "12px",
      }}
    >
      <header
        style={{ borderBottom: "3px solid #087d7b", paddingBottom: "18px" }}
      >
        <strong style={{ fontSize: "22px" }}>{template.company}</strong>
        <div>{template.address}</div>
        <div>TIN: {template.tin || "Not configured"}</div>
        <h1 style={{ fontSize: "20px" }}>{template.title}</h1>
        <p>
          LOCAL DEMO DOCUMENT |{" "}
          {invoice?.manualNo || receipt?.receiptNo || memo?.no || recordId}
        </p>
      </header>
      <section style={{ padding: "16px 0" }}>
        <strong>{customer?.name}</strong>
        <p>
          {address?.street}, {address?.barangay}, {address?.city},{" "}
          {address?.province}
        </p>
        <p>Buyer TIN: {customer?.tin || "Not provided"}</p>
        <p>
          Date:{" "}
          {invoice?.manualDate ||
            invoice?.date ||
            receipt?.date ||
            state.businessDate}{" "}
          | Internal reference:{" "}
          {invoice?.no || receipt?.id || memo?.id || recordId}
        </p>
        {invoice && (
          <p>
            Due: {invoice.due} | {invoice.vatClass} |{" "}
            {invoice.from && `Service period ${invoice.from} to ${invoice.to}`}
          </p>
        )}
        {receipt && (
          <p>
            Status: {receipt.status} | {receipt.mode} | Reference:{" "}
            {receipt.reference} | Bank: {receipt.bank} | Check date:{" "}
            {receipt.checkDate}
          </p>
        )}
      </section>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead>
          <tr>
            {(soa
              ? ["Invoice", "Due", "Original", "Settled", "Outstanding"]
              : [
                  "Description / Invoice",
                  "Quantity / Details",
                  "Unit / Principal",
                  "Discount / Penalty",
                  "Amount",
                ]
            ).map((h) => (
              <th
                key={h}
                style={{
                  padding: "8px",
                  borderBottom: "1px solid #555",
                  textAlign: "left",
                }}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td
                  key={column}
                  style={{ padding: "8px", borderBottom: "1px solid #ddd" }}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {invoice && (
        <div style={{ textAlign: "right", padding: "14px 0" }}>
          Gross {money(invoice.gross)}
          <br />
          Discount {money(invoice.discountAmount)}
          <br />
          Base {money(invoice.base)}
          <br />
          VAT {money(invoice.vat)}
          <br />
          <strong>Net {money(invoice.total)}</strong>
          <br />
          Open including penalty {money(openAmount(invoice))}
        </div>
      )}
      {receipt && (
        <p>
          Payment {money(receipt.cash)} + CWT {money(receipt.cwt)} + credits{" "}
          {money(receipt.credit)}. Unapplied:{" "}
          {money(receipt.excess?.amount || 0)} (
          {receipt.excess?.disposition || "none"}). Shortage:{" "}
          {money(receipt.shortage?.amount || 0)} (
          {receipt.shortage?.treatment || "none"}). BIR 2307:{" "}
          {receipt.certificate || "N/A"}.
        </p>
      )}
      {soa && (
        <p style={{ textAlign: "right" }}>
          Receivables {money(soa.total)} | Customer credit{" "}
          {money(customerCredit(state, soa.customer.id))} | Net exposure{" "}
          {money(soa.total - customerCredit(state, soa.customer.id))}
        </p>
      )}
      <footer
        style={{
          marginTop: "30px",
          borderTop: "1px solid #ddd",
          paddingTop: "12px",
        }}
      >
        {template.footer}
        <p>
          Generated from local demonstration data. Not a BIR-authorized fiscal
          document. Print requests are logged; physical printing and delivery
          are not confirmed.
        </p>
      </footer>
    </article>
  );
}
export function PrintPreview(props: {
  state: ARState;
  template: PrintTemplate;
  recordId: string;
}) {
  const [status, setStatus] = useState("");
  return (
    <div className="space-y-3">
      <Button
        onClick={() => {
          const popup = window.open("", "_blank", "width=960,height=800");
          if (!popup) {
            setStatus("Print window blocked by the browser.");
            return;
          }
          popup.document.title = props.template.title;
          const style = popup.document.createElement("style");
          style.textContent = `@page { size: ${props.template.paper === "half-letter" ? "5.5in 8.5in" : "letter"}; margin: 12mm; } body { margin: 0; } tr { break-inside: avoid; }`;
          popup.document.head.append(style);
          const container = popup.document.createElement("main");
          popup.document.body.append(container);
          const root = createRoot(container);
          flushSync(() => root.render(<PrintDocument {...props} />));
          popup.focus();
          popup.print();
          setStatus("Print dialog requested. Delivery is not confirmed.");
        }}
      >
        Open Browser Print Dialog
      </Button>
      <p role="status" className="text-sm text-slate-500">
        {status}
      </p>
      <div className="rounded border bg-white">
        <PrintDocument {...props} />
      </div>
    </div>
  );
}
