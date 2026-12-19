"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle,
  Clock,
  CreditCard,
  FileText,
  History,
  Layers,
  Loader2,
  Printer,
  Receipt,
  ShieldAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export type MemoRecord = {
  id: number;
  memo_no: string;
  memo_type: "credit" | "debit";
  customer_id: number;
  customer_name: string;
  customer_code: string;
  invoice_id: number | null;
  invoice_no: string | null;
  category: string;
  reason: string;
  amount_centavos: number;
  net_amount_centavos: number;
  vat_amount_centavos: number;
  revenue_account_code: string | null;
  due_date: string | null;
  status: "Pending Approval" | "Approved" | "Rejected";
  requires_finance_manager: number;
  created_at: string;
};

type HistoryRow = {
  id: number;
  action: string;
  remarks: string | null;
  template_code: string | null;
  acted_by: number;
  acted_at: string;
};

function formatPhp(centavos: number) {
  return (centavos / 100).toLocaleString("en-PH", {
    style: "currency",
    currency: "PHP",
  });
}

function DetailItem({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">
        {label}
      </p>
      <div className="text-sm font-bold leading-tight text-foreground">
        {value}
      </div>
    </div>
  );
}

export function MemoDetailDrawer({
  memo,
  onClose,
}: {
  memo: MemoRecord;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [printing, setPrinting] = useState(false);

  const loadHistory = (memoId: number) => {
    setLoadingHistory(true);
    fetch(
      `/api/fm/collection-and-receivables/credit-and-debit-memo/history?memoId=${memoId}`,
    )
      .then((r) => r.json())
      .then((json) => {
        if (Array.isArray(json.data)) setHistory(json.data);
      })
      .catch(() => {})
      .finally(() => setLoadingHistory(false));
  };

  useEffect(() => {
    let active = true;
    fetch(
      `/api/fm/collection-and-receivables/credit-and-debit-memo/history?memoId=${memo.id}`,
    )
      .then((r) => r.json())
      .then((json) => {
        if (active && Array.isArray(json.data)) setHistory(json.data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [memo.id]);

  async function handlePrint() {
    const templateCode = memo.memo_type === "credit" ? "TPL-CM" : "TPL-DMM";
    setPrinting(true);
    try {
      await fetch(
        "/api/fm/collection-and-receivables/credit-and-debit-memo/log-print",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ memoId: memo.id, templateCode }),
        },
      );
      loadHistory(memo.id);
      window.print();
    } finally {
      setPrinting(false);
    }
  }

  const isCredit = memo.memo_type === "credit";

  return (
    <Dialog open={true} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="w-[95vw] sm:max-w-4xl overflow-hidden rounded-[2rem] border-none p-0 shadow-2xl"
      >
        <div
          className={cn(
            "relative p-8 text-white",
            isCredit
              ? "bg-gradient-to-br from-blue-600 to-indigo-700"
              : "bg-gradient-to-br from-rose-600 to-red-700",
          )}
        >
          <DialogHeader>
            <div className="mb-1 flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-card/20 backdrop-blur-md">
                <FileText className="h-6 w-6 text-white" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <DialogTitle className="text-2xl font-black tracking-tight text-white">
                    Memo Details
                  </DialogTitle>
                  <Badge className="border-none bg-white/20 px-2.5 text-[9px] font-black uppercase tracking-widest text-white">
                    {isCredit ? "Credit Memo" : "Debit Memo"}
                  </Badge>
                  {memo.requires_finance_manager === 1 ? (
                    <Badge className="border-none bg-amber-400/90 px-2.5 text-[9px] font-black uppercase tracking-widest text-slate-950">
                      Finance Manager Required
                    </Badge>
                  ) : null}
                </div>
                <DialogDescription className="mt-0.5 text-xs font-bold uppercase tracking-widest text-white/80">
                  Transaction Information &amp; Audit Trail
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>
          <div className="pointer-events-none absolute right-0 top-0 p-8 opacity-10">
            <CheckCircle className="h-32 w-32" />
          </div>
        </div>

        <div className="max-h-[70vh] space-y-6 overflow-y-auto bg-muted/50 p-8">
          {/* 4 Summary Cards */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="space-y-2 rounded-3xl border border-border/60 bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 text-blue-600">
                <Receipt className="h-4 w-4 shrink-0" />
                <span className="text-[10px] font-black uppercase tracking-widest">
                  Memo Number
                </span>
              </div>
              <p className="truncate text-lg font-black tracking-tight text-foreground">
                {memo.memo_no}
              </p>
            </div>

            <div className="space-y-2 rounded-3xl border border-border/60 bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 text-indigo-600">
                <CreditCard className="h-4 w-4 shrink-0" />
                <span className="text-[10px] font-black uppercase tracking-widest">
                  Total Value
                </span>
              </div>
              <p className="text-xl font-black tabular-nums text-foreground">
                {formatPhp(memo.amount_centavos)}
              </p>
            </div>

            <div className="space-y-2 rounded-3xl border border-border/60 bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 text-blue-600">
                <Layers className="h-4 w-4 shrink-0" />
                <span className="text-[10px] font-black uppercase tracking-widest">
                  Net / Output VAT
                </span>
              </div>
              <p className="text-sm font-black tabular-nums text-foreground">
                {formatPhp(memo.net_amount_centavos)}
              </p>
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                VAT: {formatPhp(memo.vat_amount_centavos)}
              </p>
            </div>

            <div className="space-y-2 rounded-3xl border border-border/60 bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 text-amber-600">
                <Clock className="h-4 w-4 shrink-0" />
                <span className="text-[10px] font-black uppercase tracking-widest">
                  Current Status
                </span>
              </div>
              <div>
                <Badge
                  className={cn(
                    "border-none px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest shadow-xs",
                    memo.status === "Approved"
                      ? "bg-green-500/15 text-green-700 dark:text-green-300"
                      : memo.status === "Rejected"
                        ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                  )}
                >
                  {memo.status}
                </Badge>
              </div>
            </div>
          </div>

          {/* Transaction Details */}
          <div className="overflow-hidden rounded-[2rem] border border-border/60 bg-card shadow-sm">
            <div className="border-b border-border bg-muted px-6 py-4">
              <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground">
                Transaction Details
              </h3>
            </div>
            <div className="grid grid-cols-1 gap-6 p-7 md:grid-cols-2">
              <div className="space-y-4">
                <DetailItem label="Customer" value={memo.customer_name} />
                <DetailItem
                  label="Customer Code"
                  value={memo.customer_code || "—"}
                />
                <DetailItem
                  label="Memo Type"
                  value={isCredit ? "Credit Memo" : "Debit Memo"}
                />
                <DetailItem label="Category" value={memo.category} />
              </div>
              <div className="space-y-4">
                <DetailItem
                  label="Related Invoice"
                  value={memo.invoice_no || "Unlinked / Account Memo"}
                />
                <DetailItem
                  label="GL Account Code"
                  value={
                    memo.revenue_account_code
                      ? `Account ${memo.revenue_account_code}`
                      : "—"
                  }
                />
                {memo.due_date ? (
                  <DetailItem label="Due Date" value={memo.due_date} />
                ) : null}
                <DetailItem
                  label="Date Created"
                  value={new Date(memo.created_at).toLocaleString()}
                />
                <DetailItem
                  label="Reason / Remarks"
                  value={memo.reason || "No reason provided"}
                />
              </div>
            </div>
          </div>

          {/* Audit History */}
          <div className="overflow-hidden rounded-[2rem] border border-border/60 bg-card shadow-sm">
            <div className="flex items-center justify-between border-b border-border bg-muted px-6 py-4">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-blue-600" />
                <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground">
                  Audit History
                </h3>
              </div>
              {memo.requires_finance_manager === 1 ? (
                <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-amber-600">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  <span>Threshold &gt; ₱50,000</span>
                </div>
              ) : null}
            </div>
            <div className="divide-y divide-border p-6">
              {loadingHistory ? (
                <div className="flex items-center gap-2 py-4 text-xs font-bold text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                  Loading audit history...
                </div>
              ) : history.length === 0 ? (
                <p className="py-2 text-xs font-medium text-muted-foreground">
                  No history entries recorded yet.
                </p>
              ) : (
                history.map((h) => (
                  <div
                    key={h.id}
                    className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant="outline"
                          className="text-[9px] font-black uppercase tracking-widest"
                        >
                          {h.action}
                        </Badge>
                        {h.template_code ? (
                          <Badge className="border-none bg-blue-500/15 text-[9px] font-black uppercase tracking-widest text-blue-700 dark:text-blue-300">
                            {h.template_code}
                          </Badge>
                        ) : null}
                      </div>
                      <span className="text-[11px] font-bold text-muted-foreground">
                        {new Date(h.acted_at).toLocaleString()}
                      </span>
                    </div>
                    {h.remarks ? (
                      <p className="text-xs font-medium text-muted-foreground">
                        {h.remarks}
                      </p>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="flex items-center justify-end gap-3 border-t border-border bg-card p-6">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            className="rounded-xl font-bold text-muted-foreground hover:text-foreground"
          >
            Close
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handlePrint}
            disabled={printing}
            className="rounded-xl border-border font-bold text-foreground shadow-sm"
          >
            {printing ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Printer className="mr-2 h-4 w-4" />
            )}
            {printing
              ? "Preparing..."
              : `Print (${isCredit ? "TPL-CM" : "TPL-DMM"})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
