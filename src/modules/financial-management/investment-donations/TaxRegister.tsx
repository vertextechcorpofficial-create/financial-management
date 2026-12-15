"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { balance, peso, type Entry } from "./ledger";
import { LedgerDialog } from "./LedgerDialog";
import type { DonationDocument } from "./server/donation-documents";
import { downloadTaxEvidence } from "./server/filing-evidence";
import { mutationError } from "./mutation-toast";

export function taxFormLabel(value: unknown) {
  const raw = String(value ?? "");
  const code = raw.match(/1707-A|1601-FQ|0619-F|1800|2000|1707|2322/i)?.[0].toUpperCase();
  return code ? `Form ${code}${({ "1800": " (donor's tax)", "2000": " (DST on share issue)", "2322": " (certificate of donation)" } as Record<string, string>)[code] ?? ""}` : raw || "BIR item";
}

export function taxDueDate(entry: Entry, secDate: string) {
  if (typeof entry.data.taxDue === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.data.taxDue)) return entry.data.taxDue;
  if (String(entry.data.taxForm).includes("1800")) { const date = new Date(`${entry.date}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + 30); return date.toISOString().slice(0, 10); }
  if (String(entry.data.taxForm).includes("2000")) { const date = new Date(`${entry.data.kind === "incorporation" ? secDate : entry.date}T00:00:00Z`); if (Number.isFinite(+date)) return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 5)).toISOString().slice(0, 10); }
  return "";
}

export function TaxRegister({ entries, documents, currentDocuments, today, secDate, history, canPay, canFile, onPay, onFile }: {
  entries: Entry[]; documents: Record<string, DonationDocument> | null; today: string; secDate: string; history: boolean;
  currentDocuments?: Record<string, DonationDocument> | null;
  canPay: boolean; canFile: boolean; onPay: (tag: string) => void; onFile: (entry: Entry) => void;
}) {
  const [search, setSearch] = useState("");
  const [year, setYear] = useState("");
  const [detail, setDetail] = useState<Entry>();
  const [downloading, setDownloading] = useState(false);
  async function downloadEvidence(fileId: string) {
    if (downloading) return;
    setDownloading(true);
    try {
      const result = await downloadTaxEvidence(fileId);
      if (!result.ok) { mutationError(result.message); return; }
      const bytes = Uint8Array.from(atob(result.content), value => value.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: result.type }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = result.filename; anchor.click(); URL.revokeObjectURL(url);
    } catch { mutationError("Evidence could not be downloaded. Please retry."); }
    finally { setDownloading(false); }
  }
  const active = entries.filter(entry => !entry.reversedBy && !entries.some(row => row.data.reverses === entry.id));
  const filing = (entry: Entry) => documents?.[entry.id] ?? documents?.[`journal:${entry.no}`];
  const purpose = (entry: Entry) => `${taxFormLabel(entry.data.taxForm)} · ${entry.memo === entry.type ? ({ subscribe: "Share subscription", donation: "Donation", divpay: "Dividend withholding" } as Record<string, string>)[entry.type] ?? entry.type : entry.memo}`;
  const sources = active.filter(entry => entry.data.taxForm && !String(entry.data.taxForm).includes("2322"));
  const open = sources.map(entry => {
    const tags = [...new Set(entry.lines.filter(line => line.acct === "2200" && line.cr > 0).map(line => line.tag))];
    const unpaid = tags.reduce((sum, tag) => sum + Math.max(0, -balance(entries, "2200", tag)), 0);
    return { entry, due: taxDueDate(entry, secDate), unpaid, tag: tags.find(tag => -balance(entries, "2200", tag) > 0.004) ?? "" };
  }).filter(row => row.unpaid > 0.004 || filing(row.entry)?.status !== "filed-manually").sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  const paymentSource = (entry: Entry) => sources.find(source => source.lines.some(line => line.acct === "2200" && line.tag && entry.lines.some(payment => payment.acct === "2200" && payment.tag === line.tag))) ?? entry;
  const events = [
    ...active.filter(entry => entry.type === "taxpay").map(entry => ({ entry, source: paymentSource(entry), date: entry.date, amount: entry.lines.filter(line => line.acct === "2200").reduce((sum, line) => sum + line.dr, 0), status: "Paid", reference: String(entry.data.transactionReference ?? "Not recorded") })),
    ...sources.filter(entry => filing(entry)?.status === "filed-manually").map(entry => ({ entry, source: entry, date: filing(entry)?.filedOn ?? entry.date, amount: 0, status: "Filed", reference: filing(entry)?.reference ?? "Not recorded" })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const limit = new Date(`${today}T00:00:00Z`); limit.setUTCDate(limit.getUTCDate() + 10);
  const tenDays = limit.toISOString().slice(0, 10);
  return <div className="space-y-4">
    {sources.map(entry => {
      const current = currentDocuments?.[entry.id] ?? currentDocuments?.[`journal:${entry.no}`];
      return current?.status === "filed-manually" && current.filedOn && current.filedOn > today
        ? <p key={entry.id} role="status" className="rounded-md border p-3 text-sm text-amber-800">JE-{entry.no}: current filing saved, externally filed {current.filedOn}. It is outside historical cutoff {today}, so the historical return and period-close requirement remain unresolved.</p> : null;
    })}
    {!history && <><div className="grid gap-3 sm:grid-cols-3">{[["Overdue", open.filter(row => row.due && row.due < today).length], ["Due in 10 days", open.filter(row => row.due >= today && row.due <= tenDays).length], ["Done this month", events.filter(row => row.date.startsWith(today.slice(0, 7))).length]].map(([label, value]) => <div key={label} className="rounded-md border p-4"><p className="text-sm text-muted-foreground">{label}</p><strong className="text-2xl">{value}</strong></div>)}</div>
      {!open.length ? <p role="status">All caught up - nothing to pay or file.</p> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left">{["Due", "What", "Amount", "Status", "Action"].map(label => <th className="p-3" key={label}>{label}</th>)}</tr></thead><tbody>{open.map(row => <tr key={row.entry.id} className="border-b"><td className="p-3 whitespace-nowrap">{row.due || "Due date not recorded"}</td><td className="p-3"><button type="button" className="text-left underline underline-offset-4" onClick={() => setDetail(row.entry)}>{purpose(row.entry)}</button></td><td className="p-3">{peso(row.unpaid)}</td><td className="p-3"><span className={row.due && row.due < today ? "rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-800" : "text-muted-foreground"}>{row.due && row.due < today ? "Overdue" : row.due && row.due <= tenDays ? "Due soon" : row.unpaid > 0.004 ? "Unpaid" : "Not yet filed"}</span></td><td className="p-3"><Button size="sm" variant="outline" disabled={row.unpaid > 0.004 ? !canPay : !canFile} onClick={() => row.unpaid > 0.004 ? onPay(row.tag) : onFile(row.entry)}>{row.unpaid > 0.004 ? "Pay" : "Mark filed"}</Button></td></tr>)}</tbody></table></div>}</>}
    {history && <><div className="flex flex-wrap gap-3"><label>Search<Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Form, purpose or reference" /></label><label className="grid gap-1">Year<select className="h-9 rounded-md border bg-background px-3" value={year} onChange={event => setYear(event.target.value)}><option value="">All years</option>{[...new Set(events.map(row => row.date.slice(0, 4)))].map(value => <option key={value}>{value}</option>)}</select></label></div><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left">{["Date", "Form and purpose", "Amount", "Paid / Filed", "Reference"].map(label => <th className="p-3" key={label}>{label}</th>)}</tr></thead><tbody>{events.filter(row => (!year || row.date.startsWith(year)) && `${purpose(row.source)} ${row.reference}`.toLowerCase().includes(search.toLowerCase())).map((row, index) => <tr key={`${row.entry.id}:${index}`} className="border-b"><td className="p-3">{row.date}</td><td className="p-3"><button type="button" className="text-left underline" onClick={() => setDetail(row.entry)}>{purpose(row.source)}</button></td><td className="p-3">{row.status === "Paid" ? peso(row.amount) : "—"}</td><td className="p-3">{row.status}</td><td className="p-3">{row.reference}</td></tr>)}</tbody></table>{!events.length && <p className="p-3">No payments or filings recorded.</p>}</div></>}
    {detail && <LedgerDialog open onOpenChange={openState => { if (!openState) setDetail(undefined); }} title={`Tax details · JE-${detail.no}`}><dl className="grid grid-cols-2 gap-3 text-sm">{Object.entries({ Journal: `JE-${detail.no}`, Form: taxFormLabel(paymentSource(detail).data.taxForm), Purpose: paymentSource(detail).memo, Base: String(paymentSource(detail).data.taxBase ?? "Not recorded"), Rate: String(paymentSource(detail).data.taxRate ?? paymentSource(detail).data.dstRate ?? paymentSource(detail).data.rate ?? paymentSource(detail).data.donorRate ?? paymentSource(detail).data.cgtRate ?? "Not recorded"), "Rate effective": String(paymentSource(detail).data.rateEffectiveDate ?? paymentSource(detail).date), Channel: String(detail.data.paymentChannel ?? "Not recorded"), Reference: String(detail.data.transactionReference ?? filing(detail)?.reference ?? "Not recorded"), "Filed on": filing(detail)?.filedOn ?? "Not yet filed", Receipt: filing(detail)?.receiptReference ?? "Not recorded", Evidence: filing(detail)?.evidenceFile?.filename ?? String((detail.data.paymentEvidence as { filename?: string } | undefined)?.filename ?? "Not recorded") }).map(([key, value]) => <div className="min-w-0 break-words" key={key}><dt className="text-muted-foreground">{key}</dt><dd>{value}</dd></div>)}</dl>
      {(filing(detail)?.evidenceFileId || (detail.data.paymentEvidence as { id?: string } | undefined)?.id) && <Button variant="outline" disabled={downloading} onClick={() => downloadEvidence(filing(detail)?.evidenceFileId ?? String((detail.data.paymentEvidence as { id?: string }).id))}>{downloading ? "Downloading..." : "Download evidence"}</Button>}
    </LedgerDialog>}
  </div>;
}
