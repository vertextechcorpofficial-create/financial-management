import "server-only";

import type { AdjustingEntry, AjeAccess } from "../types";
import { AjeQueryError, auditMoneyText, type AuditEventOut } from "./query";
import { centsOf, moneyString } from "./gl-master";

// CSV/HTML rendering replicates ERP AdjustingEntryController.auditReport and
// AdjustingEntryReportController.report exactly (headings, BOM, formula guard,
// posting text, metadata rows). Routes fetch rows via query.ts and render here.

export interface RenderedReport {
  body: string;
  contentType: string;
  contentDisposition: string;
}

const AUDIT_HEADINGS = [
  "Event ID",
  "Journal",
  "Occurred at (PHT)",
  "Actor",
  "Event",
  "Current journal status",
  "Reason",
  "Changes",
];

const ENTRY_HEADINGS = [
  "Journal",
  "Reference",
  "Original journal",
  "Original reference",
  "Accounting date",
  "Description",
  "Debit",
  "Credit",
  "Created by",
  "Submitted by",
  "Historical approval by",
  "Posted by",
  "Status",
  "Posted at",
];

function cell(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function csvRow(values: readonly unknown[]): string {
  return (
    values
      .map((value) => {
        let text = cell(value);
        if (/^[\s\uFEFF]*[=+@-]/.test(text)) text = `'${text}`;
        return `"${text.replaceAll('"', '""')}"`;
      })
      .join(",") + "\r\n"
  );
}

function escapeHtml(value: unknown): string {
  return cell(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function htmlRow(values: readonly unknown[], heading: boolean): string {
  const tag = heading ? "th" : "td";
  return (
    "<tr>" +
    values.map((value) => `<${tag}>${escapeHtml(value)}</${tag}>`).join("") +
    "</tr>"
  );
}

const phpFormatter = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  roundingMode: "halfExpand",
});

export function phpCurrency(value: number | string | bigint): string {
  if (typeof value === "bigint") return auditMoneyText(value);
  return phpFormatter.format(Number(value));
}

const JOURNAL_LINE_AMOUNTS =
  /(\bDebit\s+)(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(,\s*Credit\s+)(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/g;

function auditChangeValue(field: string, value: string | null, html: boolean): string {
  const text = value ?? "\u2014";
  if (!html || field !== "Journal lines") return text;
  return text.replace(JOURNAL_LINE_AMOUNTS, (_match, prefix, debit, middle, credit) => {
    return `${prefix}${phpCurrency(debit)}${middle}${phpCurrency(credit)}`;
  });
}

function auditPostingText(event: AuditEventOut): string {
  const display = event.display;
  if (!display) return "";
  const details: string[] = [];
  for (const fact of display.facts) details.push(`${fact.label}: ${fact.value}`);
  for (const line of display.postingLines) {
    details.push(`${line.accountLabel}: Debit ${line.debit}, Credit ${line.credit}`);
  }
  if (display.totals) {
    details.push(`Total debit: ${display.totals.debit}, Total credit: ${display.totals.credit}`);
  }
  if (display.notice) details.push(display.notice);
  return details.join("\n");
}

function auditChangesText(event: AuditEventOut, html: boolean): string {
  if (event.action === "SYSTEM_POSTED" && event.display) return auditPostingText(event);
  if (!event.changes) return "";
  return event.changes
    .map(
      (change) =>
        `${change.field}: ${auditChangeValue(change.field, change.before, html)} \u2192 ${auditChangeValue(change.field, change.after, html)}`
    )
    .join("; ");
}

function auditOccurredAt(event: AuditEventOut): string {
  if (!event.occurredAt) return "";
  return `${event.occurredAt.replace("T", " ").slice(0, 19)} PHT`;
}

function auditPostingHtmlRow(values: readonly unknown[], event: AuditEventOut): string {
  const display = event.display as NonNullable<AuditEventOut["display"]>;
  let detail = "";
  for (const fact of display.facts) {
    detail += `<p><strong>${escapeHtml(fact.label)}:</strong> ${escapeHtml(fact.value)}</p>`;
  }
  if (display.postingLines.length) {
    detail +=
      "<table aria-label='Recorded journal lines'><caption>Recorded journal lines</caption><thead><tr><th>Account</th><th class='amount'>Debit</th><th class='amount'>Credit</th></tr></thead><tbody>";
    for (const line of display.postingLines) {
      detail += `<tr><td>${escapeHtml(line.accountLabel)}</td><td class='amount'>${escapeHtml(line.debit)}</td><td class='amount'>${escapeHtml(line.credit)}</td></tr>`;
    }
    detail += "</tbody>";
    if (display.totals) {
      detail += `<tfoot><tr><th>Total</th><td class='amount'>${escapeHtml(display.totals.debit)}</td><td class='amount'>${escapeHtml(display.totals.credit)}</td></tr></tfoot>`;
    }
    detail += "</table>";
  }
  if (display.notice) detail += `<p>${escapeHtml(display.notice)}</p>`;
  return (
    "<tr>" +
    values
      .slice(0, -1)
      .map((value) => `<td>${escapeHtml(value)}</td>`)
      .join("") +
    `<td>${detail}</td></tr>`
  );
}

export function renderAuditReport(events: readonly AuditEventOut[], formatRaw: string): RenderedReport {
  const format = formatRaw || "csv";
  const html = format.toLowerCase() === "html";
  if (!html && format.toLowerCase() !== "csv") {
    throw new AjeQueryError(400, "Format must be csv or html.");
  }

  let body = "";
  if (html) {
    body =
      "<!doctype html><html><head><meta charset='utf-8'><title>AJE Audit Trail</title>" +
      "<style>body{font:12px Arial;margin:24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:6px;text-align:left;vertical-align:top}thead{display:table-header-group}.amount{text-align:right;white-space:nowrap}caption{text-align:left;font-weight:bold;margin:8px 0}tfoot{font-weight:bold}@media print{button{display:none}@page{size:landscape}}</style></head><body><h1>Adjusting Journal Entries Audit Trail</h1><button onclick='window.print()'>Print</button><table><thead>" +
      htmlRow(AUDIT_HEADINGS, true) +
      "</thead><tbody>";
  } else {
    body = "\uFEFF" + csvRow(AUDIT_HEADINGS);
  }

  for (const event of events) {
    const posting = event.action === "SYSTEM_POSTED" && event.display !== null;
    const values = [
      String(event.id),
      event.journalNumber,
      auditOccurredAt(event),
      event.actorName,
      event.display?.actionLabel ?? event.action,
      event.status,
      event.reason,
      auditChangesText(event, html),
    ];
    body += html
      ? posting
        ? auditPostingHtmlRow(values, event)
        : htmlRow(values, false)
      : csvRow(values);
  }

  if (html) body += "</tbody></table></body></html>";

  return {
    body,
    contentType: html ? "text/html" : "text/csv;charset=UTF-8",
    contentDisposition: html ? "inline" : "attachment; filename=adjusting-entry-audit.csv",
  };
}

function csvMetadataRow(label: string, value: string): string {
  return csvRow([label, value, "", "", "", "", "", "", "", "", "", "", "", ""]);
}

export interface EntriesReportMeta {
  actor: AjeAccess;
  params: URLSearchParams;
}

export function renderEntriesReport(
  entries: readonly AdjustingEntry[],
  formatRaw: string,
  meta: EntriesReportMeta
): RenderedReport {
  const format = formatRaw || "csv";
  let totalDebitCents = 0n;
  let totalCreditCents = 0n;
  for (const entry of entries) {
    totalDebitCents += centsOf(entry.totalDebit);
    totalCreditCents += centsOf(entry.totalCredit);
  }
  const totalDebitText =
    entries.length === 0 ? "0" : moneyString(totalDebitCents);
  const totalCreditText =
    entries.length === 0 ? "0" : moneyString(totalCreditCents);

  if (format === "json") {
    const body = JSON.stringify({
      entries,
      totalRecords: entries.length,
      totalDebit: totalDebitText,
      totalCredit: totalCreditText,
      generatedBy: meta.actor,
      generatedAt: new Date().toISOString(),
    });
    return {
      body,
      contentType: "application/json",
      contentDisposition: "inline",
    };
  }

  const html = format === "html";
  let body = "";
  if (html) {
    body =
      "<!doctype html><html><head><meta charset='utf-8'><title>Adjusting Entries Summary</title>" +
      "<style>body{font:12px Arial;margin:24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:6px;text-align:left}thead{display:table-header-group}@media print{button{display:none}@page{size:landscape}}</style></head>" +
      "<body><h1>Adjusting Entries Summary</h1><button onclick='window.print()'>Print</button><table><thead>" +
      htmlRow(ENTRY_HEADINGS, true) +
      "</thead><tbody>";
  } else {
    body = "\uFEFF" + csvRow(ENTRY_HEADINGS);
  }

  for (const entry of entries) {
    const values = [
      entry.jeNo,
      entry.reference,
      entry.sourceJeNo,
      entry.sourceTransactionRef,
      entry.transactionDate ?? "",
      entry.description,
      html ? phpCurrency(entry.totalDebit) : moneyString(centsOf(entry.totalDebit)),
      html ? phpCurrency(entry.totalCredit) : moneyString(centsOf(entry.totalCredit)),
      entry.creatorName,
      entry.submittedByName,
      entry.approvedByName,
      entry.postedByName,
      entry.status,
      entry.datePosted ?? "",
    ];
    body += html ? htmlRow(values, false) : csvRow(values);
  }

  const totalRow = [
    "Totals",
    "",
    "",
    "",
    "",
    "",
    html ? phpCurrency(totalDebitCents) : totalDebitText === "0" ? "0" : moneyString(totalDebitCents),
    html ? phpCurrency(totalCreditCents) : totalCreditText === "0" ? "0" : moneyString(totalCreditCents),
    "",
    "",
    "",
    "",
    "",
    "",
  ];
  body += html ? htmlRow(totalRow, false) : csvRow(totalRow);

  if (html) {
    body += "</tbody></table></body></html>";
  } else {
    const params = meta.params;
    const generatedAt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date());
    const startDate = params.get("startDate");
    const endDate = params.get("endDate");
    const dateScope =
      !startDate && !endDate
        ? "All dates"
        : `${startDate ?? "From beginning"} to ${endDate ?? "Present"}`;
    const status = params.get("status");
    body += csvMetadataRow("Report context", "");
    body += csvMetadataRow("Export scope", "All entries matching these criteria across all pages");
    body += csvMetadataRow("Accounting dates", dateScope);
    body += csvMetadataRow(
      "Status",
      !status || status.trim() === "" || status.toLowerCase() === "all" ? "All statuses" : status
    );
    body += csvMetadataRow("Queue", params.get("queue") || "all");
    body += csvMetadataRow("Workspace", params.get("workspace") || "All entries");
    body += csvMetadataRow("Search", (params.get("search") || "").trim() || "All");
    body += csvMetadataRow("Unbalanced entries only", params.get("unbalancedOnly") || "false");
    body += csvMetadataRow("Division ID", params.get("divisionId") || "All");
    body += csvMetadataRow("Department ID", params.get("departmentId") || "All");
    body += csvMetadataRow("Account type ID", params.get("accountTypeId") || "All");
    body += csvMetadataRow("Original journal", params.get("sourceJeNo") || "All");
    body += csvMetadataRow("Sort", params.get("sort") || "transactionDate,desc");
    body += csvMetadataRow("Currency", "PHP");
    body += csvMetadataRow("Record count", String(entries.length));
    body += csvMetadataRow("Debit total", totalDebitText);
    body += csvMetadataRow("Credit total", totalCreditText);
    body += csvMetadataRow("Generated by", meta.actor.userName);
    body += csvMetadataRow("Generated at (PHT)", `${generatedAt.replace(",", "")} PHT`);
  }

  return {
    body,
    contentType: html ? "text/html" : "text/csv;charset=UTF-8",
    contentDisposition: html ? "inline" : "attachment; filename=adjusting-entries.csv",
  };
}
