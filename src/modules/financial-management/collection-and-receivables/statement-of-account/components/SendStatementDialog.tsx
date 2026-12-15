"use client";

import * as React from "react";
import { Loader2, Mail, Send, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type {
  BulkCandidate,
  SendBulkStatementPayload,
  SendStatementPayload,
  StatementOfAccountData,
  StatementSendChannel,
} from "../types";
import { formatDateMMDDYYYY, formatPeso } from "../utils/formatters";

interface SendStatementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  statement: StatementOfAccountData;
  bulkCandidates: BulkCandidate[];
  bulkLoading: boolean;
  onLoadBulkCandidates: () => Promise<void>;
  sending: boolean;
  onSendSingle: (payload: SendStatementPayload) => Promise<boolean>;
  onSendBulk: (payload: SendBulkStatementPayload) => Promise<boolean>;
}

export function SendStatementDialog({
  open,
  onOpenChange,
  statement,
  bulkCandidates,
  bulkLoading,
  onLoadBulkCandidates,
  sending,
  onSendSingle,
  onSendBulk,
}: SendStatementDialogProps) {
  const [tab, setTab] = React.useState<"single" | "bulk">("single");

  // Single customer form
  const [channel, setChannel] = React.useState<StatementSendChannel>("Email");
  const [to, setTo] = React.useState<string>("");
  const [cc, setCc] = React.useState<string>("");
  const [subject, setSubject] = React.useState<string>("");
  const [message, setMessage] = React.useState<string>("");

  // Bulk send form
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulkSubject, setBulkSubject] = React.useState<string>("");
  const [bulkMessage, setBulkMessage] = React.useState<string>("");

  React.useEffect(() => {
    if (!open) return;
    const asOfFormatted = formatDateMMDDYYYY(statement.asOf);
    setChannel("Email");
    setTo(statement.customer.email || "");
    setCc("");
    setSubject(
      `Statement of Account — ${statement.customer.name} (As of ${asOfFormatted})`,
    );
    setMessage(
      `Dear ${statement.customer.name},\n\nPlease find attached your Statement of Account as of ${asOfFormatted} with a net amount due of ${formatPeso(statement.summary.netAmountDue)}.\n\nPlease settle on or before the due dates. Kindly disregard this statement if payment has already been made.`,
    );

    setBulkSubject(`Statement of Account (As of ${asOfFormatted})`);
    setBulkMessage(
      `Dear Valued Customer,\n\nPlease find attached your latest Statement of Account as of ${asOfFormatted}.\n\nPlease settle on or before the due dates. Kindly disregard this statement if payment has already been made.`,
    );
  }, [open, statement]);

  React.useEffect(() => {
    if (open && tab === "bulk") {
      void onLoadBulkCandidates();
    }
  }, [open, tab, onLoadBulkCandidates]);

  React.useEffect(() => {
    if (bulkCandidates.length > 0) {
      setSelectedIds(bulkCandidates.map((c) => c.customerId));
    } else {
      setSelectedIds([]);
    }
  }, [bulkCandidates]);

  const allSelected =
    bulkCandidates.length > 0 && selectedIds.length === bulkCandidates.length;

  const toggleAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(bulkCandidates.map((c) => c.customerId));
    } else {
      setSelectedIds([]);
    }
  };

  const toggleCandidate = (id: string, checked: boolean) => {
    setSelectedIds((prev) =>
      checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id),
    );
  };

  const handleSubmitSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSendSingle({
      customerId: statement.customer.id,
      channel,
      to: to.trim(),
      cc: cc.trim(),
      subject: subject.trim(),
      message: message.trim(),
      asOf: statement.asOf,
    });
    if (ok) onOpenChange(false);
  };

  const handleSubmitBulk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) return;
    const ok = await onSendBulk({
      customerIds: selectedIds,
      subject: bulkSubject.trim(),
      message: bulkMessage.trim(),
    });
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Send Statement of Account</DialogTitle>
          <DialogDescription>
            Send to {statement.customer.name} or dispatch in bulk to customers
            with a balance due.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as "single" | "bulk")}
          className="w-full"
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="single" className="cursor-pointer gap-1.5">
              <Mail className="h-3.5 w-3.5" />
              Single customer
            </TabsTrigger>
            <TabsTrigger value="bulk" className="cursor-pointer gap-1.5">
              <Users className="h-3.5 w-3.5" />
              Send to multiple customers
            </TabsTrigger>
          </TabsList>

          {/* Single Customer Tab */}
          <TabsContent value="single" className="pt-3">
            <form onSubmit={handleSubmitSingle} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="send-channel" className="text-xs">
                    Delivery channel
                  </Label>
                  <Select
                    value={channel}
                    onValueChange={(v) => setChannel(v as StatementSendChannel)}
                  >
                    <SelectTrigger id="send-channel">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Email">Email</SelectItem>
                      <SelectItem value="Printed / courier">
                        Printed / courier
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="send-to" className="text-xs">
                    {channel === "Email" ? "Recipient email (To)" : "Recipient / attention"}
                  </Label>
                  <Input
                    id="send-to"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder={
                      channel === "Email"
                        ? "ap@customer.com"
                        : "Accounts Payable Dept."
                    }
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="send-cc" className="text-xs">
                    CC (optional)
                  </Label>
                  <Input
                    id="send-cc"
                    value={cc}
                    onChange={(e) => setCc(e.target.value)}
                    placeholder="billing@company.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="send-as-of" className="text-xs">
                    Statement as of
                  </Label>
                  <Input
                    id="send-as-of"
                    value={formatDateMMDDYYYY(statement.asOf)}
                    disabled
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="send-subject" className="text-xs">
                  Subject
                </Label>
                <Input
                  id="send-subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="send-message" className="text-xs">
                  Message
                </Label>
                <Textarea
                  id="send-message"
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  className="cursor-pointer"
                  onClick={() => onOpenChange(false)}
                  disabled={sending}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="cursor-pointer gap-1.5 bg-teal-600 text-white hover:bg-teal-700"
                  disabled={sending || !to.trim() || !subject.trim()}
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Send statement
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>

          {/* Bulk Send Tab */}
          <TabsContent value="bulk" className="pt-3">
            <form onSubmit={handleSubmitBulk} className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="bulk-select-all"
                      checked={allSelected}
                      onCheckedChange={(c) => toggleAll(Boolean(c))}
                      disabled={bulkLoading || bulkCandidates.length === 0}
                    />
                    <Label
                      htmlFor="bulk-select-all"
                      className="cursor-pointer text-xs font-medium"
                    >
                      Customers with balance due ({selectedIds.length} of{" "}
                      {bulkCandidates.length} selected)
                    </Label>
                  </div>
                  <Badge variant="secondary" className="text-[11px] tabular-nums">
                    Total:{" "}
                    {formatPeso(
                      bulkCandidates
                        .filter((c) => selectedIds.includes(c.customerId))
                        .reduce((sum, c) => sum + c.balanceDue, 0),
                    )}
                  </Badge>
                </div>

                <ScrollArea className="h-[180px] rounded-md border">
                  {bulkLoading ? (
                    <div className="flex h-full items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading customers with balance due...
                    </div>
                  ) : bulkCandidates.length === 0 ? (
                    <div className="flex h-full items-center justify-center p-6 text-xs text-muted-foreground">
                      No customers with an open balance due.
                    </div>
                  ) : (
                    <div className="divide-y divide-border/60">
                      {bulkCandidates.map((cand) => {
                        const checked = selectedIds.includes(cand.customerId);
                        return (
                          <label
                            key={cand.customerId}
                            className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 hover:bg-muted/40"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(c) =>
                                  toggleCandidate(cand.customerId, Boolean(c))
                                }
                              />
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium text-foreground">
                                  {cand.customerName}
                                </div>
                                <div className="truncate text-[11px] text-muted-foreground">
                                  {cand.customerId}
                                  {cand.email ? ` · ${cand.email}` : ""}
                                </div>
                              </div>
                            </div>
                            <span className="shrink-0 text-xs font-semibold tabular-nums">
                              {formatPeso(cand.balanceDue)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </ScrollArea>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="bulk-subject" className="text-xs">
                  Subject
                </Label>
                <Input
                  id="bulk-subject"
                  value={bulkSubject}
                  onChange={(e) => setBulkSubject(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="bulk-message" className="text-xs">
                  Message
                </Label>
                <Textarea
                  id="bulk-message"
                  rows={3}
                  value={bulkMessage}
                  onChange={(e) => setBulkMessage(e.target.value)}
                />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  className="cursor-pointer"
                  onClick={() => onOpenChange(false)}
                  disabled={sending}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="cursor-pointer gap-1.5 bg-teal-600 text-white hover:bg-teal-700"
                  disabled={
                    sending || selectedIds.length === 0 || !bulkSubject.trim()
                  }
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Send to {selectedIds.length} customer(s)
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
