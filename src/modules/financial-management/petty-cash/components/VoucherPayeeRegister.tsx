"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Choice, Profile } from "../onboarding-types";
import { useOnboardingCommand } from "../hooks/useOnboarding";
import { ErrorBox, Field, NativeSelect, OnboardingFeedback } from "./OnboardingCommon";
import { OnboardingChoice } from "./OnboardingChoice";
import { onboardingFieldError } from "../utils/onboardingFeedback";

const fieldIds: Record<string, string> = {
  payeeName: "register-payee-name", tin: "register-payee-tin", vatRegistered: "register-payee-vat",
  payeeKind: "register-payee-kind", defaultExpenseCoaId: "register-payee-account",
};

export function VoucherPayeeRegister({ onClose, onRegistered }: { onClose: () => void; onRegistered: (profile: Profile) => void }) {
  const [name, setName] = useState(""), [tin, setTin] = useState("");
  const [kind, setKind] = useState<Profile["payeeKind"]>("CORPORATION"), [vat, setVat] = useState(false);
  const [account, setAccount] = useState<Choice | null>(null);
  const [validation, setValidation] = useState<Record<string, string>>({});
  const command = useOnboardingCommand();
  function clearFeedback() { if (Object.keys(validation).length) setValidation({}); command.clearError(); }
  function fieldError(field: string) { return validation[field] || onboardingFieldError(command.error, field); }
  async function save(event: React.FormEvent) {
    event.preventDefault(); const errors: Record<string, string> = {};
    const normalizedTin = tin.trim().replace(/[\s-]/g, "");
    if (!name.trim()) errors.payeeName = "Enter the payee name.";
    if (normalizedTin && !/^\d{9,12}$/.test(normalizedTin)) errors.tin = "Enter a valid 9–12 digit TIN, or leave it blank.";
    if (vat && !normalizedTin) errors.tin = "Enter the TIN for a VAT-registered payee.";
    setValidation(errors);
    if (Object.keys(errors).length) {
      const first = Object.keys(errors)[0];
      requestAnimationFrame(() => document.getElementById(fieldIds[first] || "register-payee-error")?.focus());
      return;
    }
    const result = await command.run<Profile>("payees", "POST", {
      version: 0, payeeName: name.trim(), tin: normalizedTin || null, payeeKind: kind, vatRegistered: vat,
      taxAddress: "", postalCode: "", defaultExpenseCoaId: account?.id ?? null, active: true,
    });
    if (result) { toast.success(`Payee ${result.payeeName} registered and selected.`); onRegistered(result); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !command.busy) onClose(); }}><DialogContent showCloseButton={!command.busy} onEscapeKeyDown={event => { if (command.busy) event.preventDefault(); }} onInteractOutside={event => { if (command.busy) event.preventDefault(); }} className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
    <DialogHeader><DialogTitle>Register Petty Cash payee</DialogTitle><DialogDescription>Creates a payee in the Petty Cash registry only. Cash Issuance suppliers are not changed.</DialogDescription></DialogHeader>
    <form noValidate className="space-y-4" onSubmit={save} onChange={clearFeedback}><fieldset disabled={command.busy} className="space-y-4">
      <div id="register-payee-error" tabIndex={-1} className="space-y-3 outline-none">
        {Object.keys(validation).length > 0 && <OnboardingFeedback tone="error" title="Check the highlighted fields"><p>Review the highlighted payee fields and try again.</p></OnboardingFeedback>}
        <ErrorBox error={command.error} title="Could not register payee" showFields={false} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Payee name" id="register-payee-name" value={name} onChange={setName} required maxLength={255} error={fieldError("payeeName")} autoComplete="off" />
        <Field label="TIN" id="register-payee-tin" value={tin} onChange={setTin} maxLength={30} error={fieldError("tin")} inputMode="numeric" autoComplete="off" />
        <NativeSelect label="Tax status" id="register-payee-vat" value={vat ? "VAT" : "NON_VAT"} onChange={value => setVat(value === "VAT")} error={fieldError("vatRegistered")}><option value="NON_VAT">Non-VAT</option><option value="VAT">VAT-registered</option></NativeSelect>
        <NativeSelect label="Payee type" id="register-payee-kind" value={kind} onChange={value => setKind(value as Profile["payeeKind"])} error={fieldError("payeeKind")}><option value="CORPORATION">Corporation</option><option value="INDIVIDUAL">Individual</option></NativeSelect>
        <div className="sm:col-span-2"><OnboardingChoice label="Default expense account" id="register-payee-account" resource="accounts" role="EXPENSE" selected={account} onSelect={value => { setAccount(value); clearFeedback(); }} disabled={command.busy} error={fieldError("defaultExpenseCoaId")} placeholder="Select the usual expense account (optional)" /></div>
      </div>
      <OnboardingFeedback tone="info" title="Complete the tax identity later"><p>The registered address and ZIP stay blank here. Add them in Onboarding &gt; Payees to make this payee ready for BIR Form 2307.</p></OnboardingFeedback>
      <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={command.busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={command.busy || !name.trim()}>{command.busy ? "Registering..." : "Register payee"}</Button></div>
    </fieldset></form>
  </DialogContent></Dialog>;
}
