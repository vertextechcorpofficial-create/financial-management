"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, Building2, Clock3, FilePlus2, History, Inbox, LockKeyhole, Paperclip, RefreshCw, Save, Send, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ExpenseStatus, expenseAmount } from "./ExpenseStatus";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { IndependentExpenseEvent, IndependentExpenseForm, WorkflowAttachment } from "../independentTypes";
import { SpecialExpenseFields, SpecialExpenseSummary } from "./SpecialExpenseFields";
import { specialRuleProblems, PURCHASE_CATEGORIES } from "../domain/filingSpecialRules";
import { createRequestKey } from "../utils/requestKey";

const ROOT = "/fm/treasury/expenses-v2/expense-approval-workflow";
const API = "/api/fm/treasury/expenses-v2/expense-approval-workflow/requests";
const blank = (): IndependentExpenseForm => ({ expenseDate: "", amount: "", category: "", purpose: "", payee: "", requestedCompany: "", department: "", attachments: [], specialDetails: {} });
type Context = { actor: { id: number; name: string }; organization: { companyId: number | null; companyName: string; departmentId: number | null; departmentName: string }; categories: { code: string; name: string }[]; items: IndependentExpenseEvent[]; dummyEnabled: boolean };
const approvalDate = (value: string | null) => value ? new Date(value).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : "Pending";
const approvalDays = (enteredAt: string, completedAt: string | null) => Math.max(0, Math.floor((Date.parse(completedAt || new Date().toISOString()) - Date.parse(enteredAt)) / 86_400_000));

