"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useFundDecision, useFundRead } from "../hooks/useFunds";
import type { Choice } from "../onboarding-types";
import { MasterChoice, MasterError } from "./MasterCommon";
import { Field } from "./OnboardingCommon";

type Signatory = { userId?: number; name?: string; title?: string; tin?: string };

export function PettyCashCompanySetup({ companies, fund, onClose, onSaved }: {
  companies: Choice[];
  fund: Choice | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [company, setCompany] = useState("");
  const assignment = Boolean(fund);
  const signatory = useFundRead<Signatory>(!assignment && company ? `reports/companies/${company}/signatory` : null);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{assignment ? "Assign company to fund" : "Form 2307 signatory setup"}</DialogTitle>
        <DialogDescription>{fund ? `Assign the verified legal company for ${fund.code} · ${fund.name}.` : "Choose the authorized signatory for the selected company."}</DialogDescription>
      </DialogHeader>
      <div className="space-y-1 text-sm">
        <label htmlFor="company-setup-selection">Company</label>
        <select id="company-setup-selection" className="block h-9 w-full rounded-md border bg-background px-2" value={company} onChange={event => setCompany(event.target.value)}>
          <option value="">Select company</option>
          {companies.map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
        </select>
      </div>
      {!companies.length && <p className="text-sm text-muted-foreground">No active companies are available.</p>}
      <MasterError error={signatory.error} retry={signatory.refresh} title="Could not load the signatory" />
      {signatory.loading && <p role="status" className="text-sm">Loading signatory…</p>}
      {company && (assignment || signatory.data) && <CompanyForm key={company} company={company} fund={fund} existing={signatory.data} onSaved={onSaved} />}
    </DialogContent>
  </Dialog>;
}

function CompanyForm({ company, fund, existing, onSaved }: {
  company: string; fund: Choice | null; existing?: Signatory; onSaved: () => void;
}) {
  const [person, setPerson] = useState<Choice | null>(null);
  const [title, setTitle] = useState(existing?.title || "");
  const [tin, setTin] = useState(existing?.tin || "");
  const [reason, setReason] = useState("");
  const command = useFundDecision<{ saved: boolean }>();
  const path = fund ? `reports/funds/${fund.id}/company` : `reports/companies/${company}/signatory`;
  async function save() {
    const result = await command.run(path, fund ? { companyId: Number(company), reason } : { userId: person?.id ?? existing?.userId, title, tin });
    if (result) onSaved();
  }
  return <form className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}>
    {fund ? <Field label="Assignment reason" id="company-assignment-reason" value={reason} onChange={setReason} maxLength={500} required /> : <>
      {existing?.name && !person && <p className="text-sm">Current signatory · {existing.name}</p>}
      <MasterChoice label="Authorized signatory" path="reports/lookups/personnel" selected={person} onSelect={setPerson} disabled={command.busy} />
      <Field label="Title" id="company-signatory-title" value={title} onChange={setTitle} maxLength={255} required />
      <Field label="Signatory TIN" id="company-signatory-tin" value={tin} onChange={setTin} maxLength={30} required />
    </>}
    <MasterError error={command.error} title="Could not save company setup" />
    {command.uncertain
      ? <Button type="button" disabled={command.busy} onClick={async () => { if (await command.retry()) onSaved(); }}>Check / retry save</Button>
      : <Button type="submit" disabled={command.busy || (fund ? !reason.trim() : !(person || existing?.userId) || !title.trim() || !tin.trim())}>Save</Button>}
  </form>;
}
