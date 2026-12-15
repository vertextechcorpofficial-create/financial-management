"use client";

import * as React from "react";
import type {
  StatementOfAccountData,
  StatementPrintTemplate,
} from "../types";
import {
  formatAmount,
  formatDateMMDDYYYY,
  formatPeso,
} from "../utils/formatters";

interface StatementPrintPreviewProps {
  statement: StatementOfAccountData;
  template: StatementPrintTemplate;
  compact?: boolean;
}

export const StatementPrintPreview = React.forwardRef<
  HTMLDivElement,
  StatementPrintPreviewProps
>(function StatementPrintPreview({ statement, template, compact = false }, ref) {
  const { customer, aging, summary } = statement;
  const subLines = template.companySubLines
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  // Use openInvoices if provided; otherwise fall back to charge lines
  const rows =
    statement.openInvoices.length > 0
      ? statement.openInvoices
      : statement.lines
          .filter((l) => l.charges !== null && l.charges > 0)
          .map((l) => ({
            id: l.id,
            documentNo: l.documentNo,
            description: l.subtitle
              ? `${l.documentNo} — ${l.title} — ${l.subtitle}`
              : `${l.documentNo} — ${l.title}`,
            date: l.date,
            dueDate: l.date,
            amount: l.charges ?? 0,
            paid: 0,
            balance: l.charges ?? 0,
          }));

  const fillerCount = Math.max(0, template.minTableRows - rows.length);
  const printerLines = template.printerAuthorityDetails
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const paperWidthClass =
    template.paperSize === "half-letter"
      ? "max-w-[540px]"
      : template.paperSize === "a4"
        ? "max-w-[680px]"
        : "max-w-[700px]";

  return (
    <div
      ref={ref}
      className={`mx-auto w-full ${paperWidthClass} bg-white text-black shadow-md print:max-w-none print:shadow-none ${
        compact ? "p-6 text-[10px]" : "p-9 text-[11px]"
      } leading-snug`}
    >
      {/* Company Header */}
      <div className="mb-5 text-center">
        <div
          className={`${
            compact ? "text-sm" : "text-base"
          } font-bold tracking-tight uppercase`}
        >
          {template.companyName || "COMPANY NAME"}
        </div>
        {subLines.map((line, i) => (
          <div key={i} className="text-[9.5px] text-neutral-700">
            {line}
          </div>
        ))}
      </div>

      {/* Document Title & Date */}
      <div className="mb-3 flex items-end justify-between gap-4">
        <div
          className={`${
            compact ? "text-[11px]" : "text-xs"
          } font-bold uppercase tracking-wide`}
        >
          {template.documentTitle || "STATEMENT OF ACCOUNT"}
        </div>
        <div className="flex items-end gap-1.5 text-[10px]">
          <span className="font-semibold">Date:</span>
          <span className="inline-block min-w-[96px] border-b border-black pb-0.5 text-left tabular-nums">
            {formatDateMMDDYYYY(statement.asOf)}
          </span>
        </div>
      </div>

      {/* Customer Block */}
      <div className="mb-4 space-y-1.5 text-[10px]">
        {template.showCustomerName ? (
          <div className="flex items-end gap-2">
            <span className="shrink-0 font-medium">
              {template.customerNameLabel}
            </span>
            <span className="flex-1 border-b border-neutral-800 pb-0.5 font-medium">
              {customer.name}
            </span>
          </div>
        ) : null}
        {template.showTin ? (
          <div className="flex items-end gap-2">
            <span className="shrink-0 font-medium">{template.tinLabel}</span>
            <span className="flex-1 border-b border-neutral-800 pb-0.5 font-mono text-[9.5px]">
              {customer.tin || "—"}
            </span>
          </div>
        ) : null}
        {template.showAddress ? (
          <div className="flex items-end gap-2">
            <span className="shrink-0 font-medium">
              {template.addressLabel}
            </span>
            <span className="flex-1 border-b border-neutral-800 pb-0.5">
              {customer.address || "—"}
            </span>
          </div>
        ) : null}
        {template.showCustomerId ? (
          <div className="flex items-end gap-2">
            <span className="shrink-0 font-medium">
              {template.customerIdLabel}
            </span>
            <span className="flex-1 border-b border-neutral-800 pb-0.5 font-mono text-[9.5px]">
              {customer.id || "—"}
            </span>
          </div>
        ) : null}
        {template.showTerms ? (
          <div className="flex items-end gap-2">
            <span className="shrink-0 font-medium">{template.termsLabel}</span>
            <span className="flex-1 border-b border-neutral-800 pb-0.5">
              {customer.terms || "—"}
            </span>
          </div>
        ) : null}
      </div>

      {/* Invoices Table */}
      <table className="w-full border-collapse border border-black text-[9.5px]">
        <thead>
          <tr className="bg-neutral-50">
            <th className="border border-black px-2 py-1.5 text-center font-bold">
              {template.descriptionColHeading || "Invoice / Description"}
            </th>
            {template.showInvoiceDateCol ? (
              <th className="w-[66px] border border-black px-1.5 py-1.5 text-center font-bold">
                {template.invoiceDateColHeading || "DATE"}
              </th>
            ) : null}
            {template.showDueDateCol ? (
              <th className="w-[66px] border border-black px-1.5 py-1.5 text-center font-bold">
                {template.dueDateColHeading || "DUE DATE"}
              </th>
            ) : null}
            {template.showInvoiceAmountCol ? (
              <th className="w-[68px] border border-black px-1.5 py-1.5 text-right font-bold">
                {template.invoiceAmountColHeading || "AMOUNT"}
              </th>
            ) : null}
            {template.showPaidCol ? (
              <th className="w-[64px] border border-black px-1.5 py-1.5 text-right font-bold">
                {template.paidColHeading || "PAID"}
              </th>
            ) : null}
            {template.showBalanceCol ? (
              <th className="w-[68px] border border-black px-1.5 py-1.5 text-right font-bold">
                {template.balanceColHeading || "BALANCE"}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && fillerCount === 0 ? (
            <tr>
              <td
                colSpan={6}
                className="border border-black px-2 py-4 text-center text-neutral-500"
              >
                No open invoices on this statement.
              </td>
            </tr>
          ) : (
            rows.map((inv) => (
              <tr key={inv.id}>
                <td className="border border-black px-2 py-1 align-top">
                  {inv.description}
                </td>
                {template.showInvoiceDateCol ? (
                  <td className="border border-black px-1.5 py-1 text-center align-top tabular-nums">
                    {formatDateMMDDYYYY(inv.date)}
                  </td>
                ) : null}
                {template.showDueDateCol ? (
                  <td className="border border-black px-1.5 py-1 text-center align-top tabular-nums">
                    {formatDateMMDDYYYY(inv.dueDate)}
                  </td>
                ) : null}
                {template.showInvoiceAmountCol ? (
                  <td className="border border-black px-1.5 py-1 text-right align-top tabular-nums">
                    {formatAmount(inv.amount)}
                  </td>
                ) : null}
                {template.showPaidCol ? (
                  <td className="border border-black px-1.5 py-1 text-right align-top tabular-nums">
                    {formatAmount(inv.paid)}
                  </td>
                ) : null}
                {template.showBalanceCol ? (
                  <td className="border border-black px-1.5 py-1 text-right align-top font-medium tabular-nums">
                    {formatAmount(inv.balance)}
                  </td>
                ) : null}
              </tr>
            ))
          )}

          {Array.from({ length: fillerCount }).map((_, idx) => (
            <tr key={`filler-${idx}`}>
              <td className="h-5 border border-black px-2 py-1">&nbsp;</td>
              {template.showInvoiceDateCol ? (
                <td className="border border-black px-1.5 py-1">&nbsp;</td>
              ) : null}
              {template.showDueDateCol ? (
                <td className="border border-black px-1.5 py-1">&nbsp;</td>
              ) : null}
              {template.showInvoiceAmountCol ? (
                <td className="border border-black px-1.5 py-1">&nbsp;</td>
              ) : null}
              {template.showPaidCol ? (
                <td className="border border-black px-1.5 py-1">&nbsp;</td>
              ) : null}
              {template.showBalanceCol ? (
                <td className="border border-black px-1.5 py-1">&nbsp;</td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>

      {/* Aging Summary & Total */}
      {template.showAgingSummary ? (
        <div className="mt-3 flex justify-end">
          <div className="w-[240px] space-y-0.5 text-[9.5px]">
            <div className="flex justify-between">
              <span>Current</span>
              <span className="tabular-nums">{formatPeso(aging.current)}</span>
            </div>
            <div className="flex justify-between">
              <span>1–30 Days</span>
              <span className="tabular-nums">
                {formatPeso(aging.days1To30)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>31–60 Days</span>
              <span className="tabular-nums">
                {formatPeso(aging.days31To60)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>61–90 Days</span>
              <span className="tabular-nums">
                {formatPeso(aging.days61To90)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Over 90 Days</span>
              <span className="tabular-nums">{formatPeso(aging.over90)}</span>
            </div>
            <div className="flex justify-between pt-1 font-bold">
              <span>TOTAL AMOUNT DUE</span>
              <span className="tabular-nums">
                {formatPeso(summary.netAmountDue)}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {/* Acknowledgement / Note */}
      {template.acknowledgementLine.trim() ? (
        <p className="mt-4 text-[9.5px] text-neutral-800">
          {template.acknowledgementLine}
        </p>
      ) : null}

      {/* Signature & Bottom Footer */}
      {template.signatureLabel.trim() ||
      printerLines.length > 0 ||
      template.bottomNote.trim() ? (
        <div className="mt-6 flex items-end justify-between gap-6">
          <div className="space-y-0.5 text-[8.5px] text-neutral-700">
            {printerLines.map((line, i) => {
              const isBold = line.startsWith("*");
              const text = isBold ? line.slice(1).trim() : line;
              return (
                <div key={i} className={isBold ? "font-bold text-black" : ""}>
                  {text}
                </div>
              );
            })}
            {template.bottomNote.trim() ? (
              <div className="pt-1 italic text-neutral-600">
                {template.bottomNote}
              </div>
            ) : null}
          </div>

          {template.signatureLabel.trim() ? (
            <div className="w-[160px] pt-6 text-center text-[9.5px]">
              <div className="border-t border-black pt-1 font-medium">
                {template.signatureLabel}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
