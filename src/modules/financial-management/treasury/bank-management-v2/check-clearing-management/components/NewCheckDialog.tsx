"use client";

import { useState, useEffect } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** Payable control accounts a check can credit; the label carries the code and the ledger name. */
const PAYABLE_OPTIONS = [
  { value: "AP_CONTROL", label: "AP-CTL · Accounts payable" },
  { value: "NTP_CONTROL", label: "NTP-CTL · Negotiable instrument control" },
];
import { Textarea } from "@/components/ui/textarea";

import { phtDate } from "../pht";
import { DateField } from "./DateField";
import { OptionCombobox } from "./OptionCombobox";
import { PartyPicker } from "./PartyPicker";
import { fetchNextCheckNo } from "../providers/checksApi";
import type { IssueCheckPayload, ReceiveCheckPayload, DraweeBank, NextCheckNo } from "../providers/checksApi";
import { fetchDraweeBanks } from "../providers/checksApi";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: { bankId: number; label: string; bankName?: string; accountNumber?: string | null }[];
  isSaving: boolean;
  onIssue: (payload: IssueCheckPayload) => Promise<unknown>;
  onReceive: (payload: ReceiveCheckPayload) => Promise<unknown>;
};

const emptyIssue = { bankAccountId: "", checkNo: "", checkDate: phtDate(), amount: "", payee: "", remarks: "", controlKey: "AP_CONTROL" };
const emptyReceive = { bankAccountId: "", checkNo: "", checkDate: phtDate(), amount: "", draweeBank: "", payor: "", remarks: "" };

