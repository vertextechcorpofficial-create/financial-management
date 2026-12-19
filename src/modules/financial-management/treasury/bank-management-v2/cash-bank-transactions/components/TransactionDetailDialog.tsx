"use client";

import { useState, type ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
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
import { formatCurrency } from "@/lib/utils";

import { TRANSACTION_KIND_LABELS, mappingTitle } from "../constants";
import { phtToday, toPhtDateString } from "../pht";
import type { TransactionRow } from "../types";
import { JournalEntryDialog } from "./JournalEntryDialog";
import { StatusBadge } from "./StatusBadge";

type Props = {
  row: TransactionRow | null;
  /** Keys the settlement posting still needs; empty when leg 2 can post. */
  mappingMissing: string[];
  isSaving: boolean;
  onOpenChange: (open: boolean) => void;
  onSettle: (row: TransactionRow) => void;
  onCancelMemo: (row: TransactionRow) => void;
  /** Posts the entry this row is missing; the module refreshes the open row from the result. */
  onPost: (row: TransactionRow) => void;
};

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words">{children}</dd>
    </div>
  );
}

/** The journal number is the only route from a bank row to the ledger, so it opens the entry. */
function JournalLink({ jeNo, onOpen }: { jeNo: string; onOpen: (jeNo: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(jeNo)}
      aria-label={`Open journal entry ${jeNo}`}
      className="rounded font-mono text-xs underline decoration-dotted underline-offset-2 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {jeNo}
    </button>
  );
}

