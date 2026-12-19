"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, Loader2, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export type SelectOption = {
  value: string;
  label: string;
  sublabel?: string;
};

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  disabled = false,
  emptyText = "No results found.",
  onSearchChange,
  loading = false,
  className,
  dropdownWithinDialog = false,
}: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  emptyText?: string;
  onSearchChange?: (query: string) => void;
  loading?: boolean;
  className?: string;
  dropdownWithinDialog?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const onSearchRef = useRef(onSearchChange);

  useEffect(() => {
    onSearchRef.current = onSearchChange;
  }, [onSearchChange]);

  useEffect(() => {
    if (!onSearchRef.current || !open) return;
    const timer = setTimeout(() => {
      onSearchRef.current?.(query.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [query, open]);

  const selected = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value],
  );

  const filtered = useMemo(() => {
    if (onSearchChange) return options;
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)),
    );
  }, [options, query, onSearchChange]);

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            "h-11 w-full justify-between rounded-xl border-border bg-card px-3.5 py-2 shadow-xs hover:bg-muted/40",
            !selected && "text-muted-foreground",
            className,
          )}
        >
          <div className="flex flex-col items-start overflow-hidden text-left">
            <span className="w-full truncate text-xs font-bold">
              {selected ? selected.label : placeholder}
            </span>
            {selected?.sublabel ? (
              <span className="w-full truncate text-[9px] uppercase tracking-tight text-muted-foreground">
                {selected.sublabel}
              </span>
            ) : null}
          </div>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn(
          "w-[var(--radix-popover-trigger-width)] min-w-[220px] rounded-2xl border-border p-0 shadow-2xl",
          dropdownWithinDialog && "z-[60]",
        )}
      >
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full bg-transparent text-xs font-medium outline-none placeholder:text-muted-foreground"
          />
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600" />
          ) : null}
        </div>
        <div
          className="max-h-60 overflow-y-auto p-1.5"
          style={
            dropdownWithinDialog
              ? { overscrollBehavior: "contain", touchAction: "pan-y" }
              : undefined
          }
          onWheel={
            dropdownWithinDialog
              ? (event) => {
                  const list = event.currentTarget;
                  const maxScrollTop = list.scrollHeight - list.clientHeight;
                  const nextScrollTop = Math.max(
                    0,
                    Math.min(maxScrollTop, list.scrollTop + event.deltaY),
                  );
                  if (nextScrollTop !== list.scrollTop) {
                    event.preventDefault();
                    event.stopPropagation();
                    list.scrollTop = nextScrollTop;
                  }
                }
              : undefined
          }
        >
          {loading ? (
            <div className="flex items-center gap-2 px-3 py-3 text-xs font-bold text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
              Searching...
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-3 py-3 text-xs font-medium text-muted-foreground">
              {emptyText}
            </div>
          ) : (
            filtered.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value || "__empty__"}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-accent hover:text-accent-foreground",
                    isSelected && "bg-blue-500/10 text-blue-700 dark:text-blue-300",
                  )}
                >
                  <Check
                    className={cn(
                      "mr-2 h-3.5 w-3.5 shrink-0 text-blue-600",
                      isSelected ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <div className="flex flex-col overflow-hidden">
                    <span className="truncate text-xs font-bold leading-tight">
                      {opt.label}
                    </span>
                    {opt.sublabel ? (
                      <span className="truncate text-[10px] font-medium uppercase tracking-tight text-muted-foreground">
                        {opt.sublabel}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
