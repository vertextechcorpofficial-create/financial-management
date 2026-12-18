"use client";

import { cloneElement, isValidElement, useId, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AgencyRequestError, confirmNonPayroll, saveAgency } from "./agencies-api";
import { AGENCY_TYPES, DEADLINE_RULES, PENALTY_BASES, parseAgencyList, type Agency, type AgencyProgramPolicy } from "./types";

function Field({ label, hint, error, required, children }: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: (id: string, describedBy?: string) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const control = children(id, describedBy);
  return <div className="min-w-0 space-y-1.5">
    <Label htmlFor={id}>{label}{required && <span className="text-destructive" aria-hidden> *</span>}</Label>
    {isValidElement(control)
      ? cloneElement(control as ReactElement<{ "aria-describedby"?: string }>, { "aria-describedby": describedBy })
      : control}
    {hint && <p id={hintId} className="text-xs text-muted-foreground">{hint}</p>}
    {error && <p id={errorId} role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}

function choices(options: Record<string, string>) {
  return Object.entries(options).map(([value, label]) => <option key={value} value={value}>{label}</option>);
}

type ProgramDraft = {
  program: string;
  referenceExample: string;
  paymentReferenceLabel: string;
  payoutOptions: string;
  deadlineRule: string;
  deadlineDay: string;
  penaltyBasis: string;
  penaltyRatePercent: string;
  reminderDays: string;
};

function blankProgram(): ProgramDraft {
  return {
    program: "", referenceExample: "", paymentReferenceLabel: "Payment reference", payoutOptions: "",
    deadlineRule: "END_OF_MONTH", deadlineDay: "", penaltyBasis: "NONE", penaltyRatePercent: "", reminderDays: "5",
  };
}

function toDraft(policy: AgencyProgramPolicy): ProgramDraft {
  return {
    program: policy.program,
    referenceExample: policy.referenceExample ?? "",
    paymentReferenceLabel: policy.paymentReferenceLabel,
    payoutOptions: policy.payoutOptions.join(", "),
    deadlineRule: policy.deadlineRule,
    deadlineDay: policy.deadlineDay?.toString() ?? "",
    penaltyBasis: policy.penaltyBasis,
    penaltyRatePercent: policy.penaltyRatePercent ?? "",
    reminderDays: String(policy.reminderDays),
  };
}

export function AgencyForm({ agency, onCancel, onSaved, onReload }: {
  agency?: Agency;
  onCancel: () => void;
  onSaved: (saved: Agency) => void;
  onReload: () => void;
}) {
  const [rows, setRows] = useState<ProgramDraft[]>(() =>
    agency?.programPolicies.length ? agency.programPolicies.map(toDraft) : [blankProgram()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string }>();
  const fieldError = (field: string) => error?.field === field ? error.message : undefined;

  function update(index: number, patch: Partial<ProgramDraft>) {
    setRows(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  }

  function addRow() {
    setRows(current => {
      const last = current.at(-1);
      return [...current, last ? { ...last, program: "", referenceExample: "" } : blankProgram()];
    });
  }

  function removeRow(index: number) {
    setRows(current => current.length > 1 ? current.filter((_, rowIndex) => rowIndex !== index) : current);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    const status = text("agencyStatus");
    const programPolicies: AgencyProgramPolicy[] = rows.map(row => ({
      program: row.program.trim(),
      referenceExample: row.referenceExample.trim() || null,
      paymentReferenceLabel: row.paymentReferenceLabel.trim() || "Payment reference",
      payoutOptions: parseAgencyList(row.payoutOptions),
      deadlineRule: row.deadlineRule as AgencyProgramPolicy["deadlineRule"],
      deadlineDay: row.deadlineRule === "FIXED_DAY" && row.deadlineDay ? Number(row.deadlineDay) : null,
      penaltyBasis: row.penaltyBasis as AgencyProgramPolicy["penaltyBasis"],
      penaltyRatePercent: row.penaltyBasis !== "NONE" ? row.penaltyRatePercent : null,
      reminderDays: row.reminderDays ? Number(row.reminderDays) : 5,
    }));
    const first = programPolicies[0];
    const confirm = agency?.isActive && status === "inactive" && agency.requiresNonPayrollConfirmation;
    if (confirm && !confirmNonPayroll(agency)) return;
    setSaving(true);
    setError(undefined);
    try {
      const saved = await saveAgency({
        ...(agency ? { expectedRevision: agency.revision } : { shortCode: text("shortCode") }),
        isActive: status === "active",
        nonPayrollConfirmed: confirm || undefined,
        displayName: text("displayName"),
        fullName: text("fullName"),
        agencyType: text("agencyType"),
        programs: programPolicies.map(row => row.program),
        programPolicies,
        referenceExample: first.referenceExample,
        paymentReferenceLabel: first.paymentReferenceLabel,
        payoutOptions: first.payoutOptions,
        employerNumber: text("employerNumber"),
        deadlineRule: first.deadlineRule,
        deadlineDay: first.deadlineDay,
        penaltyBasis: first.penaltyBasis,
        penaltyRatePercent: first.penaltyRatePercent,
        reminderDays: first.reminderDays,
        catchUp: data.has("catchUp"),
        sendsBilling: data.has("sendsBilling"),
      }, agency?.id);
      onSaved(saved);
    } catch (cause) {
      const next: { message: string; field?: string } = cause instanceof AgencyRequestError
        ? { message: cause.message, field: cause.field }
        : { message: "Could not save the agency. Try again." };
      setError(next);
      toast.error(next.message, next.field === "expectedRevision"
        ? { action: { label: "Reload agency", onClick: onReload } } : undefined);
    } finally {
      setSaving(false);
    }
  }

  return <Sheet open onOpenChange={open => { if (!open && !saving) onCancel(); }}>
    <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-6xl">
      <SheetHeader className="shrink-0 border-b p-4 pr-12">
        <SheetTitle>{agency ? `Edit ${agency.displayName}` : "Add an agency or lender"}</SheetTitle>
        <SheetDescription>Fields marked <span className="text-destructive">*</span> are required. Changes are recorded in agency history.</SheetDescription>
      </SheetHeader>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
          <fieldset disabled={saving} className="space-y-3">
            <legend className="text-sm font-semibold">Agency details</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Short code" required={!agency} error={fieldError("shortCode")}>
                {id => <Input id={id} name="shortCode" defaultValue={agency?.shortCode} readOnly={Boolean(agency)}
                  required={!agency} placeholder="e.g. LBP" maxLength={32} aria-invalid={!!fieldError("shortCode")} />}
              </Field>
              <Field label="Agency type" required error={fieldError("agencyType")}>
                {id => <NativeSelect id={id} name="agencyType" defaultValue={agency?.agencyType ?? ""} required aria-invalid={!!fieldError("agencyType")}>
                  <option value="">Choose type</option>{choices(AGENCY_TYPES)}
                </NativeSelect>}
              </Field>
              <Field label="Display name" required error={fieldError("displayName")}>
                {id => <Input id={id} name="displayName" defaultValue={agency?.displayName ?? ""} maxLength={160} required
                  aria-invalid={!!fieldError("displayName")} />}
              </Field>
              <Field label="Full name" required error={fieldError("fullName")}>
                {id => <Input id={id} name="fullName" defaultValue={agency?.fullName ?? ""} maxLength={160} required
                  aria-invalid={!!fieldError("fullName")} />}
              </Field>
              <Field label="Employer number" error={fieldError("employerNumber")}>
                {id => <Input id={id} name="employerNumber" defaultValue={agency?.employerNumber ?? ""} maxLength={80} />}
              </Field>
              <Field label={agency ? "Status" : "Initial status"} required error={fieldError("isActive")}>
                {id => <NativeSelect id={id} name="agencyStatus" defaultValue={agency ? (agency.isActive ? "active" : "inactive") : "active"}
                  required aria-invalid={!!fieldError("isActive")}>
                  <option value="active">Active</option><option value="inactive">Inactive</option>
                </NativeSelect>}
              </Field>
            </div>
          </fieldset>

          <fieldset disabled={saving} className="space-y-3 border-t pt-5">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <legend className="text-sm font-semibold">Loan programs &amp; remittance policies</legend>
                <p className="text-xs text-muted-foreground">Each program keeps its own reference, payout, deadline, penalty, and reminder settings.</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={addRow}>+ Add Line Item</Button>
            </div>
            {fieldError("programPolicies") && <p role="alert" className="text-xs text-destructive">{fieldError("programPolicies")}</p>}
            <div className="rounded-lg border">
              <Table className="table-fixed">
                <TableHeader><TableRow>
                  <TableHead className="w-[22%]">Program &amp; payout</TableHead>
                  <TableHead className="w-[22%]">References</TableHead>
                  <TableHead className="w-[20%]">Remittance deadline</TableHead>
                  <TableHead className="w-[20%]">Late-payment penalty</TableHead>
                  <TableHead className="w-[9%]">Reminder</TableHead>
                  <TableHead className="w-[7%] text-right">Actions</TableHead>
                </TableRow></TableHeader>
                <TableBody>{rows.map((row, index) => <TableRow key={index} className="align-top">
                  <TableCell>
                    <div className="flex flex-col gap-1.5">
                      <Input className="h-8 w-full text-xs" aria-label={`Loan program ${index + 1}`} value={row.program} maxLength={160} required
                        placeholder="Loan type / program" onChange={event => update(index, { program: event.target.value })} />
                      <Input className="h-8 w-full text-xs" aria-label={`Payout options ${index + 1}`} value={row.payoutOptions} maxLength={500}
                        placeholder="Payout options (comma-separated)" onChange={event => update(index, { payoutOptions: event.target.value })} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1.5">
                      <Input className="h-8 w-full text-xs" aria-label={`Reference example ${index + 1}`} value={row.referenceExample} maxLength={160}
                        placeholder="Reference example" onChange={event => update(index, { referenceExample: event.target.value })} />
                      <Input className="h-8 w-full text-xs" aria-label={`Payment reference label ${index + 1}`} value={row.paymentReferenceLabel} maxLength={80}
                        placeholder="Payment reference label" onChange={event => update(index, { paymentReferenceLabel: event.target.value })} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <NativeSelect className="h-8 min-w-0 flex-1 text-xs" aria-label={`Remittance deadline ${index + 1}`} value={row.deadlineRule}
                        onChange={event => update(index, { deadlineRule: event.target.value })}>
                        <option value="">Choose deadline</option>{choices(DEADLINE_RULES)}
                      </NativeSelect>
                      <Input className="h-8 w-14 shrink-0 text-xs" aria-label={`Deadline day ${index + 1}`} type="number" min={1} max={28} step={1}
                        value={row.deadlineDay} disabled={row.deadlineRule !== "FIXED_DAY"} placeholder="Day"
                        onChange={event => update(index, { deadlineDay: event.target.value })} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <NativeSelect className="h-8 min-w-0 flex-1 text-xs" aria-label={`Late-payment penalty ${index + 1}`} value={row.penaltyBasis}
                        onChange={event => update(index, { penaltyBasis: event.target.value })}>
                        <option value="">Choose penalty</option>{choices(PENALTY_BASES)}
                      </NativeSelect>
                      <Input className="h-8 w-16 shrink-0 text-xs" aria-label={`Penalty rate ${index + 1}`} type="number" min={0.01} step={0.01}
                        value={row.penaltyRatePercent} disabled={row.penaltyBasis === "NONE" || row.penaltyBasis === ""} placeholder="Rate"
                        onChange={event => update(index, { penaltyRatePercent: event.target.value })} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <Input className="h-8 text-xs" aria-label={`Reminder days ${index + 1}`} type="number" min={0} max={30} step={1}
                      value={row.reminderDays} placeholder="Days" onChange={event => update(index, { reminderDays: event.target.value })} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" disabled={rows.length === 1}
                      onClick={() => removeRow(index)}>Remove</Button>
                  </TableCell>
                </TableRow>)}</TableBody>
              </Table>
            </div>
          </fieldset>

          <fieldset disabled={saving} className="space-y-2 border-t pt-5">
            <legend className="text-sm font-semibold">Remittance settings</legend>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="catchUp" className="mt-0.5 size-4 accent-primary" defaultChecked={agency?.catchUp} />
              <span><span className="font-medium">Add missed deductions to next month</span>
                <span className="block text-xs text-muted-foreground">Carry a missed or partial deduction into the next billing cycle.</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="sendsBilling" className="mt-0.5 size-4 accent-primary" defaultChecked={agency ? agency.sendsBilling : true} />
              <span><span className="font-medium">Sends a monthly billing</span>
                <span className="block text-xs text-muted-foreground">Enable when the agency sends a monthly CSV for Billing reconciliation.</span></span>
            </label>
            {(error?.field === "catchUp" || error?.field === "sendsBilling") && <p role="alert" className="text-xs text-destructive">{error.message}</p>}
          </fieldset>
        </div>
        <SheetFooter className="shrink-0 border-t p-4 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : agency ? "Save changes" : "Add agency"}</Button>
        </SheetFooter>
      </form>
    </SheetContent>
  </Sheet>;
}