export function IndependentExpenseFiling({ showForm = true, embedded = false }: { showForm?: boolean; embedded?: boolean }) {
  const [context, setContext] = useState<Context | null>(null);
  const [form, setForm] = useState<IndependentExpenseForm>(blank);
  const [editing, setEditing] = useState<IndependentExpenseEvent | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [history, setHistory] = useState<{ requestId: string; events: IndependentExpenseEvent[] } | null>(null);
  const [attachmentPreviews, setAttachmentPreviews] = useState<Record<string, string>>({});
  const previewUrls = useRef(new Map<string, string>());
  const pending = useRef<{ signature: string; requestKey: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(API, { cache: "no-store", signal: controller.signal }).then(async response => { const result = await response.json(); if (!response.ok) throw Error(result.error); return result.data as Context; })
      .then(data => { if (!controller.signal.aborted) { setContext(data); setForm(current => ({ ...current, requestedCompany: data.organization.companyName, department: data.organization.departmentName })); } }).catch(e => { if (!controller.signal.aborted) setError(e.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [version]);
  useEffect(() => () => { previewUrls.current.forEach(url => URL.revokeObjectURL(url)); }, []);
  const refresh = () => { setLoading(true); setError(""); setVersion(v => v + 1); };
  const clearAttachmentPreview = (id: string) => {
    const url = previewUrls.current.get(id);
    if (url) URL.revokeObjectURL(url);
    previewUrls.current.delete(id);
    setAttachmentPreviews(current => { const next = { ...current }; delete next[id]; return next; });
  };
  const clearAttachmentPreviews = () => {
    previewUrls.current.forEach(url => URL.revokeObjectURL(url));
    previewUrls.current.clear();
    setAttachmentPreviews({});
  };
  const setAttachmentPreview = (id: string, file: File) => {
    clearAttachmentPreview(id);
    const url = URL.createObjectURL(file);
    previewUrls.current.set(id, url);
    setAttachmentPreviews(current => ({ ...current, [id]: url }));
  };
  const persistedAttachmentUrl = (file: WorkflowAttachment, index: number) => editing
    ? `${API}/files?requestId=${encodeURIComponent(editing.case_id)}&index=${index}&revision=${editing.revision}`
    : attachmentPreviews[file.id] || null;
  const previewUrl = (file: WorkflowAttachment, index: number) => attachmentPreviews[file.id] || persistedAttachmentUrl(file, index);
  const update = (key: "expenseDate" | "amount" | "category" | "purpose" | "payee" | "requestedCompany" | "department", value: string) => setForm(current => ({ ...current, [key]: value, ...(key === "category" ? { specialDetails: { purchase: PURCHASE_CATEGORIES.includes(value) ? "Yes" : "" } } : {}) }));
  const save = async (action: "SAVE_DRAFT" | "SUBMIT") => {
    const problems = specialRuleProblems(form.category, form.specialDetails || {}, form.attachments.map(file => file.id), action === "SUBMIT");
    if (problems.length) { setError(problems.join(" ")); return; }
    setBusy(true); setError(""); setNotice("");
    const submittedForm = action === "SUBMIT" ? { ...form, executionMode: "DUMMY" as const } : form;
    const value = { action, ...(editing ? { requestId: editing.case_id, expectedRevision: editing.revision } : {}), form: submittedForm };
    const signature = JSON.stringify(value);
    if (pending.current?.signature !== signature) pending.current = { signature, requestKey: createRequestKey() };
    try {
      const response = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...value, requestKey: pending.current.requestKey }) });
      const result = await response.json();
      if (!response.ok) { if (response.status < 500) pending.current = null; throw Error(result.error || "Save not confirmed."); }
      pending.current = null;
      const request = result.data.request as IndependentExpenseEvent;
      setNotice(action === "SUBMIT" ? `${request.snapshot.reference} submitted to the assigned approver.` : `${request.snapshot.reference} draft saved.`);
      setEditing(action === "SAVE_DRAFT" ? request : null);
      if (action === "SUBMIT") { clearAttachmentPreviews(); setForm(blank()); }
      setHistory(null); refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Save not confirmed. Retry the same intent."); }
    finally { setBusy(false); }
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    if (form.attachments.length + files.length > 10) { setError("Attach no more than 10 documents."); return; }
    setUploading(true); setError("");
    try {
      for (const file of Array.from(files)) {
        if (!file.size || file.size > 10 * 1024 * 1024) throw Error(`${file.name}: choose a nonempty file no larger than 10 MB.`);
        const body = new FormData(); body.set("file", file);
        const response = await fetch(`${API}/files`, { method: "POST", body });
        const result = await response.json();
        if (!response.ok) throw Error(result.error || "Upload failed.");
        const attachment = result.data as WorkflowAttachment;
        setAttachmentPreview(attachment.id, file);
        setForm(current => ({ ...current, attachments: [...current.attachments, attachment] }));
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Upload failed; successfully uploaded files remain listed."); }
    finally { setUploading(false); }
  };
  const uploadRequirement = async (key: string, files: FileList | null) => {
    if (!files?.length) return;
    if (form.attachments.length >= 10) { setError("Attach no more than 10 documents."); return; }
    setUploading(true); setError("");
    try {
      const file = files[0];
      if (!file.size || file.size > 10 * 1024 * 1024) throw Error(`${file.name}: choose a nonempty file no larger than 10 MB.`);
      const body = new FormData(); body.set("file", file);
      const response = await fetch(`${API}/files`, { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Upload failed.");
      const attachment = result.data as WorkflowAttachment;
      const previousId = form.specialDetails?.[key];
      if (previousId) clearAttachmentPreview(previousId);
      setForm(current => {
        const attachments = current.attachments.filter(item => item.id !== previousId);
        return { ...current, attachments: [...attachments, attachment], specialDetails: { ...current.specialDetails, [key]: attachment.id } };
      });
      setAttachmentPreview(attachment.id, file);
    } catch (e) { setError(e instanceof Error ? e.message : "Upload failed."); }
    finally { setUploading(false); }
  };
  const inspect = async (id: string) => {
    setError("");
    try {
      const response = await fetch(`${API}?requestId=${id}`, { cache: "no-store" }); const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setHistory({ requestId: id, events: result.data.history });
    } catch (e) { setError(e instanceof Error ? e.message : "History unavailable."); }
  };
  const edit = (request: IndependentExpenseEvent) => {
    const s = request.snapshot;
    clearAttachmentPreviews();
    setEditing(request); setForm({ expenseDate: s.expenseDate, amount: s.amount, category: s.category, purpose: s.purpose, payee: s.payee, requestedCompany: s.requestedCompany, department: s.department, attachments: s.attachments, specialDetails: s.specialDetails || {}, executionMode: s.executionMode }); setNotice(""); setError("");
  };
  const disabled = busy || uploading || loading || !context;
  return <section className={embedded ? "space-y-4" : "mx-auto max-w-6xl space-y-6 p-4 sm:p-6"}>
    {!embedded && <header className="flex flex-wrap justify-between gap-4 border-b pb-5"><div>{showForm && <Link href={`${ROOT}/my-requests`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground"><ArrowLeft className="size-4" />Back to My Requests</Link>}<h1 className="text-2xl font-semibold">{showForm ? "File an expense" : "My Requests"}</h1><p className="mt-1 text-sm text-muted-foreground">Requests submitted by {context?.actor.name || "the signed-in user"}</p></div><div className="flex items-start gap-2">{!showForm && <Button asChild><Link href={`${ROOT}/file-expense`}><FilePlus2 className="size-4" />File an Expense</Link></Button>}<Button variant="outline" onClick={refresh} disabled={busy || uploading || loading}><RefreshCw className="size-4" />Refresh</Button></div></header>}
    {embedded && <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">Requests submitted by {context?.actor.name || "the signed-in user"} · edit drafts or returned requests and review decision history.</p><div className="flex gap-2"><Button asChild><Link href={`${ROOT}/file-expense`}><FilePlus2 className="size-4" />File an Expense</Link></Button><Button variant="outline" onClick={refresh} disabled={busy || uploading || loading}><RefreshCw className="size-4" />Refresh</Button></div></div>}
    {error && <p role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error} Your form entries have been preserved.</p>}
    {notice && <p role="status" className="rounded-lg border border-primary/30 p-3 text-sm">{notice}</p>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading your workflow requests…</p>}
    {(showForm || editing) && <Card><CardHeader><CardTitle>{editing ? "Edit your draft" : "New expense request"}</CardTitle></CardHeader><CardContent><form className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); void save("SUBMIT"); }}>
      <label className="space-y-1 text-sm">Expense date<Input required type="date" value={form.expenseDate} onChange={e => update("expenseDate", e.target.value)} disabled={busy} /></label>
      <label className="space-y-1 text-sm">Amount (PHP)<Input required inputMode="decimal" placeholder="0.00" value={form.amount} onChange={e => update("amount", e.target.value)} disabled={busy} /></label>
      <label className="space-y-1 text-sm">Category<select aria-label="Category" required className="h-10 w-full rounded-md border bg-background px-3" value={form.category} onChange={e => update("category", e.target.value)} disabled={busy}><option value="">Choose category</option>{context?.categories.map(category => <option key={category.code} value={category.code}>{category.name}</option>)}</select></label>
      <label className="space-y-1 text-sm">Payee Name<Input required maxLength={200} placeholder="Supplier or recipient name" value={form.payee} onChange={e => update("payee", e.target.value)} disabled={busy} /><span className="block text-xs text-muted-foreground">Enter the supplier, employee, or other recipient paid or to be reimbursed.</span></label>
      <fieldset className="grid gap-4 rounded-xl border bg-primary/5 p-4 sm:col-span-2 sm:grid-cols-2">
        <legend className="flex items-center gap-2 px-2 text-sm font-semibold"><Building2 aria-hidden="true" className="size-4 text-primary" />Account details</legend>
        <label className="space-y-1 text-sm">Company to be charged<Input readOnly value={context?.organization.companyName || ""} className="bg-background" /></label>
        <label className="space-y-1 text-sm">Department<Input readOnly value={context?.organization.departmentName || ""} className="bg-background" /></label>
        <p className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2"><LockKeyhole aria-hidden="true" className="size-3.5" />These values come from your account and cannot be edited.</p>
      </fieldset>
      <label className="space-y-1 text-sm sm:col-span-2">Business purpose<Textarea required minLength={10} maxLength={2000} rows={4} value={form.purpose} onChange={e => update("purpose", e.target.value)} disabled={busy} /></label>
      <SpecialExpenseFields category={form.category} value={form.specialDetails || {}} attachments={form.attachments} disabled={busy || uploading} onChange={specialDetails => setForm(current => ({ ...current, specialDetails }))} onUpload={uploadRequirement} />
      <section className="space-y-3 rounded-lg border p-4 sm:col-span-2"><h2 className="flex items-center gap-2 text-sm font-semibold"><Paperclip className="size-4" />Supporting documents</h2><p className="text-xs text-muted-foreground">PDF, JPEG, PNG or WebP · up to 10 files · 10 MB each. Upload category-specific documents above; add any other supporting documents here.</p><Input aria-label="Upload supporting documents" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" disabled={disabled} onChange={e => { const files = e.target.files; void upload(files); e.target.value = ""; }} />{uploading && <p role="status" className="text-xs">Uploading…</p>}<div className="grid gap-3 sm:grid-cols-2">{form.attachments.map((file, index) => { const url = previewUrl(file, index); const image = file.type.startsWith("image/"); return <article key={file.id} className="overflow-hidden rounded-lg border bg-muted/20"><div className="flex min-h-40 items-center justify-center bg-background p-2">{url ? image ? <div className="relative h-40 w-full"><Image src={url} alt={`Preview of ${file.name}`} fill unoptimized className="object-contain" /></div> : <iframe title={`Preview of ${file.name}`} src={url} className="h-40 w-full rounded border" /> : <p className="px-4 text-center text-xs text-muted-foreground">Preview will be available after the upload is confirmed.</p>}</div><div className="flex items-center justify-between gap-3 border-t p-3 text-sm"><span className="min-w-0 truncate">{file.name} · {(file.size / 1024).toFixed(0)} KB{Object.entries(form.specialDetails || {}).some(([, id]) => id === file.id) && <span className="ml-2 text-muted-foreground">({Object.entries(form.specialDetails || {}).filter(([, id]) => id === file.id).map(([key]) => key.replace(/([A-Z])/g, " $1").toLowerCase()).join(", ")})</span>}</span><Button variant="ghost" size="sm" type="button" disabled={busy || uploading} onClick={() => { clearAttachmentPreview(file.id); setForm(current => ({ ...current, attachments: current.attachments.filter(f => f.id !== file.id), specialDetails: Object.fromEntries(Object.entries(current.specialDetails || {}).filter(([, id]) => id !== file.id)) })); }}>Remove</Button></div></article>; })}</div><p className="text-xs text-muted-foreground">Removing a reference does not delete a storage file. Uploaded-but-unsaved documents may require administrator cleanup.</p></section>
      <div className="flex flex-wrap gap-2 border-t pt-4 sm:col-span-2"><Button type="button" variant="outline" disabled={disabled} onClick={() => void save("SAVE_DRAFT")}><Save aria-hidden="true" />Save draft</Button><Button disabled={disabled || !form.attachments.length}><Send aria-hidden="true" />Submit to approver</Button>{editing && <Button type="button" variant="ghost" disabled={busy || uploading} onClick={() => { clearAttachmentPreviews(); setEditing(null); setForm(blank()); pending.current = null; }}>Start a new request</Button>}</div>
    </form></CardContent></Card>}
    <section className="space-y-3">
      <div className="flex items-center justify-between"><h2 className="flex items-center gap-2 font-semibold"><Inbox aria-hidden="true" className="size-4 text-primary" />Your expense requests</h2>{showForm && <Link className="text-sm text-primary underline" href={`${ROOT}/my-requests`}>View all requests</Link>}</div>
       <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
         <table className="w-full min-w-[680px] text-left text-sm">
           <thead className="bg-muted/50 text-muted-foreground"><tr>{["Request", "Category", "Amount", "Status", "Current approver", "Approval aging", "Actions"].map(label => <th key={label} scope="col" className="p-3 font-medium">{label}</th>)}</tr></thead>
           <tbody>{context?.items.map(request => {
             const s = request.snapshot;
             return <tr key={request.case_id} className="border-t hover:bg-muted/40">
              <td className="max-w-sm p-3"><p className="break-all font-medium">{s.reference}</p><p className="mt-1 text-xs text-muted-foreground">{s.expenseDate || "No date set"} · {s.department || "No department set"}</p></td>
              <td className="p-3">{context.categories.find(category => category.code === s.category)?.name || s.category || "Not selected"}</td>
               <td className="whitespace-nowrap p-3 font-semibold tabular-nums">{s.amount ? expenseAmount(s.amount) : "—"}</td>
               <td className="p-3"><ExpenseStatus value={s.status} /></td>
               <td className="p-3"><div className="flex min-w-44 items-center gap-2"><UserRound aria-hidden="true" className="size-4 shrink-0 text-primary" /><div><p className="font-medium">{s.dummyApproval?.approverName || "Not assigned"}</p><p className="text-xs text-muted-foreground">{s.dummyHandoff ? "Ready for disbursement · not yet released" : s.dummyApproval?.label || "Awaiting submission"}</p></div></div></td>
               <td className="p-3"><div className="flex min-w-36 items-center gap-2"><Clock3 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><div><p className="font-medium">{s.dummyApproval ? `${s.dummyApproval.daysPending} day${s.dummyApproval.daysPending === 1 ? "" : "s"}` : "—"}</p>{s.dummyApproval && <p className="text-xs text-muted-foreground">Since {approvalDate(s.dummyApproval.enteredAt)}</p>}</div></div></td>
               <td className="p-3"><div className="flex flex-wrap gap-1">{(s.status === "DRAFT" || s.status === "NEEDS_CORRECTION") && <Button variant="outline" size="sm" disabled={busy || uploading} onClick={() => edit(request)}>{s.status === "DRAFT" ? "Edit draft" : "Edit returned request"}</Button>}<Button variant="ghost" size="sm" onClick={() => void inspect(request.case_id)}><History aria-hidden="true" className="text-primary" />View history</Button></div></td>
             </tr>;
           })}{context && !context.items.length && <tr><td colSpan={7} className="p-8 text-center text-muted-foreground"><Inbox aria-hidden="true" className="mx-auto mb-2 size-6 text-primary" />No expense requests yet.</td></tr>}</tbody>
        </table>
      </div>
    </section>
    {context?.items.filter(request => request.snapshot.status === "NEEDS_CORRECTION").map(request => <section key={request.id} className="space-y-2 rounded-lg border p-4"><h2 className="font-semibold">Correction requested · {request.snapshot.reference}</h2><p className="text-sm">{request.reason}</p><Button disabled={busy || uploading} onClick={() => edit(request)}>Correct and resubmit</Button></section>)}
     {history && <Dialog open onOpenChange={open => { if (!open) setHistory(null); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle className="flex items-center gap-2"><History aria-hidden="true" className="size-5 text-primary" />Request history</DialogTitle><DialogDescription>Review the full append-only timeline and time spent at each approval level.</DialogDescription></DialogHeader><ol className="space-y-3 border-s-2 border-primary/20 ps-4">{history.events.map(event => <li key={event.id} className="space-y-3 rounded-lg border p-4 text-sm"><div className="flex flex-wrap items-center gap-2"><ExpenseStatus value={event.action} /><span className="font-medium">{event.actor_name}</span></div><p className="text-xs text-muted-foreground">{new Date(event.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })} Manila · revision {event.revision}</p><p>{event.reason}</p>{event.snapshot.dummyApprovalHistory?.length ? <div className="space-y-2 rounded-md bg-muted/40 p-3"><p className="text-xs font-semibold">Approval levels</p>{event.snapshot.dummyApprovalHistory.map(level => <div key={`${level.stage}-${level.enteredAt}`} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs"><span className="font-medium">{level.label} · Approver #{level.approverId}</span><span>{level.status} · {approvalDays(level.enteredAt, level.completedAt)} day{approvalDays(level.enteredAt, level.completedAt) === 1 ? "" : "s"}</span><span className="text-muted-foreground">{approvalDate(level.enteredAt)} → {approvalDate(level.completedAt)}</span></div>)}</div> : null}<p className="whitespace-pre-wrap">{event.snapshot.purpose || "No purpose recorded in this draft."}</p><SpecialExpenseSummary category={event.snapshot.category} value={event.snapshot.specialDetails} attachments={event.snapshot.attachments} /><div className="flex flex-wrap gap-2">{event.snapshot.attachments.map((file, index) => <a key={file.id} className="inline-flex max-w-full items-center gap-2 break-all rounded-md border px-3 py-1.5 text-primary hover:bg-primary/5" href={`${API}/files?requestId=${event.case_id}&index=${index}&revision=${event.revision}`} target="_blank" rel="noopener noreferrer"><Paperclip aria-hidden="true" className="size-4 shrink-0" />{file.name}</a>)}</div></li>)}</ol></DialogContent></Dialog>}
  </section>;
}
