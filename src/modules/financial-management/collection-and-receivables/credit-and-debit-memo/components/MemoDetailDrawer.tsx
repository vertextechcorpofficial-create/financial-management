"use client";

import React, { useEffect, useState } from "react";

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

export function MemoDetailDrawer({
  memo,
  onClose,
}: {
  memo: MemoRecord;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(
      `/api/fm/collection-and-receivables/credit-and-debit-memo/history?memoId=${memo.id}`,
    )
      .then((r) => r.json())
      .then((json) => {
        if (active && Array.isArray(json.data)) setHistory(json.data);
      })
      .catch(() => {});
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
      window.print();
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div className="flex h-full w-full max-w-md flex-col border-l bg-background p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between border-b pb-3">
          <div>
            <div className="text-xs uppercase text-muted-foreground">
              {memo.memo_type === "credit" ? "Credit Memo" : "Debit Memo"}
            </div>
            <h2 className="text-lg font-semibold">{memo.memo_no}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
          >
            Close
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto text-sm">
          <div className="grid grid-cols-2 gap-3 rounded-md border p-3">
            <div>
              <div className="text-xs text-muted-foreground">Status</div>
              <div className="font-medium">{memo.status}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Account</div>
              <div className="font-medium">{memo.revenue_account_code || "—"}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Customer</div>
              <div className="font-medium">{memo.customer_name}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Related Invoice</div>
              <div className="font-medium">{memo.invoice_no || "—"}</div>
            </div>
          </div>

          <div className="space-y-1 rounded-md border p-3">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Net Amount</span>
              <span>{formatPhp(memo.net_amount_centavos)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Output VAT (12%)</span>
              <span>{formatPhp(memo.vat_amount_centavos)}</span>
            </div>
            <div className="flex justify-between border-t pt-1 font-semibold">
              <span>Total (VAT-inclusive)</span>
              <span>{formatPhp(memo.amount_centavos)}</span>
            </div>
          </div>

          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              Category &amp; Reason
            </div>
            <div className="rounded-md border p-3">
              <div className="font-medium">{memo.category}</div>
              <p className="mt-1 text-xs text-muted-foreground">{memo.reason}</p>
            </div>
          </div>

          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              Audit History
            </div>
            <div className="space-y-2">
              {history.length === 0 ? (
                <p className="text-xs text-muted-foreground">No history entries yet.</p>
              ) : (
                history.map((h) => (
                  <div key={h.id} className="rounded-md border px-3 py-2 text-xs">
                    <div className="flex justify-between font-medium">
                      <span className="capitalize">{h.action}</span>
                      <span className="text-muted-foreground">
                        {new Date(h.acted_at).toLocaleString()}
                      </span>
                    </div>
                    {h.remarks ? (
                      <div className="mt-0.5 text-muted-foreground">{h.remarks}</div>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 flex justify-end gap-2 border-t pt-3">
          <button
            type="button"
            onClick={handlePrint}
            disabled={printing}
            className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50"
          >
            {printing
              ? "Preparing..."
              : `Print (${memo.memo_type === "credit" ? "TPL-CM" : "TPL-DMM"})`}
          </button>
        </div>
      </div>
    </div>
  );
}
