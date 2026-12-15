"use client";

import { X } from "lucide-react";

import { Button } from "@/components/ui/button";

import { OptionCombobox } from "../../check-clearing-management/components/OptionCombobox";
import { statusLabel } from "../constants";
import { DateField } from "./DateField";

function Band({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <label
        htmlFor={htmlFor}
        className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {label}
      </label>
      {children}
    </div>
  );
}

/**
 * The one place a filter is set, inside the table's own card the way every module in this
 * group does it. The charts and the table are read with these values, so clicking a slice,
 * a month or a bank writes here instead of into a chart-local drill; that is what keeps
 * the screen from showing two periods at once.
 */
export function FilterBand({
  from,
  to,
  bankId,
  status,
  check,
  banks,
  statuses,
  onFromChange,
  onToChange,
  onBankChange,
  onStatusChange,
  onClearCheck,
  onClear,
  isFiltered,
}: {
  from: string;
  to: string;
  bankId: string;
  status: string;
  /** A single check picked from the scatter chart; "" when none. */
  check: string;
  banks: { id: number; label: string; description: string | null; searchText: string }[];
  statuses: string[];
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
  onBankChange: (value: string) => void;
  onStatusChange: (value: string) => void;
  onClearCheck: () => void;
  onClear: () => void;
  isFiltered: boolean;
}) {
  const bankOptions = banks.map((bank) => ({
    value: String(bank.id),
    label: bank.label,
    description: bank.description ?? undefined,
    searchText: bank.searchText,
  }));
  const statusOptions = statuses.map((value) => ({ value, label: statusLabel(value) }));

  return (
    <div aria-label="Check dashboard filters" className="border-b border-border/50 px-4 py-3">
      <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4 xl:grid-cols-6">
        <Band label="From" htmlFor="check-dashboard-from">
          <DateField
            id="check-dashboard-from"
            value={from}
            onChange={onFromChange}
            maxDate={to || undefined}
            className="h-9 w-full text-xs"
          />
        </Band>
        <Band label="To" htmlFor="check-dashboard-to">
          <DateField
            id="check-dashboard-to"
            value={to}
            onChange={onToChange}
            minDate={from || undefined}
            className="h-9 w-full text-xs"
          />
        </Band>
        <Band label="Bank account">
          <OptionCombobox
            options={bankOptions}
            value={bankId}
            onChange={onBankChange}
            placeholder="All bank accounts"
            searchPlaceholder="Search an account or bank"
            emptyLabel="No matching account."
            className="h-9 w-full justify-between text-xs font-normal"
            aria-label="Bank account"
          />
        </Band>
        <Band label="Status">
          <OptionCombobox
            options={statusOptions}
            value={status}
            onChange={onStatusChange}
            placeholder="All statuses"
            searchPlaceholder="Search a status"
            emptyLabel="No matching status."
            className="h-9 w-full justify-between text-xs font-normal"
            aria-label="Status"
          />
        </Band>
        {isFiltered ? (
          <div className="flex items-end">
            <Button variant="outline" size="sm" className="h-9 w-full gap-1 text-xs" onClick={onClear}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </Button>
          </div>
        ) : null}
        {check ? (
          <div className="flex items-end">
            <span className="inline-flex h-9 w-full items-center justify-center gap-1 rounded-md border border-border bg-muted/40 px-2 text-xs">
              Check {check}
              <button
                type="button"
                onClick={onClearCheck}
                className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                aria-label={`Stop filtering on check ${check}`}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