/** Shared by the register and the transfers-in-clearing tab: both render TransactionRow. */
export function TransactionDetailDialog({
  row,
  mappingMissing,
  isSaving,
  onOpenChange,
  onSettle,
  onCancelMemo,
  onPost,
}: Props) {
  const [journalNo, setJournalNo] = useState<string | null>(null);
  const isTransfer = row?.kind === "TRANSFER";
  const isGatewayPayout = row?.kind === "GATEWAY_PAYOUT";
  const blocked = mappingMissing.length > 0;
  const postBlocked = Boolean(row && row.missingEntryKeys.length > 0);
  const canSettle = Boolean(
    row && isTransfer && row.status === "PENDING" && row.valueDate <= phtToday(),
  );
  const isMemo = row?.kind === "CREDIT" || row?.kind === "DEBIT" || row?.kind === "INTEREST";
  const canCancel = Boolean(row && isMemo && row.status === "POSTED");
  const net = row ? (row.direction === "IN" ? row.amount : row.amount + row.fee) : 0;

  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="w-[95vw] rounded-2xl p-0 sm:max-w-[720px]">
        {row ? (
          <div className="flex max-h-[85vh] flex-col overflow-hidden">
            <DialogHeader className="border-b px-6 py-4">
              <DialogTitle className="line-clamp-1">{row.refNo}</DialogTitle>
              <DialogDescription className="line-clamp-2 max-w-md">
                {TRANSACTION_KIND_LABELS[row.kind]} · {row.accountLabel}
              </DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
              <dl className="grid grid-cols-1 gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
                <Detail label="Status">
                  <StatusBadge status={row.status} />
                </Detail>
                <Detail label="Type">
                  <Badge variant="outline">{TRANSACTION_KIND_LABELS[row.kind]}</Badge>
                </Detail>
                <Detail label="Transaction date (PHT)">{toPhtDateString(row.date)}</Detail>
                <Detail label="Value date (PHT)">{toPhtDateString(row.valueDate)}</Detail>
                <Detail label="Bank account">{row.accountLabel}</Detail>
                {row.counterpartLabel ? (
                  <Detail label={isTransfer ? "Receiving account" : "Payee / customer"}>{row.counterpartLabel}</Detail>
                ) : null}
                <Detail label="Amount">
                  <span className="tabular-nums">{formatCurrency(row.amount)}</span>
                </Detail>
                <Detail label={isGatewayPayout ? "Gateway fee" : "Transfer fee"}>
                  <span className="tabular-nums">{row.fee ? formatCurrency(row.fee) : "—"}</span>
                </Detail>
                <Detail label={row.direction === "IN" ? "Addition to the account" : "Deduction from the account"}>
                  <span className="tabular-nums font-medium">
                    {row.direction === "IN" ? "+" : "−"}
                    {formatCurrency(net)}
                  </span>
                </Detail>
                {isTransfer ? (
                  <>
                    <Detail label="Leg 1 (sending account)">
                      {row.status === "PENDING" ? (
                        row.jeNo ? (
                          <span className="flex flex-wrap items-baseline gap-1">
                            Posted ·
                            <JournalLink jeNo={row.jeNo} onOpen={setJournalNo} />
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Not posted</span>
                        )
                      ) : row.jeNoLeg1 ? (
                        <span className="flex flex-wrap items-baseline gap-1">
                          Posted ·
                          <JournalLink jeNo={row.jeNoLeg1} onOpen={setJournalNo} />
                        </span>
                      ) : (
                        // Legacy rows recorded one entry id only; claiming a link we cannot resolve would be worse.
                        <span className="text-muted-foreground">Posted · entry number not recorded</span>
                      )}
                    </Detail>
                    <Detail label="Leg 2 (settlement)">
                      {row.status === "PENDING" ? (
                        <span className="text-muted-foreground">
                          Pending until <span className="tabular-nums">{toPhtDateString(row.valueDate)}</span>
                        </span>
                      ) : row.jeNo && row.jeNo !== row.jeNoLeg1 ? (
                        <span className="flex flex-wrap items-baseline gap-1">
                          Posted ·
                          <JournalLink jeNo={row.jeNo} onOpen={setJournalNo} />
                        </span>
                      ) : row.jeNo ? (
                        <span className="text-muted-foreground">Posted in the same entry as leg 1</span>
                      ) : (
                        <span className="text-muted-foreground">Not posted</span>
                      )}
                    </Detail>
                  </>
                ) : row.kind === "CREDIT" || row.kind === "DEBIT" || row.kind === "INTEREST" ? (
                  <Detail label="Journal entry">
                    {row.jeNo ? <JournalLink jeNo={row.jeNo} onOpen={setJournalNo} /> : <span className="text-muted-foreground">Not posted</span>}
                  </Detail>
                ) : (
                  <Detail label="Journal entry">
                    <span className="text-muted-foreground">Read-only bank receipt</span>
                  </Detail>
                )}
                <Detail label="Description">{row.description ?? "—"}</Detail>
              </dl>

              {isGatewayPayout ? (
                <div className="mt-6 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Covered gateway collections
                    </h3>
                    <Badge variant="outline" className="tabular-nums text-[11px]">
                      {row.payoutItems?.length ?? 0}
                    </Badge>
                  </div>
                  {row.payoutItems && row.payoutItems.length > 0 ? (
                    <ul className="divide-y divide-border rounded-lg border border-border/60">
                      {row.payoutItems.map((item) => (
                        <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                          <span className="min-w-0 truncate" title={item.reference ?? undefined}>
                            {item.reference ?? "Collection payment"}
                          </span>
                          <span className="shrink-0 tabular-nums">{formatCurrency(item.grossAmount)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">No covered collection lines were recorded.</p>
                  )}
                </div>
              ) : null}
            </div>

            <DialogFooter className="border-t bg-muted/20 px-6 py-4">
              {canCancel ? (
                <Button type="button" variant="outline" disabled={isSaving} onClick={() => onCancelMemo(row)}>
                  Cancel memo
                </Button>
              ) : null}
              {row.canPost ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving || postBlocked}
                  title={postBlocked ? mappingTitle(row.missingEntryKeys) : "Posts the journal entry this transaction is missing."}
                  onClick={() => onPost(row)}
                >
                  Post entry
                </Button>
              ) : null}
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Close
                </Button>
              </DialogClose>
              {canSettle ? (
                <Button
                  type="button"
                  disabled={isSaving || blocked}
                  title={
                    blocked
                      ? "Ask accounting to set up the clearing account for money in transit."
                      : undefined
                  }
                  onClick={() => onSettle(row)}
                >
                  Settle leg 2
                </Button>
              ) : null}
            </DialogFooter>
          </div>
        ) : null}
      </DialogContent>

      <JournalEntryDialog
        jeNo={journalNo}
        onOpenChange={(open) => {
          if (!open) setJournalNo(null);
        }}
      />
    </Dialog>
  );
}
