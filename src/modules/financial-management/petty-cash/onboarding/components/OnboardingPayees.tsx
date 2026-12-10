"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Choice, Page, Profile } from "../onboarding-types";
import { useOnboardingCommand, useOnboardingRead } from "../hooks/useOnboarding";
import { OnboardingChoice } from "./OnboardingChoice";
import { ErrorBox, Field, NativeSelect, OnboardingFeedback, Paging } from "./OnboardingCommon";
import { TableSkeleton } from "../../components/PettyCashSkeletons";
import { onboardingFieldError, onboardingFieldErrors } from "../utils/onboardingFeedback";
import { payeeFilterParams } from "../utils/payeeFilters";

const payeeFieldIds: Record<string, string> = {
  payeeName: "payee-name", tin: "payee-tin", vatRegistered: "payee-vat", payeeKind: "payee-kind",
  defaultExpenseCoaId: "payee-account", taxAddress: "payee-address", postalCode: "payee-postal", active: "payee-active",
};
const PAYEE_HEADERS = ["Payee", "TIN", "Type", "Tax status", "Status", "Default account", ""];

export function OnboardingPayees() {
  const [page, setPage] = useState(1), [editor, setEditor] = useState<Profile | "new" | null>(null), [editorTitle, setEditorTitle] = useState("Add payee"), [saving, setSaving] = useState(false);
  const [search, setSearch] = useState(""), [debouncedSearch, setDebouncedSearch] = useState("");
  const [payeeKind, setPayeeKind] = useState("ALL"), [vatRegistered, setVatRegistered] = useState("ALL"), [defaultExpense, setDefaultExpense] = useState("ALL");
  useEffect(() => { const timer = window.setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 250); return () => window.clearTimeout(timer); }, [search]);
  const filtersActive = Boolean(search.trim() || payeeKind !== "ALL" || vatRegistered !== "ALL" || defaultExpense !== "ALL");
  const query = payeeFilterParams({ page, search: debouncedSearch, payeeKind, vatRegistered, defaultExpense }).toString();
  const { data, loading, refreshing, error, refresh } = useOnboardingRead<Page<Profile>>(`payees?${query}`);
  const accountOptions = useOnboardingRead<Choice[]>("payee-account-options");
  function clearFilters() { setSearch(""); setDebouncedSearch(""); setPayeeKind("ALL"); setVatRegistered("ALL"); setDefaultExpense("ALL"); setPage(1); }
  function changeFilter(setter: (value: string) => void, value: string) { setter(value); setPage(1); }
  return <div className="space-y-4 rounded-xl border bg-card p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Payees</h2><Button onClick={() => { setEditorTitle("Add payee"); setSaving(false); setEditor("new"); }}>Add payee</Button></div>
    <div role="search" aria-label="Payee filters" className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/20 p-3">
      <div className="min-w-56 flex-1 space-y-2"><label htmlFor="payee-search" className="text-sm font-medium">Search</label><Input id="payee-search" type="search" aria-label="Search payees" placeholder="Payee name or TIN" value={search} onChange={event => setSearch(event.target.value)} /></div>
      <div className="w-full sm:w-48"><NativeSelect label="Type" id="payee-type" value={payeeKind} onChange={value => changeFilter(setPayeeKind, value)}><option value="ALL">All types</option><option value="CORPORATION">Corporation</option><option value="INDIVIDUAL">Individual</option></NativeSelect></div>
      <div className="w-full sm:w-48"><NativeSelect label="Tax status" id="payee-tax" value={vatRegistered} onChange={value => changeFilter(setVatRegistered, value)}><option value="ALL">All</option><option value="true">VAT-registered</option><option value="false">Non-VAT</option></NativeSelect></div>
      <div className="w-full sm:w-64"><NativeSelect label="Default account" id="payee-account-filter" value={defaultExpense} onChange={value => changeFilter(setDefaultExpense, value)}><option value="ALL">All accounts</option><option value="NONE">Not selected</option>{accountOptions.data?.map(account => <option key={account.id} value={String(account.id)}>{account.code} · {account.name}</option>)}</NativeSelect></div>
      {filtersActive && <Button type="button" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
    </div>
    <ErrorBox error={error} retry={refresh} title="Could not load payees" />{loading && <TableSkeleton label="Loading payees" rows={5} columns={PAYEE_HEADERS.length} />}{refreshing && <p role="status" className="text-sm text-muted-foreground">Updating payees...</p>}
    {data && <><div className="overflow-x-auto rounded-lg border"><table className="w-full text-left text-sm"><thead className="bg-muted/40"><tr>{PAYEE_HEADERS.map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>
      {data.items.map(profile => <tr className="border-t" key={profile.id}><td className="p-3"><span className="font-medium">{profile.payeeName}</span><span className="block text-xs text-muted-foreground">{profile.payee?.code || `PC-${profile.id}`}</span></td><td className="p-3">{profile.tin || "Not supplied"}</td><td className="p-3">{profile.payeeKind === "INDIVIDUAL" ? "Individual" : "Corporation"}</td><td className="p-3">{profile.vatRegistered ? "VAT registered" : "Non-VAT"}</td><td className="p-3">{profile.active ? "Active" : "Inactive"}</td><td className="p-3">{profile.defaultExpenseAccount ? `${profile.defaultExpenseAccount.code} · ${profile.defaultExpenseAccount.name}` : "Not selected"}</td><td className="p-3"><Button size="sm" variant="outline" onClick={() => { setEditorTitle("Edit payee"); setSaving(false); setEditor(profile); }}>Edit</Button></td></tr>)}
      {!data.items.length && <tr><td colSpan={PAYEE_HEADERS.length} className="p-6 text-center text-muted-foreground">{filtersActive ? "No payees match these filters." : "No Petty Cash payees configured."}</td></tr>}
    </tbody></table></div>{data.total > data.pageSize && <Paging page={page} total={data.total} pageSize={data.pageSize} onChange={setPage} />}</>}
    <Dialog open={editor !== null} onOpenChange={open => { if (!open && !saving) setEditor(null); }}><DialogContent showCloseButton={!saving} onEscapeKeyDown={event => { if (saving) event.preventDefault(); }} onInteractOutside={event => { if (saving) event.preventDefault(); }} className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>{editorTitle}</DialogTitle><DialogDescription>Payee details used for vouchers and BIR Form 2307.</DialogDescription></DialogHeader>
      {editor && <ProfileForm key={editor === "new" ? "new" : `${editor.id}-${editor.version}`} profile={editor === "new" ? null : editor} onBusyChange={setSaving} onSaved={message => { setEditor(null); if (message) toast.success(message); refresh(); }} />}
    </DialogContent></Dialog>
  </div>;
}

function ProfileForm({ profile, onSaved, onBusyChange }: { profile: Profile | null; onSaved: (message?: string) => void; onBusyChange: (busy: boolean) => void }) {
  const [name, setName] = useState(profile?.payeeName || ""), [tin, setTin] = useState(profile?.tin || "");
  const [kind, setKind] = useState(profile?.payeeKind || "CORPORATION"), [vat, setVat] = useState(profile?.vatRegistered ?? false);
  const [active, setActive] = useState(profile?.active ?? true);
  const [address, setAddress] = useState(profile?.taxAddress || ""), [postal, setPostal] = useState(profile?.postalCode || "");
  const [account, setAccount] = useState<Choice | null>(profile?.defaultExpenseAccount || null);
  const [validation, setValidation] = useState<Record<string, string>>({});
  const command = useOnboardingCommand();
  useEffect(() => { onBusyChange(command.busy); }, [command.busy, onBusyChange]);
  useEffect(() => {
    if (!command.error) return;
    const first = onboardingFieldErrors(command.error)[0];
    const target = first ? payeeFieldIds[first.field] : "payee-error-summary";
    if (target) requestAnimationFrame(() => document.getElementById(target)?.focus());
  }, [command.error]);
  function clearFeedback() { if (Object.keys(validation).length) setValidation({}); command.clearError(); }
  function fieldError(field: string) { return validation[field] || onboardingFieldError(command.error, field); }
  async function save(event: React.FormEvent) {
    event.preventDefault(); const errors: Record<string, string> = {};
    const normalizedTin = tin.trim().replace(/[\s-]/g, "");
    if (!name.trim()) errors.payeeName = "Enter the payee name.";
    if (normalizedTin && !/^\d{9,12}$/.test(normalizedTin)) errors.tin = "Enter a valid 9–12 digit TIN, or leave it blank.";
    if (vat && !normalizedTin) errors.tin = "Enter the TIN for a VAT-registered payee.";
    setValidation(errors);
    if (Object.keys(errors).length) { const first = Object.keys(errors)[0]; requestAnimationFrame(() => document.getElementById(payeeFieldIds[first] || "payee-error-summary")?.focus()); return; }
    const payload = { version: profile?.version ?? 0, payeeName: name.trim(), tin: normalizedTin || null, payeeKind: kind, vatRegistered: vat, taxAddress: address.trim(), postalCode: postal.trim(), defaultExpenseCoaId: account?.id ?? null, active };
    const result = profile ? await command.run<Profile>(`payees/${profile.id}`, "PUT", payload) : await command.run<Profile>("payees", "POST", payload);
    if (result) onSaved(profile ? "Payee profile updated." : `Payee ${result.payeeName} added to Petty Cash.`);
  }
  return <form noValidate className="space-y-4" onSubmit={save} onChange={clearFeedback}><fieldset disabled={command.busy} className="space-y-4">
    <div id="payee-error-summary" tabIndex={-1} className="space-y-3 outline-none">
      {Object.keys(validation).length > 0 && <OnboardingFeedback tone="error" title="Check the highlighted fields"><p>Review the highlighted payee fields and try again.</p></OnboardingFeedback>}
      <ErrorBox error={command.error} title="Could not save payee profile" showFields={false} />
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Payee name" id="payee-name" value={name} required maxLength={255} error={fieldError("payeeName")} onChange={setName} autoComplete="off" />
      <Field label="TIN" id="payee-tin" value={tin} onChange={setTin} maxLength={30} error={fieldError("tin")} inputMode="numeric" autoComplete="off" />
      <NativeSelect label="Tax status" id="payee-vat" value={vat ? "VAT" : "NON_VAT"} onChange={value => setVat(value === "VAT")} error={fieldError("vatRegistered")}><option value="NON_VAT">Non-VAT</option><option value="VAT">VAT-registered</option></NativeSelect>
      <NativeSelect label="Payee type (sets the ATC prefix)" id="payee-kind" value={kind} onChange={value => setKind(value as Profile["payeeKind"])} error={fieldError("payeeKind")}><option value="CORPORATION">Corporation</option><option value="INDIVIDUAL">Individual</option></NativeSelect>
      <OnboardingChoice label="Default expense account" id="payee-account" resource="accounts" role="EXPENSE" selected={account} onSelect={value => { setAccount(value); clearFeedback(); }} disabled={command.busy} error={fieldError("defaultExpenseCoaId")} />
      <NativeSelect label="Status" id="payee-active" value={active ? "ACTIVE" : "INACTIVE"} onChange={value => setActive(value === "ACTIVE")} error={fieldError("active")}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></NativeSelect>
      <Field label="ZIP code" id="payee-postal" value={postal} onChange={setPostal} maxLength={20} error={fieldError("postalCode")} inputMode="numeric" autoComplete="postal-code" />
    </div>
    <Field label="Registered address (for BIR Form 2307)" id="payee-address" value={address} onChange={setAddress} maxLength={500} error={fieldError("taxAddress")} />
    {!active && <OnboardingFeedback tone="info" title="Inactive payee"><p>This payee stays in historical vouchers and reports but cannot be selected for new vouchers.</p></OnboardingFeedback>}
    <Button type="submit" disabled={command.busy || !name.trim()}>{command.busy ? "Saving..." : profile ? "Save changes" : "Add payee"}</Button>
  </fieldset></form>;
}
