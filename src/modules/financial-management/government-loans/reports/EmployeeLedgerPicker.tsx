"use client";

import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ListRowsSkeleton } from "../components/ui";

export type EmployeeOption = { id: number; name: string };
export type EmployeeOptions = { items: EmployeeOption[]; page: number; hasMore: boolean };

export function EmployeeLedgerPicker({
  id, selectedId, selectedName, options, loading, pending, error, query, page, emptyMessage,
  onQueryChange, onPageChange, onSelect, onClear, onRetry,
}: {
  id: string;
  selectedId?: string;
  selectedName?: string;
  options?: EmployeeOptions;
  loading: boolean;
  pending?: boolean;
  error?: string;
  query: string;
  page: number;
  emptyMessage?: string;
  onQueryChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onSelect: (option: EmployeeOption) => void;
  onClear: () => void;
  onRetry: () => void;
}) {
  const [open, setOpen] = useState(false);
  const label = selectedId
    ? selectedName ? `${selectedName} · ${selectedId}` : `Employee #${selectedId}`
    : "Select an employee";
  const showFooter = Boolean(selectedId) || page > 1 || Boolean(options?.hasMore);

  return <Popover open={open} onOpenChange={setOpen} modal>
    <PopoverTrigger asChild>
      <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open}
        className="w-full justify-between font-normal">
        <span className="min-w-0 truncate">{label}</span>
        <ChevronsUpDown className="shrink-0 text-muted-foreground" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] max-w-[90vw] p-0">
      <Command shouldFilter={false}>
        <CommandInput placeholder="Search by name or employee ID" value={query} maxLength={120}
          onValueChange={onQueryChange} />
        <CommandList>
          {loading && <ListRowsSkeleton rows={4} className="p-2" />}
          {error && <div role="alert" className="space-y-2 p-3 text-sm">
            <p>{error}</p>
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>Retry</Button>
          </div>}
          {!loading && !error && options?.items.length === 0 &&
            <p className="p-3 text-sm text-muted-foreground">{emptyMessage ?? "No employees with verified loans match."}</p>}
          {!loading && !error && options?.items.map(option => <CommandItem key={option.id} value={String(option.id)}
            onSelect={() => {
              onSelect(option);
              onQueryChange("");
              onPageChange(1);
              setOpen(false);
            }}>
            <span className="min-w-0 break-words">{option.name}
              <span className="block text-xs text-muted-foreground">Employee ID {option.id}</span>
            </span>
            {selectedId === String(option.id) && <Check className="ml-auto size-4" aria-hidden="true" />}
          </CommandItem>)}
          {!loading && !error && options && options.items.length > 0 && pending &&
            <p className="p-2 text-xs text-muted-foreground">Updating…</p>}
        </CommandList>
      </Command>
      {showFooter && <div className="flex flex-wrap items-center justify-between gap-2 border-t p-2 text-xs">
        {selectedId ? <Button type="button" variant="ghost" size="sm" onClick={() => {
          onClear();
          onQueryChange("");
          onPageChange(1);
          setOpen(false);
        }}>Clear</Button> : <span />}
        {(page > 1 || options?.hasMore) && <div className="ml-auto flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={page === 1}
            onClick={() => onPageChange(page - 1)}>Previous</Button>
          <span>Page {page}</span>
          <Button type="button" size="sm" variant="outline" disabled={!options?.hasMore}
            onClick={() => onPageChange(page + 1)}>Next</Button>
        </div>}
      </div>}
    </PopoverContent>
  </Popover>;
}
