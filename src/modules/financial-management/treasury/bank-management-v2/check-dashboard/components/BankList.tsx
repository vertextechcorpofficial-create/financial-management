"use client";

import { cn, formatCurrency, formatNumber } from "@/lib/utils";

import type { BankRow } from "../types";

/**
 * The bank breakdown as a ranked list rather than another chart: one bar per account,
 * length from its share of the period's checks, with the mean clearing time printed.
 * Rows are buttons, so the table below can be narrowed to one account.
 */
export function BankList({
  banks,
  selected,
  onSelect,
}: {
  banks: BankRow[];
  selected?: number;
  onSelect: (bankAccountId: number) => void;
}) {
  const max = banks.reduce((value, bank) => Math.max(value, bank.count), 0);

  return (
    <ul className="space-y-1">
      {banks.slice(0, 7).map((bank) => {
        const active = selected !== undefined && bank.bankAccountId > 0 && selected === bank.bankAccountId;
        const width = max > 0 ? Math.max(4, Math.round((bank.count / max) * 100)) : 0;
        return (
          <li key={`${bank.bankAccountId}:${bank.label}`}>
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(bank.bankAccountId)}
              title={`Show ${bank.bankName ?? bank.label} checks in the table`}
              className={cn(
                "w-full rounded-md px-1.5 py-1.5 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active && "bg-muted",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium">{bank.bankName ?? bank.label}</div>
                  {bank.accountNumber ? (
                    <div className="truncate text-[11px] tabular-nums text-muted-foreground">{bank.accountNumber}</div>
                  ) : null}
                </div>
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {formatNumber(bank.count)} · {bank.averageDays === null ? "—" : `${bank.averageDays} d`}
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-primary/70" style={{ width: `${width}%` }} />
              </div>
              <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">{formatCurrency(bank.value)}</p>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