/** FSD 1.4 — issue a check from the active checkbook, or record one received. */
export function NewCheckDialog({ open, onOpenChange, accounts, isSaving, onIssue, onReceive }: Props) {
  const [tab, setTab] = useState("issue");
  const [issue, setIssue] = useState(emptyIssue);
  const [receive, setReceive] = useState(emptyReceive);
  const [touched, setTouched] = useState(false);
  // The drawee bank is a registry lookup, not free text: three spellings of one bank
  // break the duplicate-number check that is keyed on drawee + number.
  const [banks, setBanks] = useState<DraweeBank[] | null>(null);
  const [banksError, setBanksError] = useState(false);
  // The series leaf shown as the suggestion, tagged with the account it belongs to so a stale
  // answer for a previously picked account can never be displayed or saved.
  const [seriesHint, setSeriesHint] = useState<{ accountId: number; hint: NextCheckNo | null } | null>(null);
  // The registry holds the same bank name more than once (two MayBank rows, for instance), and a
  // duplicate option value collides as a React key and prints the bank twice in the list.
  const bankOptions = Array.from(
    new Map((banks ?? []).map((bank) => [bank.name.trim().toLowerCase(), { value: bank.name, label: bank.name }])).values(),
  ).sort((a, b) => a.label.localeCompare(b.label, "en-PH"));

  useEffect(() => {
    if (!open || banks) return;
    let cancelled = false;
    void fetchDraweeBanks()
      .then((rows) => {
        if (!cancelled) setBanks(rows);
      })
      .catch(() => {
        if (!cancelled) {
          setBanks([]);
          setBanksError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, banks]);

  useEffect(() => {
    if (!open || tab !== "issue" || !issue.bankAccountId) return;
    const accountId = Number(issue.bankAccountId);
    let cancelled = false;
    void fetchNextCheckNo(accountId)
      .then((hint) => {
        if (cancelled) return;
        setSeriesHint({ accountId, hint });
        // Prefill only while this account is still picked; the field stays editable. An account with
        // no free leaf clears the number, because a number from the previous account cannot be valid here.
        setIssue((prev) =>
          prev.bankAccountId === String(accountId) ? { ...prev, checkNo: hint ? hint.checkNo : "" } : prev,
        );
      })
      .catch(() => {
        if (!cancelled) setSeriesHint({ accountId, hint: null });
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, issue.bankAccountId]);

  function handleOpenChange(next: boolean) {
    if (!next) {
      setIssue(emptyIssue);
      setReceive(emptyReceive);
      setTouched(false);
    }
    onOpenChange(next);
  }

  const today = phtDate();
  const nextNo = open && tab === "issue" && seriesHint?.accountId === Number(issue.bankAccountId) ? seriesHint.hint : null;
  const issueErrors = {
    bankAccountId: issue.bankAccountId ? "" : "Choose the account the check is drawn on.",
    checkDate: issue.checkDate ? "" : "Pick the check date.",
    amount: Number(issue.amount) > 0 ? "" : "Enter an amount greater than zero.",
    payee: issue.payee.trim() ? "" : "Pick the supplier that gets the check.",
  };
  const receiveErrors = {
    bankAccountId: receive.bankAccountId ? "" : "Choose the deposit account.",
    checkNo: receive.checkNo.trim() ? "" : "Enter the check number.",
    checkDate: receive.checkDate ? "" : "Pick the check date.",
    amount: Number(receive.amount) > 0 ? "" : "Enter an amount greater than zero.",
    draweeBank: receive.draweeBank.trim() ? "" : "Enter the drawee bank.",
    payor: receive.payor.trim() ? "" : "Pick the customer that issued the check.",
  };

  const issueBlocked = Object.values(issueErrors).some(Boolean);
  const receiveBlocked = Object.values(receiveErrors).some(Boolean);

  async function submitIssue(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (Object.values(issueErrors).some(Boolean)) return;
    const saved = await onIssue({
      bankAccountId: Number(issue.bankAccountId),
      checkDate: issue.checkDate,
      amount: Number(issue.amount),
      payee: issue.payee.trim(),
      remarks: issue.remarks.trim() || null,
      controlKey: issue.controlKey === "NTP_CONTROL" ? "NTP_CONTROL" : "AP_CONTROL",
      checkNo: issue.checkNo.trim() || null,
    });
    if (saved) onOpenChange(false);
  }

  async function submitReceive(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (Object.values(receiveErrors).some(Boolean)) return;
    const saved = await onReceive({
      bankAccountId: Number(receive.bankAccountId),
      checkNo: receive.checkNo.trim(),
      checkDate: receive.checkDate,
      amount: Number(receive.amount),
      draweeBank: receive.draweeBank.trim() || null,
      payor: receive.payor.trim() || null,
      remarks: receive.remarks.trim() || null,
    });
    if (saved) onOpenChange(false);
  }

  // QA standard: the account number identifies the account, the bank name sits under it.
  const accountOptions = accounts.map((account) => ({
    value: String(account.bankId),
    label: account.accountNumber ?? account.bankName ?? account.label,
    description: account.accountNumber ? (account.bankName ?? undefined) : undefined,
  // Typing a bank name has to find its accounts too, not only typing the number.
  searchText: [account.accountNumber, account.bankName, account.label].filter(Boolean).join(" "),
  }));

  const accountSelect = (
    value: string,
    onChange: (next: string) => void,
    id: string,
    label: string,
    error?: string,
  ) => (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {label} <span className="text-destructive">*</span>
      </Label>
      <OptionCombobox
        id={id}
        options={accountOptions}
        value={value}
        onChange={onChange}
        placeholder="Select account"
        searchPlaceholder="Search accounts"
        emptyLabel="No account matches that search."
      />
      {touched && error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent showCloseButton={false} className="w-[95vw] sm:max-w-[600px] p-0 rounded-2xl">
        <div className="flex max-h-[85vh] flex-col overflow-hidden">
          <DialogHeader className="border-b px-6 py-4">
            <DialogTitle>Add a check</DialogTitle>
            <DialogDescription className="line-clamp-2 max-w-md">
              Issue a check from the active checkbook series, or record a customer check received.
            </DialogDescription>
          </DialogHeader>

          <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 overflow-hidden">
            <div className="px-6 pt-4">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="issue" className="min-h-11 md:min-h-0">Issue a check</TabsTrigger>
                <TabsTrigger value="receive" className="min-h-11 md:min-h-0">Record received</TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value="issue" className="mt-0 min-h-0 flex-1 overflow-y-auto px-6 py-4">
              <form id="issue-check-form" onSubmit={submitIssue} className="space-y-4">
                {accountSelect(issue.bankAccountId, (next) => setIssue({ ...issue, bankAccountId: next }), "issue-account", "Account drawn on", issueErrors.bankAccountId)}
                <div className="space-y-1.5">
                  <Label htmlFor="issue-check-no">Check no.</Label>
                  <Input
                    id="issue-check-no"
                    value={issue.checkNo}
                    maxLength={40}
                    className="font-mono"
                    placeholder={nextNo ? nextNo.checkNo : "Allocated when saved"}
                    onChange={(event) => setIssue({ ...issue, checkNo: event.target.value })}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {nextNo?.series
                      ? `Next free number in series ${nextNo.series}. Editable.`
                      : issue.bankAccountId
                        ? "No active series has a free number — this check cannot be issued until one is registered."
                        : "Pick the account to load its next number."}
                  </p>
                </div>
                <div className="grid items-start gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="issue-date">
                      Check date <span className="text-destructive">*</span>
                    </Label>
                    <DateField
                      id="issue-date"
                      inDialog
                      value={issue.checkDate}
                      onChange={(value) => setIssue({ ...issue, checkDate: value })}
                    />
                    {touched && issueErrors.checkDate && (
                      <p className="text-xs text-destructive">{issueErrors.checkDate}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="issue-amount">
                      Amount <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="issue-amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={issue.amount}
                      onChange={(event) => setIssue({ ...issue, amount: event.target.value })}
                    />
                    {touched && issueErrors.amount && <p className="text-xs text-destructive">{issueErrors.amount}</p>}
                  </div>
                </div>
                <PartyPicker
                  id="issue-payee"
                  kind="supplier"
                  label="Payee"
                  required
                  value={issue.payee}
                  onChange={(name) => setIssue({ ...issue, payee: name })}
                  error={touched ? issueErrors.payee : ""}
                />
                <div className="grid items-start gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="issue-payable">
                      Payable account <span className="text-destructive">*</span>
                    </Label>
                    <Select
                      value={issue.controlKey}
                      onValueChange={(next) => setIssue({ ...issue, controlKey: next })}
                    >
                      <SelectTrigger id="issue-payable" className="w-full min-w-0">
                        {/* The primitive forces the value slot to `flex`, which kills the ellipsis, so the
                            text is wrapped in its own block span instead of relying on the slot. */}
                        <SelectValue className="min-w-0 text-left">
                          <span className="block w-full truncate">
                            {PAYABLE_OPTIONS.find((option) => option.value === issue.controlKey)?.label ?? "Pick the payable account"}
                          </span>
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent className="max-h-60">
                        {PAYABLE_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">Where the credit side of E09 lands.</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="issue-remarks">Remarks</Label>
                    <Textarea
                      id="issue-remarks"
                      rows={3}
                      maxLength={500}
                      className="min-h-[100px] resize-none"
                      value={issue.remarks}
                      onChange={(event) => setIssue({ ...issue, remarks: event.target.value })}
                    />
                  </div>
                </div>
              </form>
            </TabsContent>

            <TabsContent value="receive" className="mt-0 min-h-0 flex-1 overflow-y-auto px-6 py-4">
              <form id="receive-check-form" onSubmit={submitReceive} className="space-y-4">
                {accountSelect(receive.bankAccountId, (next) => setReceive({ ...receive, bankAccountId: next }), "receive-account", "Deposit account", receiveErrors.bankAccountId)}
                <div className="grid items-start gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="receive-no">
                      Check number <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="receive-no"
                      value={receive.checkNo}
                      maxLength={40}
                      onChange={(event) => setReceive({ ...receive, checkNo: event.target.value })}
                    />
                    {touched && receiveErrors.checkNo && (
                      <p className="text-xs text-destructive">{receiveErrors.checkNo}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="receive-bank">
                      Drawee bank <span className="text-destructive">*</span>
                    </Label>
                    <OptionCombobox
                      value={receive.draweeBank}
                      onChange={(value) => setReceive({ ...receive, draweeBank: value })}
                      placeholder="Choose the bank that issued it"
                      searchPlaceholder="Search banks"
                      emptyLabel={banksError ? "The bank list could not be read." : "No bank matches."}
                      options={bankOptions}
                      allowCustom
                    />
                    {touched && receiveErrors.draweeBank && (
                      <p className="text-xs text-destructive">{receiveErrors.draweeBank}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="receive-date">
                      Check date <span className="text-destructive">*</span>
                    </Label>
                    {receive.checkDate > today && (
                      <p className="text-xs text-muted-foreground">Future-dated — stored as a PDC.</p>
                    )}
                    <DateField
                      id="receive-date"
                      inDialog
                      value={receive.checkDate}
                      onChange={(value) => setReceive({ ...receive, checkDate: value })}
                    />
                    {touched && receiveErrors.checkDate && (
                      <p className="text-xs text-destructive">{receiveErrors.checkDate}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="receive-amount">
                      Amount <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="receive-amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={receive.amount}
                      onChange={(event) => setReceive({ ...receive, amount: event.target.value })}
                    />
                    {touched && receiveErrors.amount && (
                      <p className="text-xs text-destructive">{receiveErrors.amount}</p>
                    )}
                  </div>
                </div>
                <PartyPicker
                  id="receive-payor"
                  kind="customer"
                  label="Payor"
                  required
                  value={receive.payor}
                  onChange={(name) => setReceive({ ...receive, payor: name })}
                  error={touched ? receiveErrors.payor : ""}
                />
                <div className="space-y-2">
                  <Label htmlFor="receive-remarks">Remarks</Label>
                  <Textarea
                    id="receive-remarks"
                    rows={3}
                    maxLength={500}
                    className="min-h-[100px] resize-none"
                    value={receive.remarks}
                    onChange={(event) => setReceive({ ...receive, remarks: event.target.value })}
                  />
                </div>
              </form>
            </TabsContent>
          </Tabs>

          <DialogFooter className="border-t bg-muted/20 px-6 py-4">
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={isSaving}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" form={tab === "issue" ? "issue-check-form" : "receive-check-form"} disabled={isSaving || accounts.length === 0 || (tab === "issue" ? issueBlocked : receiveBlocked)}>
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {tab === "issue" ? "Issue check" : "Record check"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
